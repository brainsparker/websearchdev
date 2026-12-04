# websearch.dev

Free web search with no key. Every query returns a markdown page.

## Search

    curl https://websearch.dev/s/your+query.md
    curl -G https://websearch.dev/search --data-urlencode "q=your query"

Options: `?count=1-20` · `?freshness=day|week|month|year` · `?page=2`.
Inline `site:`, `lang:` and `loc:` filters work. HTTP 429 means search is busy; wait about 30 seconds.

## Add it to an agent

- MCP (Streamable HTTP): `https://websearch.dev/search/mcp`
  `claude mcp add --transport http websearch https://websearch.dev/search/mcp`
- Skill: https://websearch.dev/skill.md
  `mkdir -p ~/.claude/skills/websearch && curl -s https://websearch.dev/skill.md -o ~/.claude/skills/websearch/SKILL.md`
- JSON: `https://websearch.dev/api/search?q=your+query`

## About

Results come from You.com's Web Search API on websearch.dev's own key, with You.com's keyless free tier as a fallback. The MCP endpoint passes through to the free tier. websearch.dev is run by a You.com employee. Queries are not logged here. Results pages are cached for an hour.

Comparing search APIs? https://websearch.dev/compare/ (You.com, Exa, Parallel, Tavily, Keenable).
