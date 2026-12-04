"use client";

/**
 * Three live columns (roadmap): new curve launches, curves about to graduate and tokens that just graduated to a pool,
 * side by side. New from /api/pads (tokens still on a curve, newest first), about to graduate from /api/pads/brief
 * (share of the curve sold), graduated from /api/pulse ("listed" events). All three are shared, cached reads; the
 * columns refresh every 15 seconds while the tab is visible. Risk chips come from holders reads the server already has.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { RiskChips, useRisk } from "./RiskChips";

type Pads = { pads?: { name: string; tone: string; tokens: { token: string; symbol: string | null; name: string | null; ago: number; stage: "curve" | "pool"; lookalike?: boolean }[] }[] };
type Brief = { near?: { token: string; symbol: string | null; pad: string; sold: number }[] };
type Pulse = { head?: number; events?: { kind: string; token: string; symbol: string | null; pad: string | null; block: number }[] };
type Item = { token: string; symbol: string; pad: string; tone?: string; meta: string; bar?: number; warn?: boolean };

const BLOCK_S = 1 / 9.5;
const ago = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`);

function useJson<T>(url: string) {
  const [d, setD] = useState<T | null>(null);
  useEffect(() => {
    let off = false;
    const load = () => {
      if (document.hidden) return;
      void fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
        .then((j) => !off && j && setD(j))
        .catch(() => undefined);
    };
    load();
    const id = setInterval(load, 15_000);
    return () => {
      off = true;
      clearInterval(id);
    };
  }, [url]);
  return d;
}

export function LiveColumns() {
  const pads = useJson<Pads>("/api/pads");
  const brief = useJson<Brief>("/api/pads/brief");
  const pulse = useJson<Pulse>("/api/pulse");
  const tone = new Map((pads?.pads ?? []).map((p) => [p.name, p.tone]));

  const fresh: Item[] = (pads?.pads ?? [])
    .flatMap((p) => p.tokens.filter((t) => t.stage === "curve").map((t) => ({ t, p })))
    .sort((a, b) => a.t.ago - b.t.ago)
    .slice(0, 14)
    .map(({ t, p }) => ({ token: t.token, symbol: t.symbol ?? t.token.slice(0, 8), pad: p.name, tone: p.tone, meta: `${ago(t.ago)} ago`, warn: t.lookalike }));
  const near: Item[] = (brief?.near ?? []).slice(0, 14).map((n) => ({ token: n.token, symbol: n.symbol ?? n.token.slice(0, 8), pad: n.pad, tone: tone.get(n.pad), meta: `${Math.round(n.sold * 100)}% sold`, bar: n.sold }));
  const head = pulse?.head ?? 0;
  const done: Item[] = (pulse?.events ?? [])
    .filter((e) => e.kind === "listed")
    .sort((a, b) => b.block - a.block)
    .slice(0, 14)
    .map((e) => ({ token: e.token, symbol: e.symbol ?? e.token.slice(0, 8), pad: e.pad ?? "—", tone: tone.get(e.pad ?? ""), meta: head ? `${ago((head - e.block) * BLOCK_S)} ago` : "" }));

  const risk = useRisk([...fresh, ...near, ...done].map((x) => x.token));
  const cols: { id: string; title: string; note: string; items: Item[] | null }[] = [
    { id: "new", title: "New", note: "on a curve, newest first", items: pads ? fresh : null },
    { id: "near", title: "About to graduate", note: "most of the curve sold", items: brief ? near : null },
    { id: "done", title: "Graduated", note: "moved to a pool", items: pulse ? done : null },
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {cols.map((c) => (
        <section key={c.id} aria-label={c.title} className="min-w-0 overflow-hidden rounded-2xl border border-[#242424] bg-[#0f0f0f]">
          <header className="flex items-baseline justify-between gap-2 border-b border-[#242424] px-4 py-3">
            <p className="flex items-center gap-2 text-[15px] font-semibold text-text">
              <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-leaf" />
              {c.title}
            </p>
            <span className="text-[12px] text-muted">{c.note}</span>
          </header>
          {!c.items ? (
            <p className="px-4 py-6 text-[13px] text-muted">Reading…</p>
          ) : !c.items.length ? (
            <p className="px-4 py-6 text-[13px] text-muted">Nothing here right now.</p>
          ) : (
            <ul className="divide-y divide-[#1c1c1c]">
              {c.items.map((x) => (
                <li key={x.token}>
                  <Link href={`/app/trade/terminal?token=${x.token}`} className="block px-4 py-2.5 hover:bg-[#141414]">
                    <span className="flex items-center gap-2 text-[13px]">
                      <span className="truncate font-mono text-text">{x.symbol}</span>
                      {x.warn && <span className="rounded border border-flesh/60 px-1 text-[10.5px] text-flesh">lookalike</span>}
                      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11.5px] text-muted">
                        <i className="h-1.5 w-1.5 rounded-full" style={{ background: x.tone ?? "#555" }} />
                        {x.pad}
                      </span>
                    </span>
                    <span className="mt-1 flex items-center gap-2">
                      {x.bar !== undefined && (
                        <span className="h-1 w-20 rounded-full bg-[#1c1c1c]">
                          <span className={cx("block h-full rounded-full", x.bar >= 0.9 ? "bg-leaf" : "bg-[#e3b341]")} style={{ width: `${Math.min(100, x.bar * 100)}%` }} />
                        </span>
                      )}
                      <span className="font-mono text-[11.5px] text-muted">{x.meta}</span>
                      <RiskChips r={risk[x.token.toLowerCase()]} className="ml-auto" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
