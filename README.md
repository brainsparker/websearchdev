# websearch.dev

Free web search for humans and AI agents, with no key. Every query gets its own
markdown results page. Results come from You.com's Web Search API on the site's own
key (`YDC_API_KEY` Worker secret), falling back to You.com's keyless free tier
(`api.you.com/mcp/free`). The author works at You.com; this is disclosed on the site.

The long-form search API comparison lives at `/compare/`.

## Routes

| Path | What |
|---|---|
| `/` | Search box (browsers); markdown help (curl and agents) |
| `/search?q=` | Form target. Browsers redirect to `/s/<query>.md`; others get markdown directly |
| `/s/<query>.md` | Markdown results page, one stable URL per query (`?count=` `?freshness=` `?page=`) |
| `/s/<query>` | Alias of the `.md` page. Browsers get the markdown as `text/plain` so it displays everywhere |
| `/api/search?q=` | JSON |
| `/search/mcp` | MCP (Streamable HTTP) passthrough to You.com's keyless free tier |
| `/skill.md` | Drop-in agent skill |
| `/llms.txt` | Agent-facing summary |
| `/compare/` | The comparison article (+ `/compare/index.md`, `/compare/llms.txt`, `/compare/llms-full.txt`) |

## Layout

```
app/
  src/index.js     router
  src/you.js       You.com client: keyed Web Search API, free-tier fallback
  src/results.js   markdown result pages, 1h cache
  src/api.js       JSON endpoint
  src/mcp.js       MCP passthrough
  public/          static files (landing, style.css, skill.md, llms.txt, compare/ article)
wrangler.jsonc     Worker config (points at app/)
PRD.md, TPRD.md, RESEARCH.md   internal docs (not served)
```

Only files in `app/public/` are served. Internal docs at the repo root never are.

## Local

```sh
echo 'YDC_API_KEY=ydc-sk-...' > .dev.vars   # gitignored; omit to test the free tier
npx wrangler dev                            # http://localhost:8787
```

## Secrets

`YDC_API_KEY` is a Worker secret, never committed. Set or rotate it with
`npx wrangler secret put YDC_API_KEY`. Without it, search uses the free tier only.

## Deploy

The `websearchdev` Worker is connected to this GitHub repo: **pushing to `main` deploys**.
`wrangler.jsonc` attaches `websearch.dev` as a custom domain.

## Operating notes

- **Why the key:** You.com's free tier rate-limits by IP, and every Cloudflare Worker reaches
  api.you.com from one shared IP (`2a06:98c0:3600::103`), so the free tier alone is busy most of
  the time. `/search/mcp` still uses the free tier and has the same problem.
- **The key spends real credits** ($5 / 1k searches). Successful result pages are cached for an
  hour (Cache API), so repeat queries are free. Add a Cloudflare WAF rate-limiting rule (about
  30 req/min per IP on `/s/*`, `/search*`, `/api/*`) so one client can't run up the bill.
- If the keyed call fails (bad key, no credits, 429, outage), search falls back to the free tier.
- `robots.txt` disallows `/s/`, `/search` and `/api/`, and result pages send `X-Robots-Tag: noindex`.
- Nothing is logged. Don't add `console.log` of queries (Workers Logs is enabled).
- `www.websearch.dev` → apex: add a Redirect Rule in the dashboard.

## Updating the comparison article

1. Re-fetch sources listed in `RESEARCH.md`, update notes there.
2. Edit `app/public/compare/index.html`; update "last verified" stamps + the changelog.
3. Mirror into `compare/index.md` and `compare/llms-full.txt` (identical files), and
   `compare/llms.txt` if verdicts or prices change.
4. Bump `dateModified` in the JSON-LD and `lastmod` in `app/public/sitemap.xml`.
