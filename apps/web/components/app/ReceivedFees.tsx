"use client";

/**
 * Earn · pool page. What the pool actually paid its providers, measured from the pool's own fee growth, next to the
 * rate the table quotes from the last day's volume. A gap either way is shown as it is.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";

type Res = { quoted: number | null; received: null | { from: number; to: number; days: number; apr: number; yield: number; daily: { at: number; apr: number }[]; fullRange: boolean }; gap: number | null };

const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 2 : 1)}%`;

export function ReceivedFees({ pair }: { pair: string }) {
  const [d, setD] = useState<Res | null>(null);
  useEffect(() => {
    let off = false;
    fetch(`/api/earn/received?pair=${pair}&days=7`)
      .then((r) => (r.ok ? (r.json() as Promise<Res>) : null))
      .then((j) => !off && setD(j))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [pair]);
  if (!d) return null;
  const r = d.received;
  const max = Math.max(d.quoted ?? 0, r?.apr ?? 0, ...(r?.daily.map((x) => x.apr) ?? []), 1e-9);
  return (
    <section aria-label="Received, not quoted" className="overflow-hidden rounded-2xl border border-line bg-[#0f0f0f]">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-4">
        <h2 className="text-[15px] font-semibold text-text">Received, not quoted</h2>
        <p className="text-[12px] text-muted">{r ? `measured over ${r.days >= 1 ? `${r.days.toFixed(1)} days` : `${Math.round(r.days * 24)} hours`}` : "measuring"}</p>
      </header>
      <div className="grid gap-px bg-line sm:grid-cols-2">
        {[
          { k: "Quoted", v: d.quoted, note: "last day's volume times the fee, over the pool's size" },
          { k: "Received", v: r?.apr ?? null, note: r ? (r.fullRange ? "the pool's own fee growth, for a full-range position" : "the growth of one LP token's share of the reserves") : "needs six hours of hourly marks" },
        ].map((x) => (
          <div key={x.k} className="bg-[#0f0f0f] px-5 py-4">
            <p className="text-[12px] text-muted">{x.k}</p>
            <p className="mt-1 font-mono text-[24px] tabular-nums text-text">{x.v == null ? "—" : `${pct(x.v)} a year`}</p>
            <span className="mt-2 block h-[5px] overflow-hidden rounded-full bg-white/[0.05]">
              <span className={cx("block h-full", x.k === "Received" ? "bg-leaf" : "bg-white/40")} style={{ width: `${x.v == null ? 0 : Math.min(100, (x.v / max) * 100)}%` }} />
            </span>
            <p className="mt-1.5 text-[11.5px] text-muted">{x.note}</p>
          </div>
        ))}
      </div>
      {r && r.daily.length > 1 && (
        <div className="flex h-16 items-end gap-1 border-t border-line px-5 py-3" aria-label="Received rate day by day">
          {r.daily.map((x) => (
            <span key={x.at} title={`${new Date(x.at).toISOString().slice(0, 10)} · ${pct(x.apr)} a year`} className="flex-1 rounded-sm bg-leaf/60" style={{ height: `${Math.max(4, (x.apr / max) * 100)}%` }} />
          ))}
        </div>
      )}
      <p className="border-t border-line px-5 py-3 text-[11.5px] leading-relaxed text-muted">
        {r && d.gap != null ? `The pool paid ${Math.abs(d.gap) < 0.05 ? "about what is quoted" : d.gap > 0 ? `${pct(d.gap)} more than quoted` : `${pct(-d.gap)} less than quoted`} over this window. ` : ""}
        The received rate comes from the pool&apos;s state read every hour, so it counts every fee actually paid, including swaps the day&apos;s volume missed and dynamic fees. Past fees, before any loss from the price moving.
      </p>
    </section>
  );
}
