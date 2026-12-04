// GET /api/search?q=...  — keyless web search as JSON.

import { parseArgs, youSearch } from "./you.js";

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
      "X-Robots-Tag": "noindex",
      ...CORS,
      ...extra,
    },
  });
}

export async function handleApi(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: { code: "method_not_allowed", message: "Use GET /api/search?q=..." } }, 405);
  }

  const { args, error } = parseArgs(new URL(request.url).searchParams);
  if (error) return json({ error: { code: "invalid_request", message: error } }, 400);

  const r = await youSearch(args, env);
  if (!r.ok) {
    return json(
      { error: { code: r.code, message: r.message } },
      r.status,
      r.retryAfter ? { "Retry-After": r.retryAfter } : {},
    );
  }

  return json({
    ...r.data,
    attribution: {
      provider: "You.com",
      source: r.source === "api" ? "You.com Web Search API" : "You.com keyless free tier",
      note: "Proxied by websearch.dev. The site's author is employed by You.com; see https://websearch.dev/compare/#search-endpoint.",
    },
  });
}
