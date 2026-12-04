"use client";

/**
 * The charts under the board, all from the same read, every bar a click away from the planner:
 *  - where the LP money went over the last day: fees earned against what the price move took back, per pool;
 *  - size against pay: each pool's share of the money in pools beside its share of the fees, so a pool that pays far
 *    more than its size stands out;
 *  - every pool side by side: what $1,000 kept day by day, for the pools with a record.
 */
import { stockSet } from "../stockSet";
import { createContext, useContext, useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { TokenAvatar } from "../TokenAvatar";
import { splitOf, useEarn, type EarnPool } from "./EarnHub";
import { POOL_COL, pct, pickPool, usd } from "./fmt";

/** Stock tokens draw the issuer's mark, the same as on the board. */
const Stocks = createContext<Set<string>>(new Set());

const dollars = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;

function Head({ title, line, right }: { title: string; line: string; right?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-2 border-b border-(--stx-line) px-5 py-3.5">
      <div className="min-w-0">
        <h2 className="text-[14.5px] font-semibold text-(--stx-text)">{title}</h2>
        <p className="text-[12px] text-(--stx-muted)">{line}</p>
      </div>
      {right}
    </header>
  );
}

function Name({ p }: { p: EarnPool }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-[12.5px] text-(--stx-text)">
      <TokenAvatar address={p.token} symbol={p.symbol} size={20} stock={useContext(Stocks).has(p.token.toLowerCase())} />
      <span className="truncate">{`${p.symbol}/${p.base}`}</span>
    </span>
  );
}

