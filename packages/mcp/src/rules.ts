/**
 * The rules of corbel-mcp scan, with no file access: the command line runs them over a project (scan.ts), the site
 * runs them in the browser over a pasted config. Nothing here reads the disk or the network.
 */
export type Finding = { level: "critical" | "high" | "medium"; file: string; where: string; what: string; fix: string };

const PRIVATE_KEY = /(?<![0-9a-fA-F])(0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/;
const SECRET_VALUE = /^(sk-[A-Za-z0-9_-]{16,}|sk_live_[A-Za-z0-9]{16,}|cm_[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|[A-Za-z0-9+/_-]{32,}={0,2})$/;
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|MNEMONIC|SEED|PRIVATE|CREDENTIAL|AUTH)/i;
const WALLET_NAME = /(PRIVATE_?KEY|MNEMONIC|SEED_?PHRASE|WALLET_?KEY|SIGNER_?KEY)/i;
const PAYS = /(wallet|x402|pay|swap|trade|signer|transfer|bridge|onchain|evm|solana|defi)/i;
const BUDGET = /(BUDGET|LIMIT|CAP|MAX_?(CALL_)?(SPEND|USD|AMOUNT|VALUE)|ALLOWANCE)/i;
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;
const RUNNERS = new Set(["npx", "bunx", "pnpx", "uvx", "pipx"]);
/** A seed phrase: 12 or 24 short lowercase words in a row on one line. */
const SEED = /(?:^|[\s"'`:=])((?:[a-z]{3,8}\s+){11}[a-z]{3,8}|(?:[a-z]{3,8}\s+){23}[a-z]{3,8})(?:$|[\s"'`,])/m;

type Server = { command?: unknown; args?: unknown; env?: unknown; url?: unknown; serverUrl?: unknown; headers?: unknown; type?: unknown };

/** The package a runner starts and whether its version is pinned (name@1.2.3; @latest or none is not). */
function runnerPackage(cmd: string, args: string[]): { pkg: string; pinned: boolean } | null {
  if (!RUNNERS.has((cmd.split(/[\\/]/).pop() ?? "").replace(/\.cmd$/i, ""))) return null;
  const pkg = args.find((a) => !a.startsWith("-"));
  if (!pkg) return null;
  const at = pkg.lastIndexOf("@");
  const version = at > 0 ? pkg.slice(at + 1) : "";
  return { pkg, pinned: /^\d+\.\d+\.\d+/.test(version) || /==\d/.test(pkg) };
}

export function scanServer(file: string, name: string, s: Server, out: Finding[]) {
  const where = `server "${name}"`;
  const args = Array.isArray(s.args) ? s.args.map(String) : [];
  const env = s.env && typeof s.env === "object" ? (s.env as Record<string, unknown>) : {};
  const headers = s.headers && typeof s.headers === "object" ? (s.headers as Record<string, unknown>) : {};
  const url = typeof s.url === "string" ? s.url : typeof s.serverUrl === "string" ? s.serverUrl : "";

  for (const [k, raw] of Object.entries(env)) {
    const v = String(raw ?? "");
    if (!v || /^\$\{?[A-Z_][A-Z0-9_]*\}?$/.test(v)) continue; // a reference to the OS environment, not a value
    if (WALLET_NAME.test(k) || PRIVATE_KEY.test(v) || SEED.test(` ${v} `))
      out.push({ level: "critical", file, where: `${where}, env ${k}`, what: "A wallet private key or seed phrase is written in the config. Anyone who reads this file, or any tool the agent runs, can move the funds.", fix: "Remove it and move the funds to a new wallet. Give the agent a spending limit (a mandate or a budget key), never the wallet's key." });
    else if (SECRET_NAME.test(k) && SECRET_VALUE.test(v))
      out.push({ level: "high", file, where: `${where}, env ${k}`, what: "A secret is pasted into the config. Configs get committed, synced and shared.", fix: `Set ${k} in the OS environment or a secrets manager and reference it ($\{${k}}); rotate the one that was here.` });
  }
  for (const [k, raw] of Object.entries(headers)) {
    const v = String(raw ?? "");
    if (/\$\{?[A-Z_]/.test(v)) continue;
    if (/^(authorization|x-api-key|api-key|x-auth-token)$/i.test(k) && v.replace(/^Bearer\s+/i, "").length >= 16)
      out.push({ level: "high", file, where: `${where}, header ${k}`, what: "A key is pasted into a request header in the config.", fix: "Reference an environment variable instead and rotate the key that was here." });
  }
  for (const a of args)
    if (PRIVATE_KEY.test(a) || SEED.test(` ${a} `))
      out.push({ level: "critical", file, where: `${where}, args`, what: "A wallet private key or seed phrase is passed as an argument: it shows in the process list and in logs.", fix: "Remove it, move the funds to a new wallet, and give the agent a spending limit instead of a key." });
  if (url && !url.startsWith("https://") && !LOCAL.test(url))
    out.push({ level: "high", file, where: `${where}, url`, what: `The server is reached over plain ${url.split(":")[0]}: calls, keys and payment headers travel unencrypted.`, fix: "Use the https address, or run the server locally." });
  if (typeof s.command === "string") {
    const r = runnerPackage(s.command, args);
    if (r && !r.pinned)
      out.push({ level: "medium", file, where: `${where}, ${r.pkg}`, what: "The package is not pinned to a version: the next release runs with this agent's keys at the next start, unreviewed.", fix: `Pin it (${r.pkg.replace(/@latest$/, "")}@<version>) and update on purpose.` });
  }
  const text = `${name} ${String(s.command ?? "")} ${args.join(" ")} ${url}`;
  if (PAYS.test(text) && !Object.keys(env).some((k) => BUDGET.test(k)) && !args.some((a) => BUDGET.test(a)))
    out.push({ level: "medium", file, where, what: "This server looks like it can pay, trade or move funds, and no spending limit is set for it.", fix: "Set its budget or limit option, or use a key with a daily cap, so one bad call cannot spend everything." });
}

export function serversOf(j: unknown): [string, Server][] {
  if (!j || typeof j !== "object") return [];
  const o = j as Record<string, unknown>;
  const out: [string, Server][] = [];
  for (const k of ["mcpServers", "servers", "context_servers"]) {
    const v = o[k];
    if (v && typeof v === "object") for (const [n, s] of Object.entries(v as Record<string, unknown>)) if (s && typeof s === "object") out.push([n, s as Server]);
  }
  // project entries of a client's own settings file (projects: {path: {mcpServers}})
  const p = o.projects;
  if (p && typeof p === "object") for (const v of Object.values(p as Record<string, unknown>)) out.push(...serversOf(v));
  return out;
}

/** JSON with comments and trailing commas, as editors allow in their settings. */
export function looseJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    try {
      return JSON.parse(t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1").replace(/,\s*([}\]])/g, "$1"));
    } catch {
      return null;
    }
  }
}

export function scanText(file: string, t: string, out: Finding[]) {
  const lines = t.split(/\r?\n/);
  lines.forEach((l, i) => {
    // 64 hex digits are also transaction hashes and roots: critical only when the line calls it a key
    if (PRIVATE_KEY.test(l) && /(private|secret|signer|key\b|key[:=\s"'])/i.test(l) && !/(tx|hash|transaction|block|root|commit|sha)/i.test(l))
      out.push({ level: "critical", file, where: `line ${i + 1}`, what: "A wallet private key seems to be written in a file the agent reads as instructions.", fix: "Remove it and move the funds to a new wallet; agents get limits, never keys." });
    else if (PRIVATE_KEY.test(l) && !/(tx|hash|transaction|block|root|commit|sha|address)/i.test(l))
      out.push({ level: "medium", file, where: `line ${i + 1}`, what: "A 64-digit hex value sits in a file the agent reads as instructions. If it is a private key, it is in every prompt.", fix: "If it is a key, remove it and move the funds; if it is a hash, name it as one on that line." });
    else if (SEED.test(` ${l} `) && /(seed|mnemonic|phrase|recovery|wallet)/i.test(l))
      out.push({ level: "critical", file, where: `line ${i + 1}`, what: "A seed phrase seems to be written in a file the agent reads as instructions.", fix: "Remove it and move the funds to a wallet made with a new phrase." });
    else if (/\b(sk-[A-Za-z0-9_-]{20,}|cm_[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/.test(l))
      out.push({ level: "high", file, where: `line ${i + 1}`, what: "An API key is written in a file the agent reads as instructions: it is in every prompt and every log.", fix: "Remove it, rotate it, and give the agent the key through the environment." });
  });
}

export const RANK = { critical: 0, high: 1, medium: 2 } as const;

/** One config given as text: whether it is JSON, how many MCP servers it has and what is wrong with them. */
export function scanConfig(file: string, text: string): { valid: boolean; servers: number; findings: Finding[] } {
  const j = looseJson(text);
  const findings: Finding[] = [];
  const list = serversOf(j);
  for (const [n, s] of list) scanServer(file, n, s, findings);
  return { valid: !!j && typeof j === "object", servers: list.length, findings: findings.sort((a, b) => RANK[a.level] - RANK[b.level]) };
}
