#!/usr/bin/env node
/**
 * Corbel MCP server (stdio). Gives an AI agent Corbel's tools: Trust checks, simulated quotes, ready unsigned swaps, a
 * pre-trade guard, the pool radar, the mandate lab and, with a Corbel model key (cm_…), Corbel Agent, Corbel Model,
 * models, media and GPUs paid from the key owner's Credits. It never signs or sends anything on chain. The key is only
 * sent to the Corbel API and never printed.
 *
 *   corbel-mcp                 the server over stdio
 *   corbel-mcp doctor          checks Node, the API, the key and the policy; exit 1 when something is wrong
 *   corbel-mcp policy [--json] prints which tools this setup allows and the spending limits
 *   corbel-mcp scan [dir]      checks MCP configs and agent files for keys and payment risks (no network)
 *
 * Policy, all optional, set in the environment:
 *   CORBEL_PROFILE=readonly    only tools that change nothing and spend nothing
 *   CORBEL_TOOLS=a,b           only these tools;  CORBEL_DENY_TOOLS=a,b  never these
 *   CORBEL_BUDGET_USD=2        what this session may spend in all
 *   CORBEL_MAX_CALL_USD=0.5    the most one call may cost; a paid tool whose cost cannot be known first is refused
 *
 * No dependencies: MCP is JSON-RPC 2.0, one message per line on stdin/stdout. Logs go to stderr only.
 */
import { createInterface } from "node:readline";
import { answer, methodOf, TOOLS, VERSION, type Tool, type ToolResult } from "./tools.ts";
import { runScan } from "./scan.ts";

const API = (process.env.CORBEL_API ?? "https://corbel.finance").replace(/\/$/, "");
const KEY = (process.env.CORBEL_KEY ?? "").trim();
const money = (v: number) => `$${v.toFixed(2)}`;
const num = (v: string | undefined) => Math.max(0, Number(v ?? 0) || 0);
const list = (v: string | undefined) =>
  new Set(
    (v ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );

/** The policy this process runs under, read once from the environment. */
const POLICY = {
  profile: (process.env.CORBEL_PROFILE ?? "full").trim().toLowerCase() === "readonly" ? ("readonly" as const) : ("full" as const),
  only: list(process.env.CORBEL_TOOLS),
  deny: list(process.env.CORBEL_DENY_TOOLS),
  /** This session's spending cap in dollars (0: none): the key's own spend today, read from the API, is the meter. */
  budget: num(process.env.CORBEL_BUDGET_USD),
  /** The most one paid call may cost (0: no per-call cap). */
  perCall: num(process.env.CORBEL_MAX_CALL_USD),
};
const unknownNames = [...POLICY.only, ...POLICY.deny].filter((n) => !TOOLS.some((t) => t.name === n));

/** Whether this setup lets the agent see and call a tool at all. */
function allowed(t: Tool): boolean {
  if (POLICY.deny.has(t.name)) return false;
  if (POLICY.only.size && !POLICY.only.has(t.name)) return false;
  if (POLICY.profile === "readonly" && !t.readOnly) return false;
  return true;
}

const sub = process.argv[2];
if (sub === "--version" || sub === "-v") {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}
if (sub === "--help" || sub === "-h" || sub === "help") {
  process.stdout.write(
    [
      `corbel-mcp ${VERSION}`,
      "corbel-mcp                 the MCP server over stdio",
      "corbel-mcp doctor          check Node, the Corbel API, the key and the policy (exit 1 when something is wrong)",
      "corbel-mcp policy [--json] which tools this setup allows and its spending limits",
      "corbel-mcp scan [dir]      check MCP configs and agent files for keys and payment risks (exit 1 on critical or high)",
      "",
      "Environment: CORBEL_KEY, CORBEL_API, CORBEL_PROFILE=readonly, CORBEL_TOOLS, CORBEL_DENY_TOOLS, CORBEL_BUDGET_USD, CORBEL_MAX_CALL_USD",
      "",
    ].join("\n"),
  );
  process.exit(0);
}
if (sub === "scan") process.exit(runScan(process.argv.slice(3)));

async function getJson(path: string, withKey: boolean): Promise<{ ok: boolean; status: number; body: unknown; ms: number }> {
  const t0 = Date.now();
  try {
    const r = await fetch(API + path, { headers: { accept: "application/json", ...(withKey && KEY ? { authorization: `Bearer ${KEY}` } : {}) }, signal: AbortSignal.timeout(20_000) });
    const body = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, body, ms: Date.now() - t0 };
  } catch {
    return { ok: false, status: 0, body: null, ms: Date.now() - t0 };
  }
}

