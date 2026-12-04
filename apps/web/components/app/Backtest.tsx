"use client";

/**
 * Earn · backtest a position. Put an amount into this pool on a past day with a price range, and see what it would
 * have earned and lost by today, against simply holding the two coins. Built on the pool's own last 30 days (each
 * day's fee yield and price move, read from its events), so nothing is guessed about the market; what is modelled is
 * the position: a concentrated range earns only on the days the price sat inside it, and in a full-range (V2) pool a
 * tighter range earns more per dollar (capital efficiency 1 / (1 − (low/high)^¼)). In a v3 or v4 pool the day's
 * yield is the pool's own average, so a range tighter than other providers' would earn more than shown.
 */
import { Pick } from "./Pick";
import { useMemo, useState } from "react";
import { cx } from "@corbel/ui";

type Daily = { day: number; move: number; fy: number };

const usd = (v: number) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${v.toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 })}`);
const pct = (v: number, d = 1) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(d)}%`;
const date = (day: number) => new Date(day * 86_400_000).toISOString().slice(5, 10);

/** Value of liquidity L between prices lo and hi (start price = 1) at price p, in the start's dollars. */
function valueAt(p: number, lo: number, hi: number) {
  const a = Math.sqrt(lo), b = Math.sqrt(hi);
  if (p <= lo) return (1 / a - 1 / b) * p;
  if (p >= hi) return b - a;
  const s = Math.sqrt(p);
  return (1 / s - 1 / b) * p + (s - a);
}