function MoneyWent({ pools }: { pools: EarnPool[] }) {
  const rows = pools
    .map((p) => ({ p, s: splitOf(p) }))
    .filter((r): r is { p: EarnPool; s: NonNullable<ReturnType<typeof splitOf>> } => r.s != null)
    .sort((a, b) => b.s.net - a.s.net);
  // one scale for every pool, set by the typical pool: a pool that fell far behind holding runs off the edge, marked
  const mags = rows.flatMap((r) => [r.s.fy, Math.abs(r.s.il)]).filter((v) => v > 0).sort((a, b) => a - b);
  const typical = mags[Math.floor(mags.length * 0.75)] ?? 0;
  const m = Math.max(1e-9, Math.min(mags[mags.length - 1] ?? 0, Math.max(typical * 1.6, ...rows.map((r) => r.s.fy))));
  const w = (v: number) => Math.min(50, (v / m) * 50);
  return (
    <section aria-label="Where the LP money went" className="stx-panel flex flex-col">
      <Head
        title="Where the LP money went, 24h"
        line="Fees earned against what the price move took back, full range."
        right={
          <p className="flex items-center gap-3 font-mono text-[11px] text-(--stx-muted)">
            <span className="flex items-center gap-1.5"><i className="h-2 w-2.5 rounded-sm bg-(--stx-down)" />move</span>
            <span className="flex items-center gap-1.5"><i className="h-2 w-2.5 rounded-sm bg-(--stx-up)" />fees</span>
            <span className="flex items-center gap-1.5"><i className="h-3 w-[2px] bg-(--stx-text)" />kept</span>
          </p>
        }
      />
      <ul className="flex-1 px-5 py-2">
        {rows.map(({ p, s }) => (
          <li key={p.pair}>
            <button
              type="button"
              onClick={() => pickPool(p.pair)}
              className="grid w-full grid-cols-[8.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 rounded-md py-1.5 text-left hover:bg-white/[0.025]"
              aria-label={`${p.symbol}/${p.base}: fees ${pct(s.fy)}, price move ${pct(s.il)}, kept ${pct(s.net)}`}
              title={`fees ${pct(s.fy, 3)} · move ${pct(s.il, 3)} · kept ${pct(s.net, 3)}`}
            >
              <Name p={p} />
              <span className="relative h-4 rounded bg-white/[0.025]">
                <span className="absolute inset-y-0.5 left-1/2 rounded-r-sm bg-(--stx-up)/85" style={{ width: `${w(s.fy)}%` }} />
                <span className="absolute inset-y-0.5 right-1/2 rounded-l-sm bg-(--stx-down)/85" style={{ width: `${w(Math.abs(s.il))}%` }} />
                <span className="absolute inset-y-0 left-1/2 w-px bg-white/25" />
                <span className="absolute -inset-y-0.5 w-[2px] bg-(--stx-text)" style={{ left: `calc(${50 + Math.sign(s.net) * w(Math.abs(s.net))}% - 1px)` }} />
                {Math.abs(s.il) > m && <span className="absolute inset-y-0 left-0.5 flex items-center font-mono text-[10px] font-semibold text-black">{pct(s.il, 0)}</span>}
              </span>
              <span className="text-right font-mono text-[12px]" style={{ color: s.net >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{dollars(s.net * 1000)}</span>
            </button>
          </li>
        ))}
      </ul>
      <footer className="stx-foot">Right column: what $1,000 in the pool kept over the day. A bar that runs off the left edge is a loss against holding too large for the scale, its size written on it. Pools whose day is not confirmed are left out. Tap a row to plan it.</footer>
    </section>
  );
}

function SizePay({ pools, n }: { pools: EarnPool[]; n: number }) {
  const liq = pools.reduce((a, p) => a + p.liquidity, 0) || 1;
  const fee = pools.reduce((a, p) => a + p.fees, 0) || 1;
  const rows = [...pools].sort((a, b) => b.fees - a.fees).slice(0, Math.max(10, n));
  const m = Math.max(1e-9, ...rows.flatMap((p) => [p.liquidity / liq, p.fees / fee]));
  return (
    <section aria-label="Size against pay" className="stx-panel flex flex-col">
      <Head
        title="Size against pay"
        line="Each pool's share of the money in pools, and its share of the fees paid."
        right={
          <p className="flex items-center gap-3 font-mono text-[11px] text-(--stx-muted)">
            <span className="flex items-center gap-1.5"><i className="h-2 w-2.5 rounded-sm bg-(--stx-muted)" />size</span>
            <span className="flex items-center gap-1.5"><i className="h-2 w-2.5 rounded-sm bg-(--stx-acc)" />pay</span>
          </p>
        }
      />
      <ul className="flex-1 px-5 py-2">
        {rows.map((p) => {
          const a = p.liquidity / liq, b = p.fees / fee, x = a > 0 ? b / a : 0;
          return (
            <li key={p.pair}>
              <button type="button" onClick={() => pickPool(p.pair)} className="grid w-full grid-cols-[8.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 rounded-md py-1.5 text-left hover:bg-white/[0.025]" title={`${(a * 100).toFixed(1)}% of the money, ${(b * 100).toFixed(1)}% of the fees`}>
                <Name p={p} />
                <span className="space-y-[3px]">
                  <span className="block h-[5px] rounded-full bg-(--stx-muted)/70" style={{ width: `${Math.max(1, (a / m) * 100)}%` }} />
                  <span className="block h-[5px] rounded-full bg-(--stx-acc)" style={{ width: `${Math.max(1, (b / m) * 100)}%` }} />
                </span>
                <span className={cx("text-right font-mono text-[12px]", x >= 1.5 ? "text-(--stx-acc)" : "text-(--stx-muted)")}>{`${x >= 10 ? x.toFixed(0) : x.toFixed(1)}×`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <footer className="stx-foot">Right column: pay against size. Above 1× a pool pays more than its share of the money.</footer>
    </section>
  );
}

type Day = { day: number; net: number; move: number; fees?: number; vol?: number; swaps?: number; fy?: number; il?: number; liq?: number };
const DATE = (day: number) => new Date(day * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;

/** Round ticks over [lo, hi]: about five, on 1-2-5 steps. */
function niceTicks(lo: number, hi: number, n = 5) {
  const raw = Math.max(1e-9, (hi - lo) / n);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return { ticks: out, step };
}
const cents = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : 2)}`;

/**
 * What $1,000 kept, day by day. The pool in focus is taken apart:
 * the fees it paid build up above the line, what the price moves took builds up below it, and the white line is what
 * was left. The other pools' kept lines run faint behind it. Under it each day on its own; beside it every pool summed.
 */
function SideBySide({ pools }: { pools: EarnPool[] }) {
  const stocks = useContext(Stocks);
  const all = pools
    .filter((p) => (p.days?.daily?.length ?? 0) >= 2)
    .sort((a, b) => (b.days!.daily!.length - a.days!.daily!.length) || b.liquidity - a.liquidity)
    .slice(0, 8);
  const [focus, setFocus] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  if (!all.length) return null;
  const label = (p: EarnPool) => `${p.symbol}/${p.base}${all.filter((q) => q.symbol === p.symbol && q.base === p.base).length > 1 && p.kind ? ` · ${p.kind}` : ""}`;
  const series = all.map((p, i) => {
    let v = 1000, cf = 0, ci = 0;
    const days = p.days!.daily! as Day[];
    const pts = days.map((d) => {
      const before = v;
      v = v * (1 + d.net);
      const fees = before * (d.fy ?? 0), il = before * (d.il ?? d.net - (d.fy ?? 0));
      cf += fees;
      ci += il;
      return { day: d.day, before, after: v, fees, il, cf, ci, gain: v - 1000 };
    });
    return { p, col: POOL_COL[i % POOL_COL.length]!, days, pts };
  });
  const f = series.find((s) => s.p.pair === focus) ?? series[0]!;
  const first = Math.min(...series.map((s) => s.pts[0]!.day)), last = Math.max(...series.map((s) => s.pts[s.pts.length - 1]!.day));
  const span = Math.max(1, last - first + 1);
  // y: dollars gained or lost on the $1,000, the focused pool's fees above zero and its losses below
  const vals = [0, ...f.pts.flatMap((x) => [x.cf, x.ci, x.gain]), ...series.flatMap((s) => s.pts.map((x) => x.gain))];
  const { ticks } = niceTicks(Math.min(...vals), Math.max(...vals));
  const lo = Math.min(ticks[0]!, ...vals), hi = Math.max(ticks[ticks.length - 1]!, ...vals);
  const X = (day: number, end = true) => (((day - first) + (end ? 1 : 0)) / span) * 100;
  const Y = (v: number) => ((hi - v) / (hi - lo || 1)) * 100;
  const dayTicks = Array.from({ length: Math.min(7, span) }, (_, i) => first + Math.round((i * (span - 1)) / Math.max(1, Math.min(7, span) - 1)));
  const x0 = X(f.pts[0]!.day, false);
  const line = (pts: { day: number }[], v: (x: (typeof f.pts)[number]) => number) => `M${x0},${Y(0)}` + (pts as typeof f.pts).map((x) => `L${X(x.day)},${Y(v(x))}`).join("");
  const area = (v: (x: (typeof f.pts)[number]) => number) => `${line(f.pts, v)}L${X(f.pts[f.pts.length - 1]!.day)},${Y(0)}Z`;
  const bmax = Math.max(0.01, ...f.pts.flatMap((b) => [b.fees, Math.abs(b.il)]));
  const h = hover !== null ? f.pts.find((b) => b.day === hover) ?? null : null;
  const hd = h ? f.days.find((d) => d.day === h.day) ?? null : null;
  const sum = (s: (typeof series)[number]) => {
    const end = s.pts[s.pts.length - 1]!;
    const best = s.pts.reduce((a, x) => (x.after - x.before > a.after - a.before ? x : a), s.pts[0]!);
    const worst = s.pts.reduce((a, x) => (x.after - x.before < a.after - a.before ? x : a), s.pts[0]!);
    return { fees: end.cf, il: end.ci, kept: end.after, best, worst, paid: s.pts.filter((x) => x.after > x.before).length, vol: s.days.reduce((a, d) => a + (d.vol ?? 0), 0) / s.days.length };
  };
  const F = sum(f);
  const yearly = ((F.kept - 1000) / 1000) * (365 / f.pts.length);
  const spark = (s: (typeof series)[number]) => {
    const g = s.pts.map((x) => x.gain), a = Math.min(0, ...g), b = Math.max(0, ...g);
    const y = (v: number) => 18 - ((v - a) / (b - a || 1)) * 16;
    return { d: g.map((v, i) => `${i ? "L" : "M"}${(i / Math.max(1, g.length - 1)) * 64},${y(v)}`).join(""), zero: y(0) };
  };
  return (
    <section aria-label="What $1,000 kept, day by day" className="stx-panel">
      <Head
        title="What $1,000 kept, day by day"
        line="Each pool taken apart: fees paid build up above the line, what price moves took builds up below, the white line is what was left."
        right={
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Pool in focus">
            {series.map((s) => (
              <button key={s.p.pair} type="button" role="tab" aria-selected={s === f} onClick={() => setFocus(s.p.pair)} className={cx("flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[12px]", s === f ? "border-white/30 bg-white/[0.04] text-(--stx-text)" : "border-(--stx-line) text-(--stx-muted) hover:text-(--stx-text)")}>
                <i className="h-2 w-2 rounded-full" style={{ background: s.col }} />
                {label(s.p)}
              </button>
            ))}
          </div>
        }
      />
      <div className="grid xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="min-w-0 px-5 pb-4 pt-4">
          {/* the focused pool in five numbers */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-b border-(--stx-line) pb-4 sm:grid-cols-[auto_repeat(4,minmax(0,1fr))]">
            <div className="col-span-2 flex items-center gap-3 sm:col-span-1 sm:pr-4">
              <TokenAvatar address={f.p.token} symbol={f.p.symbol} size={36} stock={stocks.has(f.p.token.toLowerCase())} />
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-(--stx-dim)">{`$1,000 in ${label(f.p)} · ${f.pts.length} days`}</p>
                <p className="font-mono text-[30px] leading-none tabular-nums text-(--stx-text)">{money(F.kept)}</p>
              </div>
            </div>
            <Num k="Fees paid" v={cents(F.fees)} c="var(--stx-up)" />
            <Num k="Price moves took" v={cents(F.il)} c="var(--stx-down)" />
            <Num k="Days that paid" v={`${F.paid} of ${f.pts.length}`} c="var(--stx-text)" />
            <Num k="Yearly pace" v={pct(yearly, 1)} c={yearly >= 0 ? "var(--stx-up)" : "var(--stx-down)"} />
          </div>

          <div className="mt-4 grid grid-cols-[4.75rem_minmax(0,1fr)] gap-2">
            <div className="relative h-72 font-mono text-[11.5px] text-(--stx-muted)">
              {ticks.map((t) => (
                <span key={t} className={cx("absolute right-0 -translate-y-1/2 tabular-nums", t === 0 && "text-(--stx-text)")} style={{ top: `${Y(t)}%` }}>
                  {t === 0 ? "$1,000" : cents(t)}
                </span>
              ))}
            </div>
            <div className="relative mr-14 h-72 border-l border-(--stx-line)" onMouseLeave={() => setHover(null)}>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label={`Fees, losses and what $1,000 kept in ${label(f.p)}, by day`}>
                {ticks.map((t) => (
                  <line key={t} x1={0} x2={100} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.06)"} strokeDasharray={t === 0 ? "5 4" : undefined} vectorEffect="non-scaling-stroke" />
                ))}
                {Array.from({ length: span + 1 }, (_, i) => (
                  <line key={i} x1={(i / span) * 100} x2={(i / span) * 100} y1={0} y2={100} stroke="rgba(255,255,255,0.025)" vectorEffect="non-scaling-stroke" />
                ))}
                <path d={area((x) => x.cf)} fill="var(--stx-up)" opacity={0.2} />
                <path d={line(f.pts, (x) => x.cf)} fill="none" stroke="var(--stx-up)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                <path d={area((x) => x.ci)} fill="var(--stx-down)" opacity={0.2} />
                <path d={line(f.pts, (x) => x.ci)} fill="none" stroke="var(--stx-down)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                {series.filter((s) => s !== f).map((s) => (
                  <path key={s.p.pair} d={`M${X(s.pts[0]!.day, false)},${Y(0)}` + s.pts.map((x) => `L${X(x.day)},${Y(x.gain)}`).join("")} fill="none" stroke={s.col} strokeWidth={1.25} strokeDasharray="3 3" opacity={0.55} vectorEffect="non-scaling-stroke" />
                ))}
                <path d={line(f.pts, (x) => x.gain)} fill="none" stroke="#fff" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                {h && <line x1={X(h.day)} x2={X(h.day)} y1={0} y2={100} stroke="rgba(255,255,255,0.4)" vectorEffect="non-scaling-stroke" />}
              </svg>
              {/* the end of each layer, named where it lands */}
              {(() => {
                const e = f.pts[f.pts.length - 1]!;
                return (
                  <>
                    <span className="absolute -translate-y-1/2 pl-2 font-mono text-[11.5px] text-(--stx-up)" style={{ left: "100%", top: `${Y(e.cf)}%` }}>fees</span>
                    <span className="absolute -translate-y-1/2 pl-2 font-mono text-[11.5px] text-(--stx-down)" style={{ left: "100%", top: `${Y(e.ci)}%` }}>moves</span>
                    <span className="absolute -translate-y-1/2 pl-2 font-mono text-[11.5px] text-(--stx-text)" style={{ left: "100%", top: `${Y(e.gain)}%` }}>kept</span>
                    {series.filter((s) => s !== f).map((s) => {
                      const z = s.pts[s.pts.length - 1]!;
                      return (
                        <span key={s.p.pair} className="pointer-events-none absolute -translate-x-[calc(100%+6px)] -translate-y-[calc(100%+3px)] whitespace-nowrap font-mono text-[11px]" style={{ left: `${X(z.day)}%`, top: `${Y(z.gain)}%`, color: s.col }}>{`${label(s.p)} ${signed(z.gain)}`}</span>
                      );
                    })}
                  </>
                );
              })()}
              {h && <span className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0b0c0f] bg-white" style={{ left: `${X(h.day)}%`, top: `${Y(h.gain)}%` }} />}
              <div className="absolute inset-0 flex">
                {Array.from({ length: span }, (_, i) => first + i).map((d) => (
                  <span key={d} className="h-full flex-1" onMouseEnter={() => setHover(d)} />
                ))}
              </div>
              {h && hd && (
                <div className={cx("pointer-events-none absolute top-2 z-10 w-60 rounded-lg border border-(--stx-line2) bg-[#0b0c0f]/95 p-3 font-mono text-[12px] shadow-xl", X(h.day) > 60 ? "-translate-x-[calc(100%+14px)]" : "translate-x-3.5")} style={{ left: `${X(h.day)}%` }}>
                  <p className="text-[12.5px] text-(--stx-text)">{`${label(f.p)} · ${DATE(h.day)}`}</p>
                  <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
                    <dt className="text-(--stx-muted)">Volume</dt><dd className="text-right text-(--stx-text)">{usd(hd.vol ?? 0)}</dd>
                    <dt className="text-(--stx-muted)">Swaps</dt><dd className="text-right text-(--stx-text)">{(hd.swaps ?? 0).toLocaleString("en-US")}</dd>
                    <dt className="text-(--stx-muted)">Price move</dt><dd className="text-right text-(--stx-text)">{pct(hd.move)}</dd>
                    <dt className="text-(--stx-muted)">Fees that day</dt><dd className="text-right text-(--stx-up)">{signed(h.fees)}</dd>
                    <dt className="text-(--stx-muted)">Move took</dt><dd className="text-right text-(--stx-down)">{signed(h.il)}</dd>
                    <dt className="border-t border-(--stx-line) pt-1 text-(--stx-text)">Kept that day</dt><dd className={cx("border-t border-(--stx-line) pt-1 text-right", h.after >= h.before ? "text-(--stx-up)" : "text-(--stx-down)")}>{signed(h.after - h.before)}</dd>
                    <dt className="text-(--stx-muted)">$1,000 is now</dt><dd className="text-right text-(--stx-text)">{money(h.after)}</dd>
                  </dl>
                </div>
              )}
            </div>
          </div>

          {/* each day on its own: fees up, the move down, on its own scale */}
          <div className="mt-3 grid grid-cols-[4.75rem_minmax(0,1fr)] gap-2">
            <div className="flex flex-col justify-between py-0.5 text-right font-mono text-[11px]">
              <span className="text-(--stx-up)">{cents(bmax)}</span>
              <span className="text-(--stx-muted)">each day</span>
              <span className="text-(--stx-down)">{cents(-bmax)}</span>
            </div>
            <div className="relative mr-14 h-24 border-l border-(--stx-line)">
              <span className="absolute inset-x-0 top-1/2 h-px bg-white/15" />
              {f.pts.map((b) => (
                <span key={b.day} className={cx("absolute inset-y-0", hover === b.day && "bg-white/[0.05]")} style={{ left: `${X(b.day, false)}%`, width: `${100 / span}%` }} onMouseEnter={() => setHover(b.day)}>
                  <span className="absolute bottom-1/2 left-[15%] right-[15%] rounded-t-[3px] bg-(--stx-up)" style={{ height: `${(b.fees / bmax) * 50}%` }} />
                  <span className="absolute left-[15%] right-[15%] top-1/2 rounded-b-[3px] bg-(--stx-down)" style={{ height: `${(Math.abs(Math.min(0, b.il)) / bmax) * 50}%` }} />
                </span>
              ))}
            </div>
          </div>
          <div className="relative ml-[5.25rem] mr-14 mt-1.5 h-4 font-mono text-[11px] text-(--stx-muted)">
            {dayTicks.map((d) => (
              <span key={d} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${X(d, false) + 50 / span}%` }}>
                {DATE(d)}
              </span>
            ))}
          </div>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11.5px] text-(--stx-muted)">
            <span className="flex items-center gap-1.5"><i className="h-2.5 w-3.5 rounded-sm bg-(--stx-up)/50" />fees paid, added up</span>
            <span className="flex items-center gap-1.5"><i className="h-2.5 w-3.5 rounded-sm bg-(--stx-down)/50" />taken by price moves, added up</span>
            <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-white" />kept</span>
            {series.length > 1 && <span className="flex items-center gap-1.5"><i className="h-0 w-4 border-t border-dashed border-white/50" />other pools, kept</span>}
          </p>
        </div>

        {/* every pool with a record, summed for $1,000 put in on its first day */}
        <div className="border-(--stx-line) max-xl:border-t xl:border-l">
          <p className="grid grid-cols-[minmax(0,1fr)_4.25rem_4.75rem] gap-2 border-b border-(--stx-line) px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-(--stx-dim)">
            <span>Pool · days</span>
            <span className="text-right">Trend</span>
            <span className="text-right">$1,000 now</span>
          </p>
          <ul>
            {series.map((s) => {
              const t = sum(s), sp = spark(s);
              return (
                <li key={s.p.pair}>
                  <button type="button" onClick={() => setFocus(s.p.pair)} className={cx("grid w-full grid-cols-[minmax(0,1fr)_4.25rem_4.75rem] items-center gap-2 border-b border-(--stx-line) px-4 py-2.5 text-left hover:bg-white/[0.025]", s === f && "bg-white/[0.04]")}>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 font-mono text-[12.5px] text-(--stx-text)">
                        <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.col }} />
                        <span className="truncate">{label(s.p)}</span>
                      </span>
                      <span className="mt-0.5 block pl-4 font-mono text-[11px] text-(--stx-muted)">
                        <span className="text-(--stx-up)">{cents(t.fees)}</span>
                        {" · "}
                        <span className="text-(--stx-down)">{cents(t.il)}</span>
                        {` · ${s.pts.length}d · ${usd(t.vol)}/d`}
                      </span>
                    </span>
                    <svg viewBox="0 0 64 20" className="h-5 w-full" aria-hidden>
                      <line x1={0} x2={64} y1={sp.zero} y2={sp.zero} stroke="rgba(255,255,255,0.2)" strokeDasharray="2 2" />
                      <path d={sp.d} fill="none" stroke={s.col} strokeWidth={1.5} />
                    </svg>
                    <span className={cx("text-right font-mono text-[13px] tabular-nums", t.kept >= 1000 ? "text-(--stx-up)" : "text-(--stx-down)")}>{money(t.kept)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="px-4 py-3 text-[12px] leading-relaxed text-(--stx-muted)">
            {`${series.length} of ${pools.length} pools have two or more full days on record. The rest are being read from the chain and join here as their days complete.`}
          </p>
        </div>
      </div>
      <footer className="stx-foot">$1,000 put in on each pool&apos;s first recorded day, full range. Fees: the pool&apos;s fees that day times your share. Moves: what the price change took from the position against simply holding. Days in UTC.</footer>
    </section>
  );
}

function Num({ k, v, c }: { k: string; v: string; c: string }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-(--stx-dim)">{k}</p>
      <p className="mt-1 font-mono text-[20px] leading-none tabular-nums" style={{ color: c }}>{v}</p>
    </div>
  );
}

export function FeeSplit() {
  const { pools } = useEarn();
  const [stocks, setStocks] = useState<Set<string>>(new Set());
  useEffect(() => {
    let off = false;
    void stockSet().then((x) => !off && setStocks(x)).catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);
  if (pools === null)
    return (
      <div className="stx-panel p-5">
        <i className="stx-skel block w-full" />
      </div>
    );
  const live = pools.filter((p) => p.liquidity > 0);
  return (
    <Stocks.Provider value={stocks}>
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <MoneyWent pools={live} />
        <SizePay pools={live} n={live.filter((p) => splitOf(p) != null).length} />
      </div>
      <SideBySide pools={live} />
      <p className="sr-only">{`Read for ${live.length} pools, ${usd(live.reduce((a, p) => a + p.liquidity, 0))} in all.`}</p>
    </div>
    </Stocks.Provider>
  );
}
