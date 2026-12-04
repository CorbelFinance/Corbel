"use client";

/**
 * What you keep: one deposit in a full-range pool, followed to the end. Fees earned at the pool's yearly rate, the
 * loss a price move takes from a 50/50 position (impermanent loss, constant-product formula), the network fees in and
 * out, and the result against the deposit and against simply holding the two tokens. A pool from the board fills the
 * rate and its last day's move. A calculator, not a forecast.
 */
import { useEffect, useId, useState } from "react";
import { cx } from "@corbel/ui";

const n = (s: string) => {
  const v = Number(s.replace(",", "."));
  return Number.isFinite(v) ? v : 0;
};
const usd = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 })}`;
const signed = (v: number) => (Math.abs(v) < 10 ? `${v >= 0 ? "+" : "−"}$${Math.abs(v).toFixed(2)}` : `${v >= 0 ? "+" : ""}${usd(v)}`);
const UP = "var(--stx-up, #6fe7a8)", DOWN = "var(--stx-down, #ff4560)", WARN = "#ff9a5c", BASE = "#8d9aa6";

export function KeepCalc() {
  const id = useId();
  const cid = id.replace(/[^a-zA-Z0-9]/g, "");
  const [dep, setDep] = useState("1000");
  const [apr, setApr] = useState("30");
  const [days, setDays] = useState("30");
  const [move, setMove] = useState(-20);
  const [gas, setGas] = useState("0.10");
  const [pool, setPool] = useState<string | null>(null);

  // a row on the board hands over its rate and its last day's price move
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ name: string; apr: number | null; move: number | null }>).detail;
      setPool(d.name);
      if (d.apr != null) setApr(String(Math.round(d.apr * 1000) / 10));
      if (d.move != null) setMove(Math.max(-90, Math.min(200, Math.round(d.move * 100))));
    };
    window.addEventListener("earn:calc", on);
    return () => window.removeEventListener("earn:calc", on);
  }, []);

  const D = n(dep), A = n(apr) / 100, T = n(days), G = n(gas) * 2;
  const fees = D * A * (T / 365);
  const r = Math.max(0.01, 1 + move / 100);
  // holding the two tokens instead: half in the token that moved, half in the stable side
  const hold = D * (0.5 + 0.5 * r);
  // the pool's value against holding: hold × (2√r / (1 + r)); the gap is the impermanent loss
  const ilUsd = hold * ((2 * Math.sqrt(r)) / (1 + r) - 1);
  const kept = hold + ilUsd + fees - G;
  // the fee rate at which the pool only matches holding over these days
  const even = D > 0 && T > 0 ? ((-ilUsd + G) / D) * (365 / T) : 0;
  const steps = [
    { k: "Deposit", v: D, tone: BASE },
    { k: "Price move", v: hold - D, tone: move >= 0 ? UP : DOWN },
    { k: "Impermanent loss", v: ilUsd, tone: WARN },
    { k: "Fees earned", v: fees, tone: UP },
    { k: "Network fees", v: -G, tone: DOWN },
  ];
  const max = Math.max(D, hold, kept, D + fees, 1) * 1.05;
  let run = 0;

  const field = (label: string, v: string, set: (s: string) => void, unit: string, key: string, hint?: string) => (
    <label htmlFor={`${id}-${key}`} className="block">
      <span className="flex justify-between text-[12px] text-(--stx-muted)">
        <span>{label}</span>
        {hint && <span className="font-mono text-[11px] text-(--stx-dim)">{hint}</span>}
      </span>
      <span className="mt-1.5 flex rounded-lg border border-(--stx-line2) bg-[#0e1013] focus-within:border-(--stx-acc)">
        <input
          id={`${id}-${key}`}
          inputMode="decimal"
          value={v}
          onChange={(e) => {
            set(e.target.value.replace(/[^\d.,]/g, ""));
            if (key === "a") setPool(null);
          }}
          className="min-w-0 flex-1 border-0 bg-transparent px-3 py-2 font-mono text-[14px] text-(--stx-text) outline-none"
        />
        <span className="flex items-center px-3 font-mono text-[11.5px] text-(--stx-dim)">{unit}</span>
      </span>
    </label>
  );

  return (
    <section id="keep-calc" className="stx-panel scroll-mt-20">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-(--stx-line) px-5 py-3.5">
        <div>
          <h2 className="text-[15px] font-semibold text-(--stx-text)">What you keep</h2>
          <p className="text-[12px] text-(--stx-muted)">One deposit in a full-range pool, every cost counted. Press Calculate on any pool above to fill it.</p>
        </div>
        <span className={cx("rounded-md border px-2 py-0.5 font-mono text-[11.5px]", pool ? "border-(--stx-acc)/40 text-(--stx-acc)" : "border-(--stx-line2) text-(--stx-dim)")}>
          {pool ? `${pool} · last day's rate and move` : "Your own numbers"}
        </span>
      </header>

      <div className="grid gap-0 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="space-y-4 border-(--stx-line) p-5 max-lg:border-b lg:border-r">
          <div className="grid grid-cols-2 gap-3">
            {field("Deposit", dep, setDep, "USD", "d")}
            {field("Days in the pool", days, setDays, "days", "t")}
            {field("Pool fees, yearly", apr, setApr, "%", "a")}
            {field("Network fee, each way", gas, setGas, "USD", "g")}
          </div>
          <div>
            <p className="flex justify-between text-[12px] text-(--stx-muted)">
              <span>Token price by the end</span>
              <span className="font-mono" style={{ color: move >= 0 ? UP : DOWN }}>{`${move > 0 ? "+" : ""}${move}%`}</span>
            </p>
            <input type="range" min={-90} max={200} step={1} value={move} onChange={(e) => setMove(Number(e.target.value))} aria-label="Token price change" className="mt-3 w-full accent-[#f4c152]" />
            <p className="mt-1 flex justify-between font-mono text-[10.5px] text-(--stx-dim)">
              <span>−90%</span>
              <span>0</span>
              <span>+200%</span>
            </p>
          </div>
          <p className="rounded-lg bg-white/[0.03] px-3 py-2.5 text-[12px] leading-relaxed text-(--stx-muted)">
            {even > 0 ? (
              <>
                With this move the pool needs <span className="font-mono text-(--stx-text)">{`${(even * 100).toFixed(1)}%`}</span> a year in fees to match holding.
              </>
            ) : (
              "With no price move the pool beats holding by its fees, less the network fees."
            )}
          </p>
        </div>

        <div className="min-w-0 p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="stx-label">You end with</p>
              <p className="mt-1.5 font-mono text-[30px] leading-none tabular-nums text-(--stx-text)">{usd(kept)}</p>
            </div>
            <div>
              <p className="stx-label">Against your deposit</p>
              <p className="mt-1.5 font-mono text-[22px] leading-none tabular-nums" style={{ color: kept - D >= 0 ? UP : DOWN }}>{signed(kept - D)}</p>
              <p className="mt-1 text-[11.5px] text-(--stx-dim)">{`${D > 0 ? (((kept - D) / D) * 100).toFixed(1) : "0"}% in ${T} days`}</p>
            </div>
            <div>
              <p className="stx-label">Against just holding</p>
              <p className="mt-1.5 font-mono text-[22px] leading-none tabular-nums" style={{ color: kept - hold >= 0 ? UP : DOWN }}>{signed(kept - hold)}</p>
              <p className="mt-1 text-[11.5px] text-(--stx-dim)">{`holding ends at ${usd(hold)}`}</p>
            </div>
          </div>

          <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            {/* every price move at once: the pool with its fees against just holding, the gap shaded */}
            <figure className="min-w-0">
              <figcaption className="flex justify-between font-mono text-[11px] uppercase tracking-[0.08em] text-(--stx-dim)">
                <span>End value at any price move</span>
                <span className="normal-case tracking-normal">{`${T} days`}</span>
              </figcaption>
              {(() => {
                const xs = Array.from({ length: 59 }, (_, i) => -90 + i * 5);
                const end = (m: number) => {
                  const rr = Math.max(0.01, 1 + m / 100), hh = D * (0.5 + 0.5 * rr);
                  return { pool: hh * ((2 * Math.sqrt(rr)) / (1 + rr)) + fees - G, hold: hh };
                };
                const pts = xs.map((m) => ({ m, ...end(m) }));
                const ys = pts.flatMap((q) => [q.pool, q.hold]);
                const lo = Math.min(...ys) * 0.96, hi = Math.max(...ys) * 1.02;
                const X = (m: number) => ((m + 90) / 290) * 100, Y = (v: number) => ((hi - v) / (hi - lo || 1)) * 100;
                const pl = pts.map((q, i) => `${i ? "L" : "M"}${X(q.m)},${Y(q.pool)}`).join("");
                const hl = pts.map((q, i) => `${i ? "L" : "M"}${X(q.m)},${Y(q.hold)}`).join("");
                const band = `${pl}${[...pts].reverse().map((q) => `L${X(q.m)},${Y(q.hold)}`).join("")}Z`;
                const cur = end(move);
                const wins = pts.filter((q) => q.pool >= q.hold).map((q) => q.m);
                return (
                  <div className="mt-2 grid grid-cols-[3.75rem_minmax(0,1fr)] gap-2">
                    <div className="relative h-52 font-mono text-[11px] text-(--stx-muted)">
                      {[hi, (hi + lo) / 2, lo].map((v) => (
                        <span key={v} className="absolute right-0 -translate-y-1/2 tabular-nums" style={{ top: `${Y(v)}%` }}>{usd(v)}</span>
                      ))}
                    </div>
                    <div>
                      <div className="relative h-52 border-b border-l border-(--stx-line)">
                        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label="End value of the pool and of holding, across price moves">
                          <clipPath id={`kc${cid}up`}><path d={`${hl}L100,0L0,0Z`} /></clipPath>
                          <clipPath id={`kc${cid}dn`}><path d={`${hl}L100,100L0,100Z`} /></clipPath>
                          <path d={band} fill={UP} opacity={0.22} clipPath={`url(#kc${cid}up)`} />
                          <path d={band} fill={DOWN} opacity={0.22} clipPath={`url(#kc${cid}dn)`} />
                          <line x1={0} x2={100} y1={Y(D)} y2={Y(D)} stroke="rgba(255,255,255,0.25)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
                          <line x1={X(0)} x2={X(0)} y1={0} y2={100} stroke="rgba(255,255,255,0.08)" vectorEffect="non-scaling-stroke" />
                          <path d={hl} fill="none" stroke="#f4c152" strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
                          <path d={pl} fill="none" stroke="#fff" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                          <line x1={X(move)} x2={X(move)} y1={0} y2={100} stroke="rgba(255,255,255,0.45)" vectorEffect="non-scaling-stroke" />
                        </svg>
                        <span className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0b0c0f] bg-white" style={{ left: `${X(move)}%`, top: `${Y(cur.pool)}%` }} />
                        <span className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0b0c0f] bg-[#f4c152]" style={{ left: `${X(move)}%`, top: `${Y(cur.hold)}%` }} />
                        <span className={cx("absolute top-1 font-mono text-[11.5px] text-(--stx-text)", X(move) > 60 ? "-translate-x-[calc(100%+8px)]" : "translate-x-2")} style={{ left: `${X(move)}%` }}>{`${move > 0 ? "+" : ""}${move}% → ${usd(cur.pool)}`}</span>
                      </div>
                      <div className="relative mt-1 h-4 font-mono text-[11px] text-(--stx-muted)">
                        {[-90, -50, 0, 50, 100, 150, 200].map((m) => (
                          <span key={m} className="absolute -translate-x-1/2" style={{ left: `${X(m)}%` }}>{`${m > 0 ? "+" : ""}${m}%`}</span>
                        ))}
                      </div>
                      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px] text-(--stx-muted)">
                        <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-white" />pool, with fees</span>
                        <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-[#f4c152]" />just holding</span>
                        <span className="text-(--stx-text)">{wins.length ? `pool wins from ${wins[0]}% to ${wins[wins.length - 1]! >= 200 ? "+200% and beyond" : `+${wins[wins.length - 1]}%`}` : "holding wins at every move here"}</span>
                      </p>
                    </div>
                  </div>
                );
              })()}
            </figure>

            {/* the same deposit step by step: each cost or gain a column from where the last one ended */}
            <figure className="min-w-0">
              <figcaption className="font-mono text-[11px] uppercase tracking-[0.08em] text-(--stx-dim)">Step by step, at your move</figcaption>
              {(() => {
                const cols = [...steps.map((x, i) => ({ ...x, i })), { k: "You end with", v: kept, tone: "#fff", i: steps.length }];
                let at = 0;
                const bars = cols.map((c) => {
                  const total = c.i === 0 || c.i === steps.length;
                  const from = total ? 0 : at, to = total ? c.v : at + c.v;
                  if (!total || c.i === 0) at = to;
                  return { ...c, a: Math.min(from, to), b: Math.max(from, to), total };
                });
                const top = Math.max(...bars.map((x) => x.b), hold) * 1.06;
                const base = Math.min(...bars.filter((x) => !x.total).map((x) => x.a), D) * 0.9;
                const Y = (v: number) => ((top - v) / (top - base || 1)) * 100;
                return (
                  <div className="mt-2">
                    <div className="relative grid h-52 grid-cols-6 gap-2 border-b border-(--stx-line)">
                      <span className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#f4c152]/70" style={{ top: `${Y(hold)}%` }} />
                      <span className="pointer-events-none absolute left-0 -translate-y-[calc(100%+2px)] bg-[#0b0c0f]/80 pr-1 font-mono text-[10.5px] text-[#f4c152]" style={{ top: `${Y(hold)}%` }}>{`holding ${usd(hold)}`}</span>
                      {bars.map((x) => (
                        <div key={x.k} className="relative">
                          <span className="absolute inset-x-1 rounded-[3px] transition-[top,height] duration-300" style={{ top: `${Y(x.b)}%`, height: `max(3px, ${Y(Math.max(x.a, base)) - Y(x.b)}%)`, background: x.tone, opacity: x.total ? 0.9 : 0.85 }} />
                          <span className="absolute inset-x-0 -translate-y-[calc(100%+3px)] text-center font-mono text-[11px] tabular-nums" style={{ top: `${Y(x.b)}%`, color: x.total ? "var(--stx-text)" : x.tone }}>{x.total ? usd(x.v) : signed(x.v)}</span>
                        </div>
                      ))}
                    </div>
                    <div className="mt-1.5 grid grid-cols-6 gap-2 text-center text-[11px] leading-tight text-(--stx-muted)">
                      {bars.map((x) => (
                        <span key={x.k}>{x.k}</span>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </figure>
          </div>
          <p className="mt-4 text-[12px] text-(--stx-dim)">A calculator, not a forecast: the rate and the move are what you set. Concentrated ranges earn more and lose more than this full-range case.</p>
        </div>
      </div>
    </section>
  );
}
