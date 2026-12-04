// websearch.dev Worker: static site from assets, plus the free search endpoint.
//   GET /api/search?q=...  -> src/search.js (JSON)
//   /search/mcp            -> src/mcp.js (MCP passthrough)
// Everything else is served from static assets (see wrangler.jsonc, .assetsignore).

import { handleSearch } from "./search.js";
import { handleMcp } from "./mcp.js";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/search") return handleSearch(request);
    if (pathname === "/search/mcp") return handleMcp(request);
    return env.ASSETS.fetch(request);
  },
};
