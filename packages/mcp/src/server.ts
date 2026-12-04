/**
 * Corbel MCP server (stdio). Gives an AI agent Corbel's read-only tools: Trust checks, simulated quotes, ready unsigned swaps, a
 * pre-trade guard, the new pool radar and the mandate lab. It never signs or sends anything on chain.
 * With CORBEL_KEY (a Corbel model key, cm_…) it also makes pictures, video and voice, paid from the key owner's Credits
 * (roadmap "Studio and GPUs over MCP", 2026-12-02). The key is only sent to the Corbel API and never printed.
 *
 *   node --experimental-strip-types packages/mcp/src/server.ts      (CORBEL_API, default https://corbel.finance; CORBEL_KEY optional)
 *
 * No dependencies: MCP is JSON-RPC 2.0, one message per line on stdin/stdout. Logs go to stderr only.
 */
import { createInterface } from "node:readline";

const API = (process.env.CORBEL_API ?? "https://corbel.finance").replace(/\/$/, "");
const PROTOCOL = "2025-06-18";

type Tool = { name: string; description: string; inputSchema: Record<string, unknown>; path: (a: Record<string, unknown>) => string; post?: (a: Record<string, unknown>) => unknown; key?: boolean };
const KEY = (process.env.CORBEL_KEY ?? "").trim();

const str = (v: unknown, max = 64) => String(v ?? "").trim().slice(0, max);

const TOOLS: Tool[] = [
  {
    name: "trust_check",
    description: "Seven checks on a Robinhood Chain token before buying: honeypot (buy and sell simulated), exit now, tax, owner powers, liquidity lock, ticker clones, creator history. Pass a 0x address or a ticker.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Token address (0x…) or ticker" } }, required: ["query"] },
    path: (a) => `/api/token?q=${encodeURIComponent(str(a.query))}`,
  },
  {
    name: "quote",
    description: "Simulate a swap on every route (V2, v4, two hops through ETH or USDG) at the latest block. Returns amount out, gas and price impact. Nothing is signed.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "ETH, WETH, USDG or a token address" },
        to: { type: "string", description: "ETH, WETH, USDG or a token address" },
        amount: { type: "string", description: "Human amount of `from`, e.g. 0.5" },
      },
      required: ["from", "to", "amount"],
    },
    path: (a) => `/api/quote?from=${encodeURIComponent(str(a.from))}&to=${encodeURIComponent(str(a.to))}&amount=${encodeURIComponent(str(a.amount, 40))}`,
  },
  {
    name: "swap_plan",
    description: "Ready transactions for a swap from a given wallet: the approvals it still needs and the swap itself, already run as if signed at the latest block (what arrives, gas, or where it stops). Returns unsigned transactions for the agent's own wallet to sign; nothing is signed or sent here.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "ETH, USDG or a token address" },
        to: { type: "string", description: "ETH, USDG or a token address" },
        amount: { type: "string", description: "Human amount of `from`, e.g. 25" },
        wallet: { type: "string", description: "The 0x wallet that will sign" },
        slippage: { type: "number", description: "Largest slippage as a fraction, 0.01 = 1%", default: 0.01 },
      },
      required: ["from", "to", "amount", "wallet"],
    },
    path: (a) => `/api/swap/plan?from=${encodeURIComponent(str(a.from))}&to=${encodeURIComponent(str(a.to))}&amount=${encodeURIComponent(str(a.amount, 40))}&wallet=${encodeURIComponent(str(a.wallet, 42))}&slippage=${Math.min(0.5, Math.max(0.0005, Number(a.slippage ?? 0.01) || 0.01))}`,
  },
  {
    name: "trade_guard",
    description: "Ask before every trade: may the agent make it under its owner's policy? Deny-first verdict (allow or deny) with each rule's result: Corbel Score floor, checks that must pass, simulated price impact, size cap, hooked pools, allow and deny lists. Trade only on allow.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Token address (0x…)" },
        side: { type: "string", enum: ["buy", "sell"] },
        pay: { type: "string", enum: ["USDG", "ETH", "WETH"], default: "USDG" },
        amount: { type: "string", description: "What the agent puts in: pay units on a buy, token units on a sell" },
        maxIn: { type: "string", description: "Largest trade allowed, optional" },
        minScore: { type: "number", description: "Lowest Corbel Score, 0 to 90", default: 60 },
        maxImpact: { type: "number", description: "Largest price impact as a fraction, 0.02 = 2%", default: 0.02 },
        must: { type: "string", description: "Checks that may not fail, comma-separated", default: "honeypot,tax,exit" },
        noHooks: { type: "boolean", description: "Refuse routes through v4 hooks", default: true },
        allow: { type: "string", description: "Only these token addresses, comma-separated, optional" },
        deny: { type: "string", description: "Never these token addresses, comma-separated, optional" },
      },
      required: ["token", "side", "amount"],
    },
    path: (a) => {
      const q = new URLSearchParams({ token: str(a.token), side: str(a.side, 4), pay: str(a.pay ?? "USDG", 4), amount: str(a.amount, 40), minScore: String(Number(a.minScore ?? 60) || 0), maxImpact: String(Number(a.maxImpact ?? 0.02) || 0), must: str(a.must ?? "honeypot,tax,exit", 120) });
      if (a.maxIn) q.set("maxIn", str(a.maxIn, 40));
      if (a.noHooks !== false) q.set("hooks", "0");
      if (a.allow) q.set("allow", str(a.allow, 2000));
      if (a.deny) q.set("deny", str(a.deny, 2000));
      return `/api/guard?${q.toString()}`;
    },
  },
  {
    name: "radar",
    description: "Newest pools on Robinhood Chain from Corbel's index, with the launcher's pool count and whether the pool is drained.",
    inputSchema: { type: "object", properties: { limit: { type: "number", description: "1 to 50", default: 10 } } },
    path: (a) => `/api/radar?limit=${Math.min(50, Math.max(1, Number(a.limit ?? 10) || 10))}`,
  },
  {
    name: "mandate_scenarios",
    description: "List the attack scenarios for the Corbel mandate lab.",
    inputSchema: { type: "object", properties: {} },
    path: () => "/api/mandate",
  },
  {
    name: "mandate_try",
    description: "Run one attack against a real Corbel mandate (deployed inside a simulation of the live chain). Shows which rule stopped the agent and how much bond it lost.",
    inputSchema: { type: "object", properties: { scenario: { type: "string", description: "Scenario id from mandate_scenarios" } }, required: ["scenario"] },
    path: (a) => `/api/mandate?s=${encodeURIComponent(str(a.scenario, 40))}`,
  },
  {
    name: "media_models",
    description: "The picture, video and voice models with their options and the most one run with the default options may cost in USD.",
    inputSchema: { type: "object", properties: {} },
    path: () => "/api/v1/media",
  },
  {
    name: "media_create",
    description: "Start a picture, video or voice job paid from the Credits of the CORBEL_KEY owner. Returns a job id; ask media_status until it is done.",
    inputSchema: {
      type: "object",
      properties: {
        model: { type: "string", description: "A model id from media_models" },
        prompt: { type: "string", description: "What to make, or the words to speak" },
        options: { type: "object", description: "Options from media_models, e.g. {\"aspect_ratio\": \"16:9\"}" },
      },
      required: ["model", "prompt"],
    },
    path: () => "/api/v1/media",
    post: (a) => ({ model: str(a.model, 80), prompt: str(a.prompt, 3000), options: a.options && typeof a.options === "object" ? a.options : undefined }),
    key: true,
  },
  {
    name: "media_status",
    description: "Whether a media job is working, done or failed. When done, the url opens with the same CORBEL_KEY.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The id media_create returned" } }, required: ["id"] },
    path: (a) => `/api/v1/media?id=${encodeURIComponent(str(a.id, 40))}`,
    key: true,
  },
];

