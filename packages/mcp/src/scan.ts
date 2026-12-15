/**
 * corbel-mcp scan [folder] [--json]: reads the MCP configs and agent instruction files in a folder and reports what
 * puts an agent's money or keys at risk. It reads files only: no network, nothing is changed or sent anywhere.
 * Exit code 1 when anything critical or high is found, so it can stop a pull request in CI.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

import { looseJson, RANK, scanServer, scanText, serversOf, type Finding } from "./rules.ts";

export type { Finding };

/** MCP configs by their usual names and places (clients differ; all keep servers under mcpServers or servers). */
const CONFIGS = [".mcp.json", "mcp.json", ".cursor/mcp.json", ".vscode/mcp.json", ".gemini/settings.json", ".claude/settings.json", ".claude/settings.local.json", "claude_desktop_config.json", ".windsurf/mcp_config.json", ".codeium/windsurf/mcp_config.json"];
/** Files an agent reads as instructions: a key in one of them is a key in every prompt. */
const AGENT_FILES = /^(AGENTS\.md|CLAUDE\.md|GEMINI\.md|SKILL\.md|\.cursorrules|\.windsurfrules|copilot-instructions\.md)$/i;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "out", "vendor", "target", ".venv", "venv", "__pycache__"]);

function walk(dir: string, root: string, depth: number, out: string[]) {
  if (depth > 6 || out.length > 5000) return;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const p = join(dir, n);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(n)) walk(p, root, depth + 1, out);
    } else if (st.size < 2_000_000 && (AGENT_FILES.test(n) || CONFIGS.some((c) => relative(root, p).replace(/\\/g, "/").endsWith(c)))) out.push(p);
  }
}

export function scan(root: string): { files: string[]; servers: number; findings: Finding[] } {
  const files: string[] = [];
  walk(root, root, 0, files);
  for (const c of CONFIGS) {
    const p = join(root, c);
    if (existsSync(p) && !files.includes(p)) files.push(p);
  }
  const findings: Finding[] = [];
  let servers = 0;
  for (const p of files) {
    const rel = relative(root, p).replace(/\\/g, "/") || basename(p);
    const t = readFileSync(p, "utf8");
    if (p.endsWith(".json")) {
      const list = serversOf(looseJson(t));
      servers += list.length;
      for (const [n, s] of list) scanServer(rel, n, s, findings);
    } else scanText(rel, t, findings);
  }
  findings.sort((a, b) => RANK[a.level] - RANK[b.level]);
  return { files: files.map((p) => relative(root, p).replace(/\\/g, "/")), servers, findings };
}

export function runScan(argv: string[]): number {
  const json = argv.includes("--json");
  const root = argv.find((a) => !a.startsWith("--")) ?? ".";
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    process.stderr.write(`corbel-mcp scan: ${root} is not a folder\n`);
    return 2;
  }
  const r = scan(root);
  const bad = r.findings.filter((f) => f.level !== "medium").length;
  if (json) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else {
    const w = (s: string) => process.stdout.write(`${s}\n`);
    w(`corbel-mcp scan · ${r.files.length} file(s) read, ${r.servers} MCP server(s) · nothing was sent anywhere`);
    if (!r.findings.length) w("No keys in configs or agent files, every server over https or local, runners pinned, payers capped.");
    for (const f of r.findings) {
      w("");
      w(`${f.level.toUpperCase()}  ${f.file} · ${f.where}`);
      w(`  ${f.what}`);
      w(`  Fix: ${f.fix}`);
    }
    w("");
    w(`${r.findings.filter((f) => f.level === "critical").length} critical, ${r.findings.filter((f) => f.level === "high").length} high, ${r.findings.filter((f) => f.level === "medium").length} medium.`);
  }
  return bad ? 1 : 0;
}