function policyView() {
  return {
    version: VERSION,
    api: API,
    key: KEY ? "set" : "not set",
    profile: POLICY.profile,
    only: [...POLICY.only],
    deny: [...POLICY.deny],
    session_budget_usd: POLICY.budget || null,
    per_call_usd: POLICY.perCall || null,
    unknown_tool_names: unknownNames,
    tools: TOOLS.map((t) => ({ name: t.name, on: allowed(t), paid: !t.readOnly && !t.stops && !!t.key, needs_key: !!t.key })),
  };
}

if (sub === "policy") {
  const v = policyView();
  if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
  else {
    const on = v.tools.filter((t) => t.on);
    process.stdout.write(
      [
        `corbel-mcp ${VERSION}, API ${API}, key ${v.key}`,
        `profile ${v.profile}${v.only.length ? `, only ${v.only.join(",")}` : ""}${v.deny.length ? `, never ${v.deny.join(",")}` : ""}`,
        `session budget ${v.session_budget_usd ? money(v.session_budget_usd) : "none"}, per call ${v.per_call_usd ? money(v.per_call_usd) : "none"}`,
        `${on.length} of ${v.tools.length} tools on:`,
        ...on.map((t) => `  ${t.name}${t.paid ? "  (paid)" : ""}${t.needs_key && !KEY ? "  (needs CORBEL_KEY)" : ""}`),
        ...(unknownNames.length ? [`unknown tool names in CORBEL_TOOLS/CORBEL_DENY_TOOLS: ${unknownNames.join(", ")}`] : []),
        "",
      ].join("\n"),
    );
  }
  process.exit(0);
}

if (sub === "doctor") {
  const lines: string[] = [];
  let bad = 0;
  const say = (ok: boolean | null, text: string) => {
    if (ok === false) bad++;
    lines.push(`${ok === null ? "  -  " : ok ? "  ok " : "  !! "} ${text}`);
  };
  const major = Number(process.versions.node.split(".")[0]);
  say(major >= 20, `Node ${process.versions.node}${major >= 20 ? "" : " (20 or newer is needed)"}`);
  const models = await getJson("/api/v1/models", false);
  const n = Array.isArray((models.body as { data?: unknown[] } | null)?.data) ? (models.body as { data: unknown[] }).data.length : 0;
  say(models.ok, models.ok ? `Corbel API ${API} answers (${models.ms} ms, ${n} models)` : `Corbel API ${API} did not answer (${models.status || "no connection"})`);
  if (!KEY) say(null, "CORBEL_KEY not set: the free read tools work; Corbel Agent, Corbel Model, models, media and GPUs need a key");
  else if (!/^cm_\S{8,}$/.test(KEY)) say(false, "CORBEL_KEY does not look like a Corbel model key (cm_…)");
  else {
    const g = await getJson("/api/v1/gpu", true);
    const k = (g.body as { key?: { spentToday?: number; cap?: number | null; gpu?: boolean } } | null)?.key;
    if (g.status === 401 || g.status === 403) say(false, "CORBEL_KEY was refused: it was revoked or mistyped. Make a new one in AI & GPUs, Credits");
    else if (!g.ok || !k) say(false, `CORBEL_KEY could not be checked (${g.status || "no connection"})`);
    else say(true, `CORBEL_KEY works: spent today ${money(Number(k.spentToday) || 0)}${k.cap ? ` of a ${money(k.cap)} daily cap` : ", no daily cap set on the key"}${k.gpu ? ", GPUs on" : ", GPUs off for this key"}`);
  }
  const v = policyView();
  say(unknownNames.length ? false : true, `policy: profile ${v.profile}, ${v.tools.filter((t) => t.on).length} of ${v.tools.length} tools on${unknownNames.length ? `; unknown names ${unknownNames.join(", ")}` : ""}`);
  if (KEY && POLICY.profile === "full" && !POLICY.budget && !POLICY.perCall) say(null, "no CORBEL_BUDGET_USD or CORBEL_MAX_CALL_USD: only the key's daily cap limits what an agent spends");
  process.stdout.write(`corbel-mcp ${VERSION} doctor\n${lines.join("\n")}\n${bad ? `${bad} problem${bad > 1 ? "s" : ""}` : "all good"}\n`);
  process.exit(bad ? 1 : 0);
}

