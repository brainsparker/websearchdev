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
| `/search/mcp` | MCP server (Streamable HTTP, stateless JSON), one tool: `search` |
| `/skill.md` | Drop-in agent skill |
| `/llms.txt` | Agent-facing summary |
| `/compare/` | The comparison article (+ `/compare/index.md`, `/compare/llms.txt`, `/compare/llms-full.txt`) |

## Layout

```
app/
  src/index.js     router
  src/you.js       You.com client: keyed Web Search API, free-tier fallback
  src/search.js    shared cached search (1h, all channels) + per-IP rate limit
  src/results.js   markdown result pages
  src/api.js       JSON endpoint
  src/mcp.js       MCP server (one tool: search)
  src/metrics.js   anonymous counts to Analytics Engine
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
  the time. Every channel, MCP included, now uses the keyed search.
- **The key spends real credits** ($5 / 1k searches). Results are cached for an hour (Cache API,
  shared by markdown, JSON and MCP), so repeat queries are free. Uncached searches go through the
  `SEARCH_RL` rate limit (60/min per IP, IP used only as the limiter key). Also set a spending
  alert on the key in the You.com dashboard.
- If the keyed call fails (bad key, no credits, 429, outage), search falls back to the free tier.
- `robots.txt` disallows `/s/`, `/search` and `/api/`, and result pages send `X-Robots-Tag: noindex`.
- Nothing is logged. Don't add `console.log` of queries (Workers Logs is enabled).
- `www.websearch.dev` → apex: add a Redirect Rule in the dashboard.

## Metrics

The growth metric is **weekly agent searches (WAS)**: successful searches by agents (MCP, skill,
curl, JSON), cache hits included, browsers and bots excluded. `metrics.js` writes one Analytics
Engine data point per search to the `websearch_events` dataset. Stored: event, channel, client
family, source, outcome, latency, result count. Never stored: IP, raw User-Agent, query, cookies.

| Field | Values |
|---|---|
| blob1 event | `search`, `mcp_init` |
| blob2 channel | `md_browser`, `md_agent`, `json`, `mcp` |
| blob3 client | `claude-code`, `cursor`, `codex`, `vscode`, `websearch-skill`, `curl`, `python`, `node`, `browser`, `bot`, ... |
| blob4 source | `api`, `free`, `cache`, `none` |
| blob5 outcome | `ok`, `4xx`, `429`, `5xx` |
| double1, double2 | latency ms, result count |

MCP clients are attributed by `clientInfo.name` at `initialize`; the server folds that family into
the `Mcp-Session-Id` it hands out, so later tool calls carry it without any stored state.

Query with an API token that has *Account Analytics: Read*:

```sh
curl -s "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/analytics_engine/sql" \
  -H "Authorization: Bearer $CF_API_TOKEN" --data-binary @- <<'SQL'
SELECT toStartOfWeek(timestamp) AS week, blob2 AS channel, blob3 AS client,
       SUM(_sample_interval) AS searches
FROM websearch_events
WHERE blob1 = 'search' AND blob5 = 'ok' AND blob2 != 'md_browser' AND blob3 != 'bot'
GROUP BY week, channel, client ORDER BY week DESC, searches DESC
SQL
```

Other useful queries (same shape):

- MCP installs/sessions by client: `WHERE blob1 = 'mcp_init' GROUP BY week, blob3`
- Error rate: `SUM(IF(blob5 = '429', _sample_interval, 0)) / SUM(_sample_interval)` over `blob1 = 'search'`
- Cache hit rate (cost): `blob4 = 'cache'` share of successful searches

Analytics Engine keeps 3 months of data.

## Updating the comparison article

1. Re-fetch sources listed in `RESEARCH.md`, update notes there.
2. Edit `app/public/compare/index.html`; update "last verified" stamps + the changelog.
3. Mirror into `compare/index.md` and `compare/llms-full.txt` (identical files), and
   `compare/llms.txt` if verdicts or prices change.
4. Bump `dateModified` in the JSON-LD and `lastmod` in `app/public/sitemap.xml`.
