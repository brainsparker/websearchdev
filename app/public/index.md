# websearch.dev

Free web search with no key. Every query returns a markdown page.

## Search

    curl https://websearch.dev/s/your+query.md
    curl -G https://websearch.dev/search --data-urlencode "q=your query"

Options: `?count=1-20` · `?freshness=day|week|month|year` · `?page=2`.
Inline `site:`, `lang:` and `loc:` filters work. HTTP 429 means wait: retry once after `Retry-After` seconds.

## Add it to an agent

MCP server (Streamable HTTP, one tool: `search`): `https://websearch.dev/search/mcp`

- Claude Code: `claude mcp add --transport http websearch https://websearch.dev/search/mcp`
- Codex: `codex mcp add websearch --url https://websearch.dev/search/mcp`
- VS Code: `code --add-mcp '{"name":"websearch","type":"http","url":"https://websearch.dev/search/mcp"}'`
- Cursor: add `{"mcpServers":{"websearch":{"url":"https://websearch.dev/search/mcp"}}}` to `~/.cursor/mcp.json`
- Skill (Claude Code): `curl -s --create-dirs -o ~/.claude/skills/websearch/SKILL.md https://websearch.dev/skill.md`
- JSON: `https://websearch.dev/api/search?q=your+query`

## About

Results come from You.com's Web Search API on websearch.dev's own key, with You.com's keyless free tier as a fallback. The MCP server uses the same search. websearch.dev is run by a You.com employee. Queries are not logged here; the site keeps anonymous request counts only (channel, client type, success), with no IPs, queries or cookies. Results are cached for an hour. Uncached searches are limited to 60 per minute per address.

Comparing search APIs? https://websearch.dev/compare/ (You.com, Exa, Parallel, Tavily, Keenable).