/**
 * This session's meter: what the key's spend today grew by since the session started (a new UTC day starts the key's
 * count from zero, so a drop counts as a new day, not as money back), plus the full budget of every Corbel Model run and
 * eval it started, which are charged only when they end. Counting a run's whole budget is on the safe side.
 */
const meter = { used: 0, last: null as number | null, held: 0 };
async function sessionUsed(): Promise<number | null> {
  const now = await spentToday();
  if (now === null) return null;
  if (meter.last !== null) meter.used += now >= meter.last ? now - meter.last : now;
  meter.last = now;
  return meter.used + meter.held;
}
/** Paid calls run one at a time, so two calls cannot both pass the same budget check. */
let paidChain: Promise<unknown> = Promise.resolve();

/** What the key has spent today, as the API counts it, or null when it cannot be read. */
async function spentToday(): Promise<number | null> {
  const r = await getJson("/api/v1/gpu", true);
  const v = Number((r.body as { key?: { spentToday?: unknown } } | null)?.key?.spentToday);
  return r.ok && Number.isFinite(v) ? v : null;
}

/** The most one call of a tool may cost, when it can be known before the call; null when it cannot. */
async function mostCost(t: Tool, args: Record<string, unknown>): Promise<number | null> {
  if (t.spend === "budget") return Math.max(0, Number(args.budget ?? 0.5) || 0.5);
  if (t.spend === "eval") {
    if (args.dry_run === true) return 0;
    try {
      const body = JSON.stringify({ ...(t.post ? (t.post(args) as Record<string, unknown>) : {}), dry_run: true });
      const r = await fetch(API + t.path(args), { method: "POST", headers: { accept: "application/json", "content-type": "application/json", authorization: `Bearer ${KEY}` }, body, signal: AbortSignal.timeout(30_000) });
      const v = Number(((await r.json().catch(() => null)) as { cap_usd?: unknown } | null)?.cap_usd);
      return r.ok && Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  }
  if (t.spend === "media") {
    // mostUsd is for the default options; other options (a longer video, a higher quality) can cost more
    if (args.options && typeof args.options === "object" && Object.keys(args.options).length) return null;
    const r = await getJson("/api/v1/media", false);
    const m = ((r.body as { models?: { id: string; mostUsd?: number }[] } | null)?.models ?? []).find((x) => x.id === String(args.model ?? ""));
    // mostUsd is a list price and the final price depends on the key owner's tier: check against a safe upper bound
    return m && Number.isFinite(Number(m.mostUsd)) ? Number(m.mostUsd) * 1.15 : null;
  }
  if (t.spend === "gpu") {
    // the reserve is taken at each card's hold rate for the minutes asked; auto may pick any card
    const r = await getJson("/api/v1/gpu", true);
    const all = (r.body as { choices?: { id: string; hold?: number; hourly?: number }[] } | null)?.choices ?? [];
    const rate = (c: { hold?: number; hourly?: number }) => Number(c.hold ?? c.hourly);
    const want = String(args.gpu ?? "auto");
    const rates = (want === "auto" ? all : all.filter((c) => c.id === want)).map(rate).filter(Number.isFinite);
    const min = Number(args.minutes);
    return rates.length && Number.isFinite(min) && min > 0 ? (Math.max(...rates) * min) / 60 : null;
  }
  return null;
}

/** Before a paid call: null to go on, or why this setup may not make it. Stopping something is never held back. */
async function refused(t: Tool, args: Record<string, unknown>): Promise<string | null> {
  if (t.readOnly || t.stops || !t.key) return null;
  if (t.spend === "eval" && args.dry_run === true) return null;
  if (POLICY.perCall) {
    const most = await mostCost(t, args);
    if (most === null) return `This server has a per-call cap (CORBEL_MAX_CALL_USD=${money(POLICY.perCall)}) and the most ${t.name} may cost cannot be known before the call, so nothing was called.`;
    if (most > POLICY.perCall + 1e-9) return `This call may cost up to ${money(most)}, over the per-call cap of ${money(POLICY.perCall)} (CORBEL_MAX_CALL_USD). Nothing was called. Ask for less (a smaller budget, fewer minutes, another model).`;
  }
  if (POLICY.budget) {
    const used = await sessionUsed();
    if (used === null) return "This session has a budget (CORBEL_BUDGET_USD) and the key's spending could not be read, so nothing was called.";
    if (used >= POLICY.budget - 1e-9) return `This session's budget of ${money(POLICY.budget)} is spent (${money(used)} so far). Nothing was called. Start a new session or raise CORBEL_BUDGET_USD.`;
    if (t.spend) {
      const most = await mostCost(t, args);
      if (most !== null && used + most > POLICY.budget + 1e-9) return `This call may cost up to ${money(most)} and only ${money(POLICY.budget - used)} of this session's ${money(POLICY.budget)} budget is left. Nothing was called.`;
    }
  }
  return null;
}

function send(msg: unknown) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function callTool(t: Tool, args: Record<string, unknown>): Promise<ToolResult> {
  const paid = !t.readOnly && !t.stops && !!t.key && !(t.spend === "eval" && args.dry_run === true);
  if (!paid) return callOne(t, args, false);
  const run = paidChain.then(() => callOne(t, args, true));
  paidChain = run.catch(() => null);
  return run;
}

async function callOne(t: Tool, args: Record<string, unknown>, paid: boolean): Promise<ToolResult> {
  try {
    if (t.key && !KEY) return { isError: true, content: [{ type: "text", text: "Set CORBEL_KEY to a Corbel model key (cm_…) to use this tool. Make one on corbel.finance in AI & GPUs, Credits." }] };
    const stop = await refused(t, args);
    if (stop) return { isError: true, content: [{ type: "text", text: stop }] };
    const headers: Record<string, string> = { accept: "application/json", ...(t.key ? { authorization: `Bearer ${KEY}` } : {}), ...(t.post ? { "content-type": "application/json" } : {}) };
    const r = await fetch(API + t.path(args), { method: methodOf(t), headers, body: t.post ? JSON.stringify(t.post(args)) : undefined, signal: AbortSignal.timeout(90_000) });
    const text = await r.text();
    // a run or an eval that started holds its budget until it ends: the session counts all of it now
    if (paid && r.ok && POLICY.budget && (t.spend === "budget" || t.spend === "eval")) {
      const most = await mostCost(t, args).catch(() => null);
      meter.held += most ?? 0;
    }
    return { isError: !r.ok, content: [{ type: "text", text }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: `Corbel API did not answer: ${(e as Error).message}` }] };
  }
}

async function handle(m: Parameters<typeof answer>[0]) {
  const out = await answer(m, callTool, allowed);
  if (out) send(out);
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
const limits = [POLICY.profile === "readonly" ? "read-only" : "", POLICY.budget ? `session budget ${money(POLICY.budget)}` : "", POLICY.perCall ? `per call ${money(POLICY.perCall)}` : ""].filter(Boolean).join(", ");
process.stderr.write(`[corbel-mcp] ${VERSION} ready, API ${API}${limits ? `, ${limits}` : ""}\n`);
if (unknownNames.length) process.stderr.write(`[corbel-mcp] unknown tool names in the policy: ${unknownNames.join(", ")}\n`);
