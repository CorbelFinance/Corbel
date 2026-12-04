import Link from "next/link";
import { blockTone } from "@corbel/config";
import { toolOf } from "./nav";

/**
 * The top of every tool: its modes as a switch and its actions, on one line, nothing else. The name is kept for screen
 * readers and search only.
 */
export function PageHead({
  path,
  title,
  line,
  risks: _risks = [],
  actions,
  status = "live",
}: {
  path: string;
  title?: string;
  line?: string;
  risks?: string[];
  actions?: React.ReactNode;
  status?: "live" | "preview" | "soon";
}) {
  const hit = toolOf(path);
  const tool = hit?.tool;
  const group = hit?.group;
  const name = title ?? tool?.label ?? "";
  void line;
  const modes = tool?.modes && tool.modes.length > 1 ? tool.modes : null;
  const tone = group && group.id !== "home" && group.id !== "more" ? blockTone(group.id) : undefined;
  const switcher = modes && (
    <nav aria-label={`${name} modes`} className="v2-modes">
      {modes.map((m) => {
        const on = m.href === path.replace(/\/$/, "");
        return (
          <Link key={m.href} href={m.href} aria-current={on ? "page" : undefined} className={on ? "on" : undefined}>
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
  // Tools are instruments, not landing pages: no title band, no description, no status line. The tool
  // starts at the top; only what works stays, the tool's modes and its actions, on one line. The name stays for screen
  // readers and search.
  return (
    <header className="v2-head-min" style={tone ? ({ "--tone": tone } as React.CSSProperties) : undefined}>
      <h1 className="sr-only">{name}</h1>
      {(switcher || actions || status !== "live") && (
        <div className="flex flex-wrap items-center gap-3 pt-3">
          {switcher}
          {status !== "live" && <span className={`v2-state ${status}`}>{status === "preview" ? "Preview" : "Opens soon"}</span>}
          {actions && <div className="v2-actions ml-auto">{actions}</div>}
        </div>
      )}
    </header>
  );
}
