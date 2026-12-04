// One cached search shared by every channel (markdown pages, JSON, MCP).
//
// Successful upstream results are cached as JSON for an hour under a key built
// from the validated arguments, so a repeat query is free whichever way it comes in.
// Uncached searches pass a per-IP rate limit first (SEARCH_RL binding); the IP is
// used only as the limiter key and is never stored.

import { youSearch } from "./you.js";

const CACHE_TTL = 3600;
const CACHE_ORIGIN = "https://websearch.dev/__cache/v1/search";

function cacheKey(args) {
  const p = new URLSearchParams();
  for (const k of Object.keys(args).sort()) if (args[k] !== undefined) p.set(k, String(args[k]));
  return new Request(`${CACHE_ORIGIN}?${p}`);
}

// Returns { ok: true, data, source, fetchedAt, cache: "HIT"|"MISS" }
//      or { ok: false, status, code, message, retryAfter?, cache: "MISS" }.
export async function cachedSearch(args, env, ctx, request) {
  const cache = caches.default;
  const key = cacheKey(args);

  const hit = await cache.match(key);
  if (hit) {
    try {
      const { data, source, fetchedAt } = await hit.json();
      return { ok: true, data, source, fetchedAt, cache: "HIT" };
    } catch {
      /* corrupt entry: fall through to a fresh search */
    }
  }

  if (env.SEARCH_RL && request) {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const { success } = await env.SEARCH_RL.limit({ key: ip });
    if (!success) {
      return {
        ok: false,
        status: 429,
        code: "rate_limited",
        message: "Too many searches from this address (limit 60 per minute). Wait 60 seconds, then retry.",
        retryAfter: "60",
        cache: "MISS",
      };
    }
  }

  const r = await youSearch(args, env);
  if (!r.ok) return { ...r, cache: "MISS" };
  const fetchedAt = new Date().toISOString();

  ctx.waitUntil(
    cache.put(
      key,
      new Response(JSON.stringify({ data: r.data, source: r.source, fetchedAt }), {
        headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${CACHE_TTL}` },
      }),
    ),
  );
  return { ...r, fetchedAt, cache: "MISS" };
}
