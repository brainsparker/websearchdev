// Shared You.com search client, used by the markdown pages and the JSON API.
//
// With the YDC_API_KEY secret set, searches go to the Web Search API
// (POST https://ydc-index.io/v1/search) on websearch.dev's own key. If that call
// fails for a key, credit or rate-limit reason, it falls back to You.com's
// keyless free MCP tier. Nothing is logged.
//
// Why a key: the free tier rate-limits by IP, and every Cloudflare Worker reaches
// api.you.com from one shared IP (2a06:98c0:3600::103), so the free tier alone
// is busy most of the time.

const SEARCH_API = "https://ydc-index.io/v1/search";
const UPSTREAM = "https://api.you.com/mcp/free";
export const MAX_COUNT = 20;
export const DEFAULT_COUNT = 10;
const EXTRACTION = new Set(["none", "highlights"]);
const SAFESEARCH = new Set(["off", "moderate", "strict"]);
const FRESHNESS = /^(day|week|month|year|\d{4}-\d{2}-\d{2}to\d{4}-\d{2}-\d{2})$/;

// Validate tool arguments from URL search params. Returns { args } or { error }.
export function parseArgs(params, query) {
  query = (query ?? params.get("q") ?? params.get("query") ?? "").replace(/\s+/g, " ").trim();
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
    if (!Number.isInteger(n) || n < 0 || n > 9) return { error: "`offset` must be an integer from 0 to 9." };
    args.offset = n;
  }
  if (params.has("extraction")) {
    const v = params.get("extraction");
    if (!EXTRACTION.has(v)) return { error: "`extraction` must be `none` or `highlights`." };
    args.extraction = v;
  }
  if (params.has("freshness")) {
    const v = params.get("freshness");
    if (!FRESHNESS.test(v)) return { error: "`freshness` must be day, week, month, year, or YYYY-MM-DDtoYYYY-MM-DD." };
    args.freshness = v;
  }
  if (params.has("safesearch")) {
    const v = params.get("safesearch");
    if (!SAFESEARCH.has(v)) return { error: "`safesearch` must be off, moderate, or strict." };
    args.safesearch = v;
  }
  return { args };
}

// The upstream answers with JSON or an SSE stream; find the JSON-RPC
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

const fail = (status, code, message, retryAfter) => ({ ok: false, status, code, message, retryAfter });
const RATE_LIMITED = () => fail(429, "rate_limited", "The free search quota is busy. Try again shortly.", "30");

// Run one search. Returns { ok: true, data, source } or { ok: false, status, code, message, retryAfter? }.
export async function youSearch(args, env = {}) {
  if (env.YDC_API_KEY) {
    const r = await keyedSearch(args, env.YDC_API_KEY);
    // A bad request is the caller's fault: report it. Anything else (bad key,
    // no credits, rate limit, outage): fall back to the free tier.
    if (r.ok || r.status === 400) return r;
  }
  const r = await freeSearch(args);
  return r.ok ? { ...r, source: "free" } : r;
}

async function keyedSearch(args, key) {
  const body = { query: args.query, count: args.count };
  for (const k of ["offset", "freshness", "safesearch"]) if (args[k] !== undefined) body[k] = args[k];
  if (args.extraction === "highlights") body.extraction = { extraction_mode: "highlights" };

  let res;
  try {
    res = await fetch(SEARCH_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": key, "User-Agent": "websearch.dev/1.0" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    return fail(e?.name === "TimeoutError" ? 504 : 502, "upstream_unreachable", "The search service could not be reached.");
  }
  if (res.status === 400 || res.status === 422) {
    const text = await res.text();
    return fail(400, "invalid_request", `The search service rejected the request: ${text.slice(0, 200)}`);
  }
  if (!res.ok) return fail(res.status === 429 ? 429 : 502, "upstream_error", `Search API returned HTTP ${res.status}.`);
  try {
    return { ok: true, data: await res.json(), source: "api" };
  } catch {
    return fail(502, "upstream_error", "Could not read the search response.");
  }
}

async function freeSearch(args) {
  const id = crypto.randomUUID();
  let upstream;
  try {
    upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "User-Agent": "websearch.dev/1.0",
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
    return e?.name === "TimeoutError"
      ? fail(504, "upstream_timeout", "The search service did not respond in time.")
      : fail(502, "upstream_unreachable", "The search service could not be reached.");
  }

  if (upstream.status === 429) return RATE_LIMITED();
  if (!upstream.ok) return fail(502, "upstream_error", `Upstream returned HTTP ${upstream.status}.`);

  const msg = extractRpcResponse(await upstream.text(), upstream.headers.get("Content-Type") ?? "", id);
  if (!msg) return fail(502, "upstream_error", "Could not read the upstream response.");
  if (msg.error) return fail(502, "upstream_error", msg.error.message ?? "Upstream error.");

  const result = msg.result ?? {};
  const text = result.content?.find((c) => c.type === "text")?.text;
  if (result.isError) {
    // The free profile reports quota exhaustion as a tool error, not an HTTP 429.
    if (/rate.?limit/i.test(text ?? "")) return RATE_LIMITED();
    return fail(502, "search_failed", text || "The search failed.");
  }

  let data = result.structuredContent;
  if (!data) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!data) return fail(502, "upstream_error", "The upstream returned no results payload.");
  return { ok: true, data };
}
