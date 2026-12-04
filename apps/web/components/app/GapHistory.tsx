"use client";

/**
 * Stocks · gap history: every recorded weekend, each stock token's chain price just before Monday's bell against
 * Friday's close, Monday's official open, and whether the open closed the gap (same way, at least half of it).
 * Per token: how often that happened. Recorded from the first weekend the sweep ran; nothing is backfilled.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { fmtPx } from "./Candles";
import { Idle } from "./kit";
import { Panel } from "./stocks/Workspace";
import { TokenCell } from "./stocks/Rows";

type Row = { week: string; symbol: string; token: string; close: number; chain: number; open: number | null; gap: number; move: number | null; closed: number | null };
type H = { weeks: { week: string; rows: Row[] }[]; bySymbol: { symbol: string; weekends: number; closed: number }[] };
const pct = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;
const monday = (week: string) => new Date(Date.parse(`${week}T00:00:00Z`) + 3 * 86_400_000).toUTCString().slice(0, 11);

export function GapHistory() {
  const [h, setH] = useState<H | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch("/api/gap?history=1")
      .then((r) => r.json())
      .then((j: H) => setH(j))
      .catch(() => setErr(true));
  }, []);
  const last = h?.weeks[0];
  const settled = (h?.bySymbol ?? []).filter((s) => s.weekends > 0);
  const maxGap = Math.max(...(last?.rows ?? []).map((r) => Math.abs(r.gap)), 0.001);
  return (
    <Panel
      title="Gap history"
      note={h ? `${h.weeks.length} weekend${h.weeks.length === 1 ? "" : "s"} recorded${last ? ` · last: the weekend before ${monday(last.week)}` : ""}` : "reading…"}
      flush
      foot={
        <span className="flex flex-wrap justify-between gap-2">
          <span>Chain = the last pool price before Monday&apos;s bell · Closed = Monday&apos;s open moved the same way, at least half the gap</span>
          <span>Recorded live from the first weekend, not backfilled</span>
        </span>
      }
    >
      {err ? (
        <Idle>The history did not load. Try again in a minute.</Idle>
      ) : !h ? (
        <div className="h-48" />
      ) : !last ? (
        <Idle>Recording starts with the next weekend: the chain price is kept from Friday&apos;s close to Monday&apos;s bell, then checked against Monday&apos;s open.</Idle>
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="min-w-0 overflow-x-auto">
            <table className="stx-table min-w-[640px]">
              <thead>
                <tr>
                  <th>Token</th>
                  <th className="num">Friday close</th>
                  <th>Weekend gap on chain</th>
                  <th className="num">Monday open</th>
                  <th className="text-right">Closed</th>
                </tr>
              </thead>
              <tbody>
                {last.rows.map((r) => (
                  <tr key={r.symbol}>
                    <td>
                      <TokenCell token={r.token} symbol={r.symbol} name={r.symbol} sub={r.closed === null ? "waiting for the open" : r.gap >= 0 ? "chain above the close" : "chain below the close"} size={28} href={`/app/trade/terminal?token=${r.token}`} />
                    </td>
                    <td className="num text-muted">${fmtPx(r.close)}</td>
                    <td>
                      {/* a centred bar: right and green when the chain priced above Friday's close, left and red below */}
                      <span className="flex items-center gap-3">
                        <span className="relative h-[5px] w-28 shrink-0 rounded-full bg-[#15181d]">
                          <span aria-hidden className="absolute top-[-3px] left-1/2 h-[11px] w-px bg-white/20" />
                          <span className={cx("absolute top-0 h-full rounded-full", r.gap >= 0 ? "left-1/2 bg-leaf" : "right-1/2 bg-flesh")} style={{ width: `${(Math.abs(r.gap) / maxGap) * 50}%` }} />
                        </span>
                        <span className={cx("font-mono text-[12.5px] tabular-nums", r.gap >= 0 ? "text-leaf" : "text-flesh")}>{`$${fmtPx(r.chain)} · ${pct(r.gap)}`}</span>
                      </span>
                    </td>
                    <td className="num text-text">{r.open === null ? <span className="text-(--stx-dim)">after the bell</span> : `$${fmtPx(r.open)} · ${pct(r.move ?? 0)}`}</td>
                    <td className="text-right font-mono text-[12px]">
                      {r.closed === null ? (
                        <span className="text-(--stx-dim)">—</span>
                      ) : r.closed ? (
                        <span className="rounded-[5px] bg-leaf/10 px-1.5 py-0.5 text-leaf">Yes</span>
                      ) : (
                        <span className="rounded-[5px] bg-flesh/10 px-1.5 py-0.5 text-flesh">No</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-(--stx-line) p-4 lg:border-t-0 lg:border-l"><div className="lg:sticky lg:top-4">
            <p className="text-[11px] uppercase tracking-[0.04em] text-(--stx-dim)">How often Monday closed it</p>
            {settled.length === 0 ? (
              <p className="mt-2 text-[12.5px] text-muted">Shown once a Monday open is in.</p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {settled.slice(0, 14).map((s) => (
                  <li key={s.symbol} className="grid grid-cols-[3.5rem_1fr_3.5rem] items-center gap-2 font-mono text-[12px]">
                    <span className="text-text">{s.symbol}</span>
                    <span className="flex h-[5px] gap-[2px] overflow-hidden rounded-full">
                      <span className="bg-leaf" style={{ width: `${(s.closed / s.weekends) * 100}%` }} />
                      <span className="flex-1 bg-[#20242a]" />
                    </span>
                    <span className="text-right tabular-nums text-muted">{`${s.closed}/${s.weekends}`}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-[11.5px] text-(--stx-dim)">A small record. It says what happened, not what will.</p>
          </div></div>
        </div>
      )}
    </Panel>
  );
}
