# websearch.dev

Free web search for humans and AI agents, with no key. Every query gets its own
markdown results page. Results come from You.com's keyless free search tier
(`api.you.com/mcp?profile=free`), passed through. The author works at You.com;
this is disclosed on the site.

The long-form search API comparison lives at `/compare/`.

## Routes

| Path | What |
|---|---|
| `/` | Search box (browsers); markdown help (curl and agents) |
| `/search?q=` | Form target. Browsers redirect to `/s/<query>`; others get markdown directly |
| `/s/<query>.md` | Markdown results page, one stable URL per query (`?count=` `?freshness=` `?page=`) |
| `/s/<query>` | Same markdown; browsers see it verbatim on a bare page |
| `/api/search?q=` | JSON |
| `/search/mcp` | MCP (Streamable HTTP) passthrough to You.com's free profile |
| `/skill.md` | Drop-in agent skill |
| `/llms.txt` | Agent-facing summary |
| `/compare/` | The comparison article (+ `/compare/index.md`, `/compare/llms.txt`, `/compare/llms-full.txt`) |

## Layout

```
app/
  src/index.js     router
  src/you.js       You.com free-tier client (shared)
  src/results.js   markdown result pages + bare HTML view, 1h cache
  src/api.js       JSON endpoint
  src/mcp.js       MCP passthrough
  public/          static files (landing, style.css, skill.md, llms.txt, compare/ article)
wrangler.jsonc     Worker config (points at app/)
PRD.md, TPRD.md, RESEARCH.md   internal docs (not served)
```

Only files in `app/public/` are served. Internal docs at the repo root never are.

## Local

```sh
npx wrangler dev    # http://localhost:8787
```

## Deploy

The `websearchdev` Worker is connected to this GitHub repo: **pushing to `main` deploys**.
`wrangler.jsonc` attaches `websearch.dev` as a custom domain.

## Operating notes

- The free tier is rate-limited and shared by every user of the site. It reports quota
  exhaustion as a tool error; the Worker maps it to HTTP 429 with `Retry-After: 30`.
- Successful result pages are cached for an hour (Cache API), so repeat queries are free.
- Add a Cloudflare WAF rate-limiting rule (about 30 req/min per IP on `/s/*`, `/search*`,
  `/api/*`) so one client can't drain the shared quota.
- `robots.txt` disallows `/s/`, `/search` and `/api/`, and result pages send `X-Robots-Tag: noindex`, so crawlers don't spend the quota.
- Nothing is logged. Don't add `console.log` of queries (Workers Logs is enabled).
- `www.websearch.dev` → apex: add a Redirect Rule in the dashboard.

## Updating the comparison article

1. Re-fetch sources listed in `RESEARCH.md`, update notes there.
2. Edit `app/public/compare/index.html`; update "last verified" stamps + the changelog.
3. Mirror into `compare/index.md` and `compare/llms-full.txt` (identical files), and
   `compare/llms.txt` if verdicts or prices change.
4. Bump `dateModified` in the JSON-LD and `lastmod` in `app/public/sitemap.xml`.
