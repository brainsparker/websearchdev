// /search/mcp — keyless MCP endpoint, passed through to You.com's free MCP profile.
//
// Point any MCP client at https://websearch.dev/search/mcp (Streamable HTTP transport).
// Requests and responses (including SSE streams) are forwarded unchanged; only
// transport headers are copied, and upstream cookies are dropped. Nothing is logged.

const UPSTREAM = "https://api.you.com/mcp?profile=free";

// Request headers the MCP Streamable HTTP transport relies on.
const FORWARD_REQUEST = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
];

// Response headers worth passing back to the client.
const FORWARD_RESPONSE = [
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "retry-after",
  "www-authenticate",
];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

export async function handleMcp(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (!["GET", "POST", "DELETE"].includes(request.method)) {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST, DELETE, OPTIONS", ...CORS } });
  }

  const headers = new Headers({ "User-Agent": "websearch.dev-proxy/1.0" });
  for (const name of FORWARD_REQUEST) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }

  let upstream;
  try {
    upstream = await fetch(UPSTREAM, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
    });
  } catch {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Upstream unreachable" } }),
      { status: 502, headers: { "Content-Type": "application/json", ...CORS } },
    );
  }

  const out = new Headers({ "Cache-Control": "no-store", ...CORS });
  for (const name of FORWARD_RESPONSE) {
    const v = upstream.headers.get(name);
    if (v) out.set(name, v);
  }

  // Stream the body straight through so SSE works.
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
