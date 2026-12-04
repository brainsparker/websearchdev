// Anonymous usage counts in Workers Analytics Engine (dataset websearch_events).
//
// One data point per search or MCP initialize. Stored fields:
//   blob1 event    search | mcp_init
//   blob2 channel  md_browser | md_agent | json | mcp
//   blob3 client   coarse family: claude-code, cursor, codex, websearch-skill, curl, ...
//   blob4 source   api | free | cache | none
//   blob5 outcome  ok | 4xx | 429 | 5xx
//   double1 latency_ms, double2 result count
// Never stored: IP, raw User-Agent, query text, cookies. See README "Metrics".

const FAMILIES = [
  [/bot|crawl|spider|slurp|preview|facebookexternalhit/i, "bot"],
  [/websearch-skill/i, "websearch-skill"],
  [/claude[- ]?code|claude-cli/i, "claude-code"],
  [/claude/i, "claude"],
  [/cursor/i, "cursor"],
  [/codex/i, "codex"],
  [/openai|chatgpt/i, "openai"],
  [/vscode|visual studio code|copilot/i, "vscode"],
  [/windsurf|codeium/i, "windsurf"],
  [/zed/i, "zed"],
  [/gemini/i, "gemini"],
  [/^curl\//i, "curl"],
  [/wget/i, "wget"],
  [/python|httpx|aiohttp|requests/i, "python"],
  [/node|undici|axios|bun|deno/i, "node"],
  [/go-http-client/i, "go"],
  [/mozilla|chrome|safari|firefox/i, "browser"],
];

// Map a User-Agent or MCP clientInfo.name to a short family name.
export function clientFamily(s) {
  if (!s) return "unknown";
  for (const [re, name] of FAMILIES) if (re.test(s)) return name;
  return "other";
}

export const outcomeOf = (status) =>
  status < 400 ? "ok" : status === 429 ? "429" : status < 500 ? "4xx" : "5xx";

// Record one event. Never throws; a missing binding (local dev, tests) is a no-op.
export function track(env, { event = "search", channel, client, source = "none", status = 200, latencyMs = 0, results = 0 }) {
  try {
    env?.METRICS?.writeDataPoint({
      blobs: [event, channel ?? "unknown", client ?? "unknown", source, outcomeOf(status)],
      doubles: [Math.round(latencyMs), results],
      indexes: [event],
    });
  } catch {
    /* metrics must never break search */
  }
}

export const resultCount = (data) => (data?.results?.web?.length ?? 0) + (data?.results?.news?.length ?? 0);
