// GET /api/search?q=...  — keyless web search, powered by You.com's free MCP profile.
//
// Calls the `you-search` tool on https://api.you.com/mcp?profile=free and returns
// its structured result as plain JSON. Queries are not logged or stored here.

const UPSTREAM = "https://api.you.com/mcp?profile=free";
const MAX_COUNT = 20;
const DEFAULT_COUNT = 10;
const EXTRACTION = new Set(["none", "highlights"]);
const SAFESEARCH = new Set(["off", "moderate", "strict"]);
const FRESHNESS = /^(day|week|month|year|\d{4}-\d{2}-\d{2}to\d{4}-\d{2}-\d{2})$/;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Powered-By-Upstream": "you.com (free profile)",
      ...CORS,
      ...extra,
    },
  });
}

function fail(status, code, message) {
  return json({ error: { code, message } }, status);
}

// Parse the tool arguments from the query string, rejecting bad input early.
function parseArgs(params) {
  const query = (params.get("q") ?? params.get("query") ?? "").trim();
  if (!query) return { error: "Missing required parameter `q`." };
  if (query.length > 400) return { error: "`q` must be at most 400 characters." };

  const args = { query, count: DEFAULT_COUNT, extraction: "highlights" };

  if (params.has("count")) {
    const n = Number(params.get("count"));
    if (!Number.isInteger(n) || n < 1 || n > MAX_COUNT) {
      return { error: `\`count\` must be an integer from 1 to ${MAX_COUNT}.` };
    }
    args.count = n;
  }
  if (params.has("offset")) {
    const n = Number(params.get("offset"));
    if (!Number.isInteger(n) || n < 0 || n > 9) {
      return { error: "`offset` must be an integer from 0 to 9." };
    }
    args.offset = n;
  }
  if (params.has("extraction")) {
    const v = params.get("extraction");
    if (!EXTRACTION.has(v)) return { error: "`extraction` must be `none` or `highlights`." };
    args.extraction = v;
  }
  if (params.has("freshness")) {
    const v = params.get("freshness");
    if (!FRESHNESS.test(v)) {
      return { error: "`freshness` must be day, week, month, year, or YYYY-MM-DDtoYYYY-MM-DD." };
    }
    args.freshness = v;
  }
  if (params.has("safesearch")) {
    const v = params.get("safesearch");
    if (!SAFESEARCH.has(v)) return { error: "`safesearch` must be off, moderate, or strict." };
    args.safesearch = v;
  }
  return { args };
}

// The upstream answers with either JSON or an SSE stream; find the JSON-RPC
// message that carries the result for our request id.
function extractRpcResponse(text, contentType, id) {
  const messages = [];
  if (contentType.includes("text/event-stream")) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (data) {
        try { messages.push(JSON.parse(data)); } catch { /* skip */ }
      }
    }
  } else {
    try { messages.push(JSON.parse(text)); } catch { /* fall through */ }
  }
  return messages.find((m) => m && m.id === id && ("result" in m || "error" in m));
}

export async function handleSearch(request) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail(405, "method_not_allowed", "Use GET /api/search?q=...");
  }
  return search(request);
}

async function search(request) {
  const { args, error } = parseArgs(new URL(request.url).searchParams);
  if (error) return fail(400, "invalid_request", error);

  const id = crypto.randomUUID();
  let upstream;
  try {
    upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "User-Agent": "websearch.dev-proxy/1.0",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "you-search", arguments: args },
      }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (e) {
    const timedOut = e?.name === "TimeoutError";
    return fail(timedOut ? 504 : 502, timedOut ? "upstream_timeout" : "upstream_unreachable",
      "The upstream search service did not respond.");
  }

  if (upstream.status === 429) {
    const retry = upstream.headers.get("Retry-After");
    return json(
      { error: { code: "rate_limited", message: "The free search quota is busy. Try again shortly." } },
      429,
      retry ? { "Retry-After": retry } : {},
    );
  }
  if (!upstream.ok) {
    return fail(502, "upstream_error", `Upstream returned HTTP ${upstream.status}.`);
  }

  const msg = extractRpcResponse(
    await upstream.text(),
    upstream.headers.get("Content-Type") ?? "",
    id,
  );
  if (!msg) return fail(502, "upstream_error", "Could not read the upstream response.");
  if (msg.error) return fail(502, "upstream_error", msg.error.message ?? "Upstream error.");

  const result = msg.result ?? {};
  if (result.isError) {
    const text = result.content?.find((c) => c.type === "text")?.text;
    // The free profile reports quota exhaustion as a tool error, not an HTTP 429.
    if (/rate.?limit/i.test(text ?? "")) {
      return json(
        { error: { code: "rate_limited", message: "The free search quota is busy. Try again shortly." } },
        429,
        { "Retry-After": "30" },
      );
    }
    return fail(502, "search_failed", text || "The search failed.");
  }

  let data = result.structuredContent;
  if (!data) {
    const text = result.content?.find((c) => c.type === "text")?.text;
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!data) return fail(502, "upstream_error", "The upstream returned no results payload.");

  return json({
    ...data,
    attribution: {
      provider: "You.com",
      endpoint: "https://api.you.com/mcp?profile=free",
      note: "Proxied by websearch.dev. The site's author is employed by You.com; see https://websearch.dev/#search-endpoint.",
    },
  });
}
