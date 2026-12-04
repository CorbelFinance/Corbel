"use client";

/**
 * The selected pool, beside the board: its facts, a planner (amount, days, the pool's volume, the token's price by
 * the end, all set by hand) with the result against the deposit and against holding, the payoff across price moves,
 * and the pool's day-by-day record. Full range, constant product: a model of the past, not a forecast.
 */
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";
import { TokenAvatar } from "../TokenAvatar";
import type { EarnPool } from "./EarnHub";
import { pct, rate, usd } from "./fmt";

const il = (r: number) => (2 * Math.sqrt(r)) / (1 + r) - 1;
const money = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 })}`;
const signed = (v: number) => `${v >= 0 ? "+" : ""}${money(v)}`;
const num = (s: string) => {
  const v = Number(s.replace(",", "."));
  return Number.isFinite(v) ? v : 0;
};
const VOL = [
  { k: 0.5, label: "Half" },
  { k: 1, label: "Same" },
  { k: 2, label: "Double" },
] as const;
const MOVES = Array.from({ length: 81 }, (_, i) => 0.2 + i * 0.035);

/** The price ratio on each side where the loss against holding equals the fees earned. */
function band(f: number): [number, number] | null {
  if (!(f > 0)) return null;
  if (f >= 1) return [0, Infinity];
  const solve = (lo: number, hi: number, up: boolean) => {
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if ((-il(mid) < f) === up) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  return [solve(1e-6, 1, false), solve(1, 1e6, true)];
}

function Payoff({ f, at }: { f: number; at: number }) {
  const W = 340, H = 130, P = 6;
  const ys = MOVES.map((r) => il(r) + f);
  const lo = Math.min(-0.2, ...ys), hi = Math.max(0.05, ...ys);
  const X = (r: number) => P + ((r - MOVES[0]!) / (MOVES[MOVES.length - 1]! - MOVES[0]!)) * (W - 2 * P);
  const Y = (v: number) => P + ((hi - v) / (hi - lo)) * (H - 2 * P);
  const line = MOVES.map((r, i) => `${i ? "L" : "M"}${X(r).toFixed(1)},${Y(ys[i]!).toFixed(1)}`).join("");
  const area = `${line}L${X(MOVES[MOVES.length - 1]!)},${Y(0)}L${X(MOVES[0]!)},${Y(0)}Z`;
  const cur = il(at) + f;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" role="img" aria-label="Result against holding, by the token's price at the end">
      <defs>
        <clipPath id="pp-up"><rect x="0" y="0" width={W} height={Y(0)} /></clipPath>
        <clipPath id="pp-dn"><rect x="0" y={Y(0)} width={W} height={H} /></clipPath>
      </defs>
      <path d={area} fill="rgb(111 231 168 / 0.16)" clipPath="url(#pp-up)" />
      <path d={area} fill="rgb(255 69 96 / 0.13)" clipPath="url(#pp-dn)" />
      <line x1={P} x2={W - P} y1={Y(0)} y2={Y(0)} stroke="rgba(255,255,255,0.12)" />
      <line x1={X(1)} x2={X(1)} y1={P} y2={H - P} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
      <path d={line} fill="none" stroke="var(--stx-text)" strokeWidth={1.5} />
      {at >= MOVES[0]! && at <= MOVES[MOVES.length - 1]! && <circle cx={X(at)} cy={Y(cur)} r={4.5} fill={cur >= 0 ? "var(--stx-up)" : "var(--stx-down)"} stroke="#0b0c0f" strokeWidth={2} />}
      <text x={X(1) + 4} y={H - P - 2} className="fill-[var(--stx-dim)] font-mono text-[10px]">no move</text>
      <text x={W - P} y={Y(0) + 12} textAnchor="end" className="fill-[var(--stx-dim)] font-mono text-[10px]">holding</text>
      <text x={P} y={H - P - 2} className="fill-[var(--stx-dim)] font-mono text-[10px]">−80%</text>
      <text x={W - P} y={H - P - 2} textAnchor="end" className="fill-[var(--stx-dim)] font-mono text-[10px]">+200%</text>
    </svg>
  );
}

function Seg<T extends string | number>({ v, set, opts, label }: { v: T; set: (x: T) => void; opts: readonly { k: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="stx-toggle w-full">
      {opts.map((o) => (
        <button key={String(o.k)} type="button" role="radio" aria-checked={v === o.k} aria-selected={v === o.k} onClick={() => set(o.k)} className="flex-1">
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Fact({ k, children, tone }: { k: string; children: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-(--stx-dim)">{k}</dt>
      <dd className="mt-0.5 truncate font-mono text-[13.5px]" style={{ color: tone ?? "var(--stx-text)" }}>{children}</dd>
    </div>
  );
}

export function PoolPanel({ pool, stock }: { pool: EarnPool | null; stock: boolean }) {
  const [tab, setTab] = useState<"plan" | "record">("plan");
  // a card, tile or chart elsewhere asked for a deposit plan: open the plan tab and mark the panel for a moment
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      setTab("plan");
      setFlash(true);
      clearTimeout(t);
      t = setTimeout(() => setFlash(false), 1400);
    };
    window.addEventListener("earn:pick", on);
    return () => {
      clearTimeout(t);
      window.removeEventListener("earn:pick", on);
    };
  }, []);
  const [amt, setAmt] = useState("1000");
  const [days, setDays] = useState("30");
  const [k, setK] = useState<0.5 | 1 | 2>(1);
  const [move, setMove] = useState(0);

  const daily = useMemo(() => pool?.days?.daily ?? [], [pool]);
  // the calculator below the charts follows the selected pool: its yearly rate and its last day's move
  useEffect(() => {
    if (!pool) return;
    window.dispatchEvent(new CustomEvent("earn:calc", { detail: { name: `${pool.symbol}/${pool.base}`, apr: pool.days?.avgApr ?? pool.apr, move: pool.move ?? null } }));
  }, [pool]);
  if (!pool)
    return (
      <aside className="stx-panel p-5 text-[13px] text-(--stx-muted)">
        <i className="stx-skel block w-2/3" />
        <i className="stx-skel mt-3 block w-full" />
      </aside>
    );

  const A = Math.max(0, num(amt)), T = Math.max(0, num(days));
  const share = A / (pool.liquidity + A || 1);
  const feesDay = share * pool.fees * k;
  const fees = feesDay * T;
  const r = Math.max(0.01, 1 + move / 100);
  const hold = A * (0.5 + 0.5 * r);
  const ilUsd = hold * il(r);
  const end = hold + ilUsd + fees;
  const f = A > 0 ? fees / A : 0;
  const b = band(f);
  const s = pool.net != null && pool.liquidity > 0 ? { fy: pool.fees / pool.liquidity, il: pool.net - pool.fees / pool.liquidity } : null;
  const had = daily.length ? daily.reduce((a, d) => a * (1 + d.net), 1) - 1 : null;
  const dmax = Math.max(1e-9, ...daily.map((d) => Math.abs(d.net)));

  return (
    <aside id="earn-planner" className={`stx-panel overflow-hidden transition-[border-color,box-shadow] duration-500 ${flash ? "border-(--stx-acc) shadow-[0_0_0_1px_var(--stx-acc)]" : ""}`} aria-label={`${pool.symbol}/${pool.base} selected`}>
      <header className="flex items-center gap-3 border-b border-(--stx-line) px-5 py-4">
        <TokenAvatar address={pool.token} symbol={pool.symbol} size={36} stock={stock} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-(--stx-text)">
            {`${pool.symbol}/${pool.base}`}
            <span className="rounded-[5px] border border-(--stx-line2) px-1.5 font-mono text-[10.5px] uppercase text-(--stx-muted)">{pool.kind ?? "v2"}</span>
          </p>
          <p className="truncate text-[12px] text-(--stx-muted)">{(pool.name ?? pool.symbol).replace(/\s*•\s*Robinhood Token$/i, "")}</p>
        </div>
        <Link href={`/app/pool/${pool.pair}`} className="font-mono text-[11.5px] text-(--stx-muted) hover:text-(--stx-text)">pool page ↗</Link>
      </header>

      <dl className="grid grid-cols-3 gap-x-4 gap-y-3 border-b border-(--stx-line) px-5 py-4">
        <Fact k="Depth">{usd(pool.liquidity)}</Fact>
        <Fact k="Fees, 24h" tone="var(--stx-up)">{usd(pool.fees)}</Fact>
        <Fact k="Swaps, 24h">{(pool.swaps ?? 0).toLocaleString("en-US")}</Fact>
        <Fact k="Rate now">{pool.apr == null ? "—" : `${(pool.apr * 100).toFixed(pool.apr >= 1 ? 0 : 1)}%`}</Fact>
        <Fact k="Price, 24h" tone={(pool.move ?? 0) >= 0 ? "var(--stx-up)" : "var(--stx-down)"}>{pool.move == null ? "—" : pct(pool.move)}</Fact>
        <Fact k="Kept, 24h" tone={(pool.net ?? 0) >= 0 ? "var(--stx-up)" : "var(--stx-down)"}>{pool.net == null ? "—" : pct(pool.net)}</Fact>
      </dl>

      <div className="px-5 pt-4">
        <div className="stx-toggle w-full" role="tablist" aria-label="Pool view">
          {(
            [
              ["plan", "Plan a deposit"],
              ["record", `Record · ${daily.length} day${daily.length === 1 ? "" : "s"}`],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className="flex-1">
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "plan" ? (
        <div className="space-y-4 px-5 py-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[11.5px] text-(--stx-muted)">You put in</span>
              <span className="mt-1 flex rounded-lg border border-(--stx-line2) bg-[#0e1013] focus-within:border-(--stx-acc)">
                <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.,]/g, ""))} className="min-w-0 flex-1 border-0 bg-transparent px-3 py-2 font-mono text-[14px] text-(--stx-text) outline-none" aria-label="Amount in USD" />
                <span className="flex items-center pr-3 font-mono text-[11px] text-(--stx-dim)">USD</span>
              </span>
            </label>
            <label className="block">
              <span className="text-[11.5px] text-(--stx-muted)">For</span>
              <span className="mt-1 flex rounded-lg border border-(--stx-line2) bg-[#0e1013] focus-within:border-(--stx-acc)">
                <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/[^\d]/g, ""))} className="min-w-0 flex-1 border-0 bg-transparent px-3 py-2 font-mono text-[14px] text-(--stx-text) outline-none" aria-label="Days" />
                <span className="flex items-center pr-3 font-mono text-[11px] text-(--stx-dim)">days</span>
              </span>
            </label>
          </div>
          <div className="flex flex-wrap gap-1">
            {[100, 500, 1000, 5000].map((v) => (
              <button key={v} type="button" onClick={() => setAmt(String(v))} className={cx("rounded-md border px-1.5 py-0.5 font-mono text-[11px]", num(amt) === v ? "border-(--stx-acc) text-(--stx-acc)" : "border-(--stx-line2) text-(--stx-muted) hover:text-(--stx-text)")}>
                {`$${v >= 1000 ? `${v / 1000}K` : v}`}
              </button>
            ))}
            <span className="mx-0.5 w-px bg-(--stx-line)" />
            {[7, 30, 90].map((v) => (
              <button key={v} type="button" onClick={() => setDays(String(v))} className={cx("rounded-md border px-1.5 py-0.5 font-mono text-[11px]", num(days) === v ? "border-(--stx-acc) text-(--stx-acc)" : "border-(--stx-line2) text-(--stx-muted) hover:text-(--stx-text)")}>
                {`${v}d`}
              </button>
            ))}
          </div>
          <div>
            <p className="mb-1 text-[11.5px] text-(--stx-muted)">Pool volume against the last day</p>
            <Seg v={k} set={setK} opts={VOL} label="Pool volume" />
          </div>
          <div>
            <p className="flex justify-between text-[11.5px] text-(--stx-muted)">
              <span>{`${pool.symbol} price by the end`}</span>
              <span className="font-mono" style={{ color: move >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{`${move > 0 ? "+" : ""}${move}%`}</span>
            </p>
            <input type="range" min={-80} max={200} step={1} value={move} onChange={(e) => setMove(Number(e.target.value))} aria-label="Token price change" className="mt-2 w-full accent-[#f4c152]" />
          </div>

          <div className="rounded-xl border border-(--stx-line) bg-white/[0.02] p-4">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <p className="text-[11px] text-(--stx-dim)">You end with</p>
                <p className="mt-1 font-mono text-[20px] leading-none text-(--stx-text)">{money(end)}</p>
              </div>
              <div>
                <p className="text-[11px] text-(--stx-dim)">vs deposit</p>
                <p className="mt-1 font-mono text-[16px] leading-none" style={{ color: end - A >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{signed(end - A)}</p>
              </div>
              <div>
                <p className="text-[11px] text-(--stx-dim)">vs holding</p>
                <p className="mt-1 font-mono text-[16px] leading-none" style={{ color: end - hold >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{signed(end - hold)}</p>
              </div>
            </div>
            <ul className="mt-3 space-y-1 border-t border-(--stx-line) pt-3 font-mono text-[12px]">
              <li className="flex justify-between"><span className="text-(--stx-muted)">Fees earned</span><span className="text-(--stx-up)">{`${signed(fees)} · ${money(feesDay)}/day`}</span></li>
              <li className="flex justify-between"><span className="text-(--stx-muted)">Price move</span><span style={{ color: hold - A >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{signed(hold - A)}</span></li>
              <li className="flex justify-between"><span className="text-(--stx-muted)">Loss against holding</span><span className="text-[#ff9a5c]">{signed(ilUsd)}</span></li>
              <li className="flex justify-between"><span className="text-(--stx-muted)">Your share of the pool</span><span className="text-(--stx-text)">{`${(share * 100).toFixed(share < 0.001 ? 4 : 2)}%`}</span></li>
            </ul>
          </div>

          <div>
            <Payoff f={f} at={r} />
            <p className="text-[12px] leading-relaxed text-(--stx-muted)">
              {b
                ? b[1] === Infinity
                  ? "At this volume the fees cover any price move over these days."
                  : `The fees cover a price move between ${pct(b[0] - 1, 0)} and ${pct(b[1] - 1, 0)} over these days. Outside it, holding wins.`
                : "With no fees, any price move leaves you behind holding."}
            </p>
          </div>

          <div className="flex gap-2">
            <Link href={`/app/pool/${pool.pair}`} className="flex-1 rounded-lg bg-(--stx-acc) py-2 text-center text-[13px] font-semibold text-black hover:brightness-110">
              Deposit on the pool page
            </Link>
          </div>
          <p className="text-[11.5px] text-(--stx-dim)">Full range, the pool&apos;s last day of fees. Concentrated ranges earn more and lose more. Nothing is signed here.</p>
        </div>
      ) : (
        <div className="space-y-4 px-5 py-4">
          {s && (
            <div>
              <p className="text-[11.5px] text-(--stx-muted)">Last 24 hours</p>
              <div className="mt-1.5 flex items-center gap-3 font-mono text-[12.5px]">
                <span className="text-(--stx-up)">{`fees ${pct(s.fy, 3)}`}</span>
                <span className="text-(--stx-down)">{`move ${pct(s.il, 3)}`}</span>
                <span className="ml-auto" style={{ color: (pool.net ?? 0) >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{`kept ${pct(pool.net ?? 0, 3)}`}</span>
              </div>
            </div>
          )}
          {daily.length ? (
            <>
              <div>
                <p className="text-[11.5px] text-(--stx-muted)">Kept each day, fees minus the price move</p>
                <div className="mt-2 flex h-28 items-stretch gap-1">
                  {daily.slice(-30).map((d) => (
                    <div key={d.day} className="relative flex-1" title={`${new Date(d.day * 86_400_000).toISOString().slice(0, 10)} · ${pct(d.net, 3)}`}>
                      <span className="absolute inset-x-0 top-1/2 h-px bg-white/10" />
                      <span className="absolute inset-x-0 rounded-[2px]" style={{ background: d.net >= 0 ? "var(--stx-up)" : "var(--stx-down)", height: `${Math.max(2, (Math.abs(d.net) / dmax) * 48)}%`, ...(d.net >= 0 ? { bottom: "50%" } : { top: "50%" }) }} />
                    </div>
                  ))}
                </div>
                <p className="mt-1 flex justify-between font-mono text-[10.5px] text-(--stx-dim)">
                  <span>{new Date(daily[Math.max(0, daily.length - 30)]!.day * 86_400_000).toISOString().slice(5, 10)}</span>
                  <span>{new Date(daily[daily.length - 1]!.day * 86_400_000).toISOString().slice(5, 10)}</span>
                </p>
              </div>
              <dl className="grid grid-cols-4 gap-3 border-t border-(--stx-line) pt-3">
                {pool.days?.avgApr != null && <Fact k="Average rate">{rate(pool.days.avgApr)}</Fact>}
                <Fact k="Days paid">{`${daily.filter((d) => d.net > 0).length} of ${daily.length}`}</Fact>
                <Fact k="Best day" tone="var(--stx-up)">{pct(Math.max(...daily.map((d) => d.net)), 3)}</Fact>
                <Fact k="Worst day" tone={Math.min(...daily.map((d) => d.net)) >= 0 ? "var(--stx-up)" : "var(--stx-down)"}>{pct(Math.min(...daily.map((d) => d.net)), 3)}</Fact>
              </dl>
              {had != null && (
                <p className="rounded-lg bg-white/[0.03] px-3 py-2.5 text-[12.5px] text-(--stx-muted)">
                  {`$1,000 put in ${daily.length} days ago would be `}
                  <span className="font-mono" style={{ color: had >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{money(1000 * (1 + had))}</span>
                  {" against holding, fees in and price moves out."}
                </p>
              )}
            </>
          ) : (
            <div>
              <p className="text-[12.5px] text-(--stx-muted)">The day-by-day record starts with the first full day read. The 7-day figure and a grade arrive after five.</p>
              <div className="mt-3 flex gap-1">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} className={cx("h-1.5 flex-1 rounded-full", i < daily.length ? "bg-(--stx-acc)" : "bg-white/[0.06]")} />
                ))}
              </div>
              <p className="mt-1 font-mono text-[11px] text-(--stx-dim)">{`${daily.length} of 5 days`}</p>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
