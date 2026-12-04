# websearch.dev

A long-form, single-page comparison of web search APIs for developers:
You.com vs Exa vs Parallel vs Tavily vs Keenable.

Hand-written HTML/CSS. No build step, no client-side JavaScript, no trackers.
A small Cloudflare Worker serves the free search endpoint.

## Files

| File | Purpose |
|---|---|
| `index.html` | The whole site (one long page) |
| `styles.css` | All styling |
| `llms.txt` | Agent-facing summary + verdicts (llmstxt.org convention) |
| `llms-full.txt` | Full page text as Markdown |
| `index.md` | Markdown mirror of the page (same content as llms-full.txt) |
| `sitemap.xml`, `robots.txt`, `humans.txt` | Crawler & human metadata |
| `_headers` | Static-asset headers (markdown content types, caching) |
| `assets/` | favicon.svg, og.png |
| `src/index.js` | Worker entry: routes `/api/search` and `/search/mcp`, everything else to static assets |
| `src/search.js` | `GET /api/search?q=` — keyless REST search (You.com free MCP profile, passed through) |
| `src/mcp.js` | `/search/mcp` — MCP Streamable HTTP passthrough to `api.you.com/mcp?profile=free` |
| `wrangler.jsonc` | Worker config: assets dir, custom domain, which paths run code |
| `.assetsignore` | Keeps internal docs (PRD/TPRD/RESEARCH/README), source and config from being served |
| `PRD.md` | Product requirements doc (v1 page) |
| `TPRD.md` | Long-term technical PRD (proposal) |
| `RESEARCH.md` | Sourced fact base behind the page (update this first) |

## Local preview

```sh
python3 -m http.server 8000          # static page only
npx wrangler dev                     # page + /api/search + /search/mcp
```

## Free search endpoint

`/api/search` and `/search/mcp` forward to You.com's keyless free MCP profile
(`https://api.you.com/mcp?profile=free`). No secrets or bindings are needed.
Only those two paths run the Worker (`run_worker_first`); everything else is plain static assets.

- The upstream free tier is rate-limited, and everyone using websearch.dev shares it.
  The free profile reports quota exhaustion as a tool error; `/api/search` maps that to HTTP 429.
- Add a Cloudflare WAF rate-limiting rule (dashboard → Security → WAF → Rate limiting rules),
  e.g. 30 requests / 1 min per IP on `/api/search*` and `/search/mcp*`, so one client
  can't burn the shared quota.
- Nothing is logged. Keep it that way: don't add `console.log` of queries (Workers Logs is enabled).
- `/mcp` is reserved for the registry/advisor MCP server planned in `TPRD.md`.

## Deploy (Cloudflare Workers, Git-connected)

The `websearchdev` Worker is connected to this GitHub repo: **pushing to `main` deploys**
(Workers Builds runs `wrangler deploy`). `wrangler.jsonc` serves the repo root as static
assets, minus everything in `.assetsignore`, and attaches `websearch.dev` as a custom
domain. The zone is already on Cloudflare, so DNS and TLS are automatic.

- **New public file?** It's served automatically. **New internal file?** Add it to `.assetsignore`.
- `_headers` applies to static assets only, not to the Worker routes.
- `www.websearch.dev` → apex: add a Redirect Rule in the dashboard (Rules → Redirect Rules).
- Manual deploy, if ever needed: `npx wrangler deploy`.
## Updating content

1. Re-fetch sources listed in `RESEARCH.md`, update notes there.
2. Edit `index.html`; update "last verified" stamps + the changelog table.
3. Mirror substantive changes into `llms-full.txt` / `index.md` (keep them in
   sync — currently identical files) and `llms.txt` if verdicts or prices change.
4. Bump `dateModified` in the JSON-LD and `lastmod` in `sitemap.xml`.
5. Push to main: the Worker redeploys on push.

Corrections inbox (referenced on the page): corrections@websearch.dev — set this
up (e.g., Cloudflare Email Routing → forward to your real inbox) before launch.