function send(msg: unknown) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function callTool(name: string, args: Record<string, unknown>) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) return { isError: true, content: [{ type: "text", text: `Unknown tool ${name}` }] };
  try {
    if (t.key && !KEY) return { isError: true, content: [{ type: "text", text: "Set CORBEL_KEY to a Corbel model key (cm_…) to use this tool. Make one on corbel.finance in AI & GPUs, Credits." }] };
    const headers: Record<string, string> = { accept: "application/json", ...(t.key ? { authorization: `Bearer ${KEY}` } : {}), ...(t.post ? { "content-type": "application/json" } : {}) };
    const r = await fetch(API + t.path(args ?? {}), { method: t.post ? "POST" : "GET", headers, body: t.post ? JSON.stringify(t.post(args ?? {})) : undefined, signal: AbortSignal.timeout(90_000) });
    const text = await r.text();
    return { isError: !r.ok, content: [{ type: "text", text }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: `Corbel API did not answer: ${(e as Error).message}` }] };
  }
}

async function handle(m: { id?: number | string; method?: string; params?: Record<string, unknown> }) {
  const reply = (result: unknown) => m.id !== undefined && send({ jsonrpc: "2.0", id: m.id, result });
  switch (m.method) {
    case "initialize":
      return reply({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "corbel", version: "0.1.0" } });
    case "notifications/initialized":
    case "notifications/cancelled":
      return;
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const p = m.params as { name: string; arguments?: Record<string, unknown> };
      return reply(await callTool(p.name, p.arguments ?? {}));
    }
    default:
      if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  void handle(msg as Parameters<typeof handle>[0]);
});
process.stderr.write(`[corbel-mcp] ready, API ${API}\n`);
