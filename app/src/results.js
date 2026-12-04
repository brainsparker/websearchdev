// Markdown result pages: one stable URL per query.
//
//   /s/rust+async+runtimes.md   raw markdown, always (text/markdown)
//   /s/rust+async+runtimes      the same markdown; browsers get it on a bare page
//   /search?q=...               form target: browsers redirect to /s/...,
//                               everyone else gets the markdown directly
//
// Optional params: count (1-20), freshness (day|week|month|year|range), page (1-10).
// Successful pages are cached for an hour so repeat queries don't spend the free quota.

import { parseArgs, youSearch, DEFAULT_COUNT } from "./you.js";

const ORIGIN = "https://websearch.dev";
const CACHE_TTL = 3600;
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
export async function handleSearchForm(request, ctx) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim();
  if (!q) return Response.redirect(`${url.origin}/`, 302);
  const path = `/s/${toSegment(q)}`;
  if (wantsHtml(request)) {
    return Response.redirect(`${url.origin}${path}${keptParams(url.searchParams)}`, 302);
  }
  return resultPage(request, ctx, q, url.searchParams, false);
}

// GET /s/<query>[.md]
export async function handleResult(request, ctx) {
  const url = new URL(request.url);
  let seg = url.pathname.slice(3); // strip "/s/"
  const raw = seg.endsWith(".md");
  if (raw) seg = seg.slice(0, -3);
  let q;
  try { q = fromSegment(seg).replace(/\s+/g, " ").trim(); } catch { q = ""; }
  if (!q) return Response.redirect(`${url.origin}/`, 302);
  return resultPage(request, ctx, q, url.searchParams, !raw && wantsHtml(request));
}

async function resultPage(request, ctx, q, params, html) {
  const page = params.has("page") ? Number(params.get("page")) : 1;
  if (!Number.isInteger(page) || page < 1 || page > 10) {
    return deliver(errorMd(q, 400, "`page` must be an integer from 1 to 10."), 400, html, q);
  }
  const p = new URLSearchParams(params);
  p.delete("page");
  p.delete("offset");
  if (page > 1) p.set("offset", String(page - 1));
  const { args, error } = parseArgs(p, q);
  if (error) return deliver(errorMd(q, 400, error), 400, html, q);

  // Cache key: the canonical raw-markdown URL.
  const canonical = `${ORIGIN}/s/${toSegment(args.query)}.md${keptParams(params)}`;
  const cache = caches.default;
  const cacheKey = new Request(canonical);
  const hit = await cache.match(cacheKey);
  if (hit) return deliver(await hit.text(), 200, html, args.query, "HIT", {}, keptParams(params));

  const r = await youSearch(args);
  if (!r.ok) {
    return deliver(errorMd(args.query, r.status, r.message), r.status, html, args.query, "MISS",
      r.retryAfter ? { "Retry-After": r.retryAfter } : {}, keptParams(params));
  }

  const md = renderMarkdown(args, page, params, r.data);
  ctx.waitUntil(cache.put(cacheKey, new Response(md, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": `public, max-age=${CACHE_TTL}` },
  })));
  return deliver(md, 200, html, args.query, "MISS", {}, keptParams(params));
}

function deliver(md, status, html, q, cacheStatus = "MISS", extra = {}, query = "") {
  const headers = {
    "Cache-Control": status === 200 ? "public, max-age=300" : "no-store",
    "X-Robots-Tag": "noindex",
    "X-Cache": cacheStatus,
    "Access-Control-Allow-Origin": "*",
    Vary: "Accept",
    ...extra,
  };
  if (html) {
    return new Response(htmlView(md, q, query), {
      status,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  }
  return new Response(md, {
    status,
    headers: { ...headers, "Content-Type": "text/markdown; charset=utf-8" },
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

function renderMarkdown(args, page, params, data) {
  const web = data.results?.web ?? [];
  const news = data.results?.news ?? [];
  const seg = toSegment(args.query);
  const self = `${ORIGIN}/s/${seg}.md${keptParams(params)}`;
  const latency = typeof data.metadata?.latency === "number" ? ` · ${data.metadata.latency.toFixed(2)}s` : "";
  const now = new Date().toISOString().slice(0, 16).replace("T", " ");

  const out = [
    `# ${oneLine(args.query)}`,
    "",
    `${web.length + news.length} results${page > 1 ? ` · page ${page}` : ""} · You.com free search${latency} · ${now} UTC`,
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

  const next = new URLSearchParams();
  for (const k of ["count", "freshness"]) if (params.has(k)) next.set(k, params.get(k));
  next.set("page", String(page + 1));
  const count = args.count ?? DEFAULT_COUNT;

  out.push(
    "---",
    "",
    ...(web.length >= count && page < 10 ? [`Next page: ${ORIGIN}/s/${seg}.md?${next}`, ""] : []),
    `New search: ${ORIGIN}/s/your+query.md`,
    `JSON: ${ORIGIN}/api/search?q=${seg} · MCP: ${ORIGIN}/search/mcp · Skill: ${ORIGIN}/skill.md`,
    "",
    `Results from You.com's free search tier (no key). websearch.dev is run by a You.com employee: ${ORIGIN}/compare/#search-endpoint`,
    "",
  );
  return out.join("\n");
}

function errorMd(q, status, message) {
  return [
    `# ${oneLine(q)}`,
    "",
    `Error ${status}: ${message}`,
    "",
    ...(status === 429 ? ["The free search tier is shared by everyone using this site. Wait about 30 seconds and try again.", ""] : []),
    `New search: ${ORIGIN}/`,
    "",
  ].join("\n");
}

// ---------- html view (the markdown, verbatim, on a bare page) ----------

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const linkify = (s) => s.replace(/https?:\/\/[^\s<>()\]"']+[^\s<>()\]"'.,;:!?…]/g, (u) => `<a href="${u}">${u}</a>`);

function htmlView(md, q, query = "") {
  const raw = `/s/${toSegment(q)}.md${query}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(q)} — websearch.dev</title>
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="text/markdown" href="${esc(raw)}">
<link rel="stylesheet" href="/style.css">
</head>
<body class="results">
<form action="/search" method="get" class="prompt">
  <a href="/" class="home">C:\\&gt;</a>
  <input name="q" value="${esc(q)}" aria-label="Search the web" autocomplete="off" spellcheck="false">
</form>
<p class="raw"><a href="${esc(raw)}">${esc(raw)}</a></p>
<pre>${linkify(esc(md))}</pre>
</body>
</html>`;
}
