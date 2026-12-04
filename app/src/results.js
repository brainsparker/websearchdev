// Markdown result pages: one stable URL per query.
//
//   /s/rust+async+runtimes.md   the results page: pure markdown, nothing else
//   /s/rust+async+runtimes      same page (alias)
//   /search?q=...               form target: browsers redirect to /s/<query>.md,
//                               everyone else gets the markdown directly
//
// Browsers receive the markdown as text/plain so every browser displays it instead
// of downloading it; everyone else gets text/markdown. The body is identical.
//
// Optional params: count (1-20), freshness (day|week|month|year|range), page (1-10).
// Results are cached for an hour (search.js), so repeat queries cost nothing.

import { parseArgs, DEFAULT_COUNT } from "./you.js";
import { cachedSearch } from "./search.js";
import { track, clientFamily, resultCount } from "./metrics.js";

const ORIGIN = "https://websearch.dev";
const KEPT_PARAMS = ["count", "freshness", "page"];

// Query <-> path segment. Spaces become "+", everything else is percent-encoded.
export const toSegment = (q) => encodeURIComponent(q).replace(/%20/g, "+");
const fromSegment = (s) => decodeURIComponent(s.replace(/\+/g, " "));

const wantsHtml = (request) => (request.headers.get("Accept") ?? "").includes("text/html");

function keptParams(params) {
  const out = new URLSearchParams();
  for (const k of KEPT_PARAMS) if (params.has(k)) out.set(k, params.get(k));
  const s = out.toString();
  return s ? `?${s}` : "";
}

// GET /search?q=...
export async function handleSearchForm(request, env, ctx) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim();
  if (!q) return Response.redirect(`${url.origin}/`, 302);
  const path = `/s/${toSegment(q)}.md`;
  if (wantsHtml(request)) {
    return Response.redirect(`${url.origin}${path}${keptParams(url.searchParams)}`, 302);
  }
  return resultPage(request, env, ctx, q, url.searchParams, false);
}

// GET /s/<query>[.md]
export async function handleResult(request, env, ctx) {
  const url = new URL(request.url);
  let seg = url.pathname.slice(3); // strip "/s/"
  if (seg.endsWith(".md")) seg = seg.slice(0, -3);
  let q;
  try { q = fromSegment(seg).replace(/\s+/g, " ").trim(); } catch { q = ""; }
  if (!q) return Response.redirect(`${url.origin}/`, 302);
  return resultPage(request, env, ctx, q, url.searchParams, wantsHtml(request));
}

async function resultPage(request, env, ctx, q, params, browser) {
  const started = Date.now();
  const channel = browser ? "md_browser" : "md_agent";
  const client = clientFamily(request.headers.get("User-Agent"));
  const page = params.has("page") ? Number(params.get("page")) : 1;
  if (!Number.isInteger(page) || page < 1 || page > 10) {
    return deliver(errorMd(q, 400, "`page` must be an integer from 1 to 10."), 400, browser, q);
  }
  const p = new URLSearchParams(params);
  p.delete("page");
  p.delete("offset");
  if (page > 1) p.set("offset", String(page - 1));
  const { args, error } = parseArgs(p, q);
  if (error) return deliver(errorMd(q, 400, error), 400, browser, q);

  const canonical = `${ORIGIN}/s/${toSegment(args.query)}.md${keptParams(params)}`;
  const r = await cachedSearch(args, env, ctx, request);
  const event = { channel, client, latencyMs: Date.now() - started };
  if (!r.ok) {
    track(env, { ...event, status: r.status });
    return deliver(errorMd(args.query, r.status, r.message, canonical), r.status, browser, args.query, "MISS",
      r.retryAfter ? { "Retry-After": r.retryAfter } : {});
  }

  track(env, { ...event, source: r.cache === "HIT" ? "cache" : r.source, results: resultCount(r.data) });
  const md = renderMarkdown(args, page, params, r.data, r.source, { fetchedAt: r.fetchedAt });
  return deliver(md, 200, browser, args.query, r.cache);
}

