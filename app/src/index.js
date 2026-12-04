// websearch.dev — free web search for humans and agents, on You.com search.
//
//   /                 search box (browsers) or markdown help (agents, curl)
//   /search?q=        form target; browsers redirect to /s/<query>, others get markdown
//   /s/<query>[.md]   one markdown results page per query
//   /api/search?q=    JSON
//   /search/mcp       MCP server (one tool: search), same keyed search as the pages
//   everything else   static files in app/public (skill.md, llms.txt, /compare/ article)

import { handleApi } from "./api.js";
import { handleMcp } from "./mcp.js";
import { handleResult, handleSearchForm } from "./results.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/search") return handleApi(request, env, ctx);
    if (pathname === "/search/mcp") return handleMcp(request, env, ctx);

    if (pathname === "/search" || pathname.startsWith("/s/")) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method not allowed\n", { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      return pathname === "/search" ? handleSearchForm(request, env, ctx) : handleResult(request, env, ctx);
    }

    // Root: browsers get the search box, everything else gets the markdown version.
    if (pathname === "/" && !(request.headers.get("Accept") ?? "").includes("text/html")) {
      const md = await env.ASSETS.fetch(new Request(new URL("/index.md", url), request));
      return new Response(md.body, {
        status: md.status,
        headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600", Vary: "Accept" },
      });
    }

    return env.ASSETS.fetch(request);
  },
};