export function Backtest({ daily, kind, symbol, base }: { daily: Daily[]; kind?: "v2" | "v3" | "v4"; symbol: string; base: string }) {
  const [amount, setAmount] = useState(1000);
  const [down, setDown] = useState(20);
  const [up, setUp] = useState(25);
  const [full, setFull] = useState(kind === "v2" || !kind);
  const [from, setFrom] = useState(0);
  const days = daily.slice(from);

  const r = useMemo(() => {
    if (days.length < 2) return null;
    const lo = full ? 1e-9 : 1 - down / 100;
    const hi = full ? 1e9 : 1 + up / 100;
    const L = amount / valueAt(1, lo, hi);
    // the coins the position held on day one, held untouched instead
    const a = Math.sqrt(lo), b = Math.sqrt(hi);
    const x0 = L * (1 - 1 / b), y0 = L * (1 - a);
    const eff = kind === "v2" || !kind ? (full ? 1 : 1 / (1 - Math.pow(lo / hi, 0.25))) : 1;
    let p = 1, fees = 0, inRange = 0;
    // the day the position opens: worth exactly the amount, and so is holding
    const series: { day: number; p: number; value: number; hold: number; inside: boolean }[] = [{ day: days[0]!.day - 1, p: 1, value: amount, hold: amount, inside: true }];
    for (const d of days) {
      p *= 1 + d.move;
      const inside = p >= lo && p <= hi;
      const pos = L * valueAt(p, lo, hi);
      // a day's fees: that day's yield on what the position was worth, only while the price was inside the range
      if (inside) {
        fees += pos * d.fy * eff;
        inRange++;
      }
      series.push({ day: d.day, p, value: pos + fees, hold: x0 * p + y0, inside });
    }
    const end = series[series.length - 1]!;
    return { series, fees, inRange, end, vsHold: end.value - end.hold, move: end.p - 1, eff };
  }, [days, amount, down, up, full, kind]);

  const W = 640, H = 150;
  const path = (k: "value" | "hold") => {
    if (!r) return "";
    const vals = r.series.flatMap((s) => [s.value, s.hold]);
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    return r.series.map((s, i) => `${i ? "L" : "M"}${((i / Math.max(1, r.series.length - 1)) * W).toFixed(1)},${(H - 8 - ((s[k] - lo) / span) * (H - 16)).toFixed(1)}`).join("");
  };

  const field = (label: string, v: number, set: (n: number) => void, unit: string, min = 0, max = 1_000_000) => (
    <label className="block">
      <span className="text-[12px] text-muted">{label}</span>
      <span className="mt-1 flex overflow-hidden rounded-lg border border-line bg-[#0e1013]">
        <input inputMode="decimal" value={v} onChange={(e) => set(Math.min(max, Math.max(min, Number(e.target.value) || 0)))} className="min-w-0 flex-1 bg-transparent px-3 py-2 text-[14px] tabular-nums text-text focus:outline-none" />
        <span className="flex items-center border-l border-line px-2.5 text-[12px] text-muted">{unit}</span>
      </span>
    </label>
  );

  return (
    <section aria-label="Backtest a position" className="overflow-hidden rounded-2xl border border-line bg-[#0f0f0f]">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-4">
        <h2 className="text-[15px] font-semibold text-text">Backtest a position</h2>
        <p className="text-[12px] text-muted">{`${symbol}/${base} · what a position opened on a past day would hold today`}</p>
      </header>
      <div className="grid gap-4 border-b border-line p-5 sm:grid-cols-5">
        {field("Amount", amount, setAmount, "USD", 1)}
        <div className="block">
          <span className="text-[12px] text-muted">Opened on</span>
          {/* the house picker, never a native select */}
          <div className="mt-1">
            <Pick
              label="Opened on"
              wide
              value={String(from)}
              onChange={(v) => setFrom(Number(v))}
              options={daily.slice(0, Math.max(1, daily.length - 1)).map((d, i) => ({ value: String(i), label: date(d.day), hint: `${daily.length - i} days ago` }))}
            />
          </div>
        </div>
        {field("Range below", down, setDown, "%", 1, 99)}
        {field("Range above", up, setUp, "%", 1, 900)}
        <label className="flex items-end gap-2 pb-2 text-[13px] text-text">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
          Full range
        </label>
      </div>
      {!r ? (
        <p className="px-5 py-8 text-center text-[13px] text-muted">The pool needs two recorded days for a backtest.</p>
      ) : (
        <>
          <div className="grid gap-px bg-line sm:grid-cols-4">
            {[
              ["Worth today", usd(r.end.value), pct(r.end.value / amount - 1)],
              ["Against holding", `${r.vsHold >= 0 ? "+" : ""}${usd(r.vsHold)}`, r.vsHold >= 0 ? "the position did better" : "holding did better"],
              ["Fees earned", usd(r.fees), `${r.inRange} of ${r.series.length - 1} days in range`],
              [`${symbol} price`, pct(r.move), full ? "full range" : `range ${pct(-down / 100, 0)} … ${pct(up / 100, 0)}`],
            ].map(([k, v, s], i) => (
              <div key={k} className="bg-[#0f0f0f] p-4">
                <p className="text-[12px] text-muted">{k}</p>
                <p className={cx("mt-1 font-mono text-[20px] tabular-nums", i === 1 ? (r.vsHold >= 0 ? "text-leaf" : "text-flesh") : "text-text")}>{v}</p>
                <p className="mt-0.5 text-[11.5px] text-muted">{s}</p>
              </div>
            ))}
          </div>
          <div className="border-t border-line px-5 py-4">
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-36 w-full" role="img" aria-label="Position value against holding, day by day">
              {r.series.map((s, i) =>
                s.inside ? null : <rect key={s.day} x={(i / Math.max(1, r.series.length - 1)) * W - W / r.series.length / 2} y={0} width={W / r.series.length} height={H} fill="rgba(255,69,96,.07)" />,
              )}
              <path d={path("hold")} fill="none" stroke="rgba(255,255,255,.35)" strokeDasharray="4 4" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
              <path d={path("value")} fill="none" stroke="#6fe7a8" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </svg>
            <p className="mt-2 flex flex-wrap gap-4 text-[11.5px] text-muted">
              <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-leaf" /> the position, fees included</span>
              <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 border-t border-dashed border-white/40" /> holding the same coins</span>
              <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 bg-flesh/20" /> out of range, earning nothing</span>
            </p>
          </div>
          <p className="border-t border-line px-5 py-3 text-[11.5px] leading-relaxed text-muted">
            {`Each day uses this pool's own fee yield and price move from its events. ${kind === "v3" || kind === "v4" ? "In this pool the yield is the average of all its providers, so a range tighter than theirs would earn more than shown." : `A ${full ? "full-range" : "concentrated"} position here earns ${r.eff.toFixed(1)}× the pool's yield per dollar while in range.`} Past days, not a forecast.`}
          </p>
        </>
      )}
    </section>
  );
}