function deliver(md, status, browser, q, cacheStatus = "MISS", extra = {}) {
  return new Response(md, {
    status,
    headers: {
      "Content-Type": `${browser ? "text/plain" : "text/markdown"}; charset=utf-8`,
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": status === 200 ? "public, max-age=300" : "no-store",
      "X-Robots-Tag": "noindex",
      "X-Cache": cacheStatus,
      "Access-Control-Allow-Origin": "*",
      Vary: "Accept",
      ...extra,
    },
  });
}

// ---------- markdown ----------

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const mdText = (s) => oneLine(s).replace(/([\[\]])/g, "\\$1");
const day = (s) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "");

function renderItem(n, item) {
  const lines = [`### ${n}. [${mdText(item.title) || item.url}](${item.url})`, ""];
  const meta = [day(item.page_age), clip(oneLine(item.description), 300)].filter(Boolean).join(" · ");
  if (meta) lines.push(meta, "");
  // extraction=highlights returns contents.highlights; extraction=none returns snippets.
  const passages = item.contents?.highlights ?? item.snippets ?? [];
  for (const s of passages.slice(0, 3)) {
    const t = clip(oneLine(String(s).replace(/^#+\s*/gm, "")), 400);
    if (t) lines.push(`> ${t}`, ">");
  }
  if (lines[lines.length - 1] === ">") lines.pop();
  while (lines[lines.length - 1] === "") lines.pop();
  lines.push("");
  return lines.join("\n");
}

// Render one results page. `footer: false` drops the links section (used by MCP).
export function renderMarkdown(args, page, params, data, source, { fetchedAt, footer = true } = {}) {
  const via = source === "api" ? "You.com Web Search API" : "You.com free tier";
  const web = data.results?.web ?? [];
  const news = data.results?.news ?? [];
  const seg = toSegment(args.query);
  const self = `${ORIGIN}/s/${seg}.md${keptParams(params)}`;
  const latency = typeof data.metadata?.latency === "number" ? ` · ${data.metadata.latency.toFixed(2)}s` : "";
  const now = (fetchedAt ?? new Date().toISOString()).slice(0, 16).replace("T", " ");

  const out = [
    `# ${oneLine(args.query)}`,
    "",
    `${web.length + news.length} results${page > 1 ? ` · page ${page}` : ""} · ${via}${latency} · ${now} UTC`,
    "",
    `Source: ${self}`,
    "",
  ];

  if (!web.length && !news.length) {
    out.push("No results. Try fewer or broader words, or drop quotes and `site:` filters.", "");
  }
  if (web.length) {
    out.push("## Web", "");
    web.forEach((item, i) => out.push(renderItem(i + 1, item)));
  }
  if (news.length) {
    out.push("## News", "");
    news.forEach((item, i) => out.push(renderItem(i + 1, item)));
  }

  if (!footer) {
    if (web.length >= (args.count ?? DEFAULT_COUNT) && page < 10) out.push(`More results: call search again with page=${page + 1}.`, "");
    while (out[out.length - 1] === "") out.pop();
    return out.join("\n") + "\n";
  }

  const next = new URLSearchParams();
  for (const k of ["count", "freshness"]) if (params.has(k)) next.set(k, params.get(k));
  next.set("page", String(page + 1));
  const count = args.count ?? DEFAULT_COUNT;

  out.push(
    "---",
    "",
    ...(web.length >= count && page < 10 ? [`Next page: ${ORIGIN}/s/${seg}.md?${next}`, ""] : []),
    `New search: ${ORIGIN}/s/your+query.md`,
    `JSON: ${ORIGIN}/api/search?q=${seg}`,
    `Add to your agent: MCP ${ORIGIN}/search/mcp · Skill ${ORIGIN}/skill.md`,
    "",
    `Results from You.com search. websearch.dev is run by a You.com employee: ${ORIGIN}/compare/#search-endpoint`,
    "",
  );
  return out.join("\n");
}

function errorMd(q, status, message, retryUrl) {
  return [
    `# ${oneLine(q)}`,
    "",
    `Error ${status}: ${message}`,
    "",
    ...(status === 429 ? ["Search is busy right now. Wait about 30 seconds, then retry.", ""] : []),
    ...(retryUrl && status >= 429 ? [`Retry: ${retryUrl}`] : []),
    `New search: ${ORIGIN}/`,
    "",
  ].join("\n");
}
