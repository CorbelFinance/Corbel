"use client";

/**
 * Pool map (roadmap, Earn): every listed pool as a tile sized by the fees it pays per day, coloured on one scale by
 * what a liquidity provider kept after the price move (fees minus the loss against holding): green ahead, red
 * behind, grey with no confirmed day. Each tile carries the pool's own figures; a tap opens the pool in the planner.
 */
import { earnData } from "./earnData";
import { stockSet } from "./stockSet";
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { squarify } from "./StockMarket";
import { TokenAvatar } from "./TokenAvatar";
import { pickPool, usd } from "./earn/fmt";

type Row = { token: string; symbol: string; base: string; kind?: string; pair: string; liquidity: number; fees: number; volume: number; hours: number; apr: number | null; net: number | null; doubt?: string | null };
const sgn = (v: number, d = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`;

/** One colour scale for the kept figure, capped at ±cap: the strength of the tint is the size of the result. */
function tint(net: number | null, cap: number) {
  if (net == null) return { bg: "#14171b", edge: "rgba(255,255,255,0.06)" };
  const k = Math.min(1, Math.abs(net) / cap);
  return net >= 0
    ? { bg: `color-mix(in oklab, #6fe7a8 ${Math.round(10 + 48 * k)}%, #0d0f12)`, edge: `rgba(111,231,168,${0.25 + 0.5 * k})` }
    : { bg: `color-mix(in oklab, #ff4560 ${Math.round(10 + 48 * k)}%, #0d0f12)`, edge: `rgba(255,69,96,${0.25 + 0.5 * k})` };
}

export function PoolMap() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [stocks, setStocks] = useState<Set<string>>(new Set());
  const [hov, setHov] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    earnData<{ rows?: Row[] }>()
      .then((j) => !off && setRows(j?.rows ?? []))
      .catch(() => !off && setRows([]));
    void stockSet().then((x) => !off && setStocks(x)).catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);
  const all = (rows ?? [])
    .map((r) => ({ ...r, day: r.hours > 0 ? (r.fees / r.hours) * 24 : 0 }))
    .filter((r) => r.day > 0)
    .sort((a, b) => b.day - a.day);
  const total = all.reduce((a, r) => a + r.day, 0);
  // only tiles big enough to carry their figures; the rest share one tile that names them
  let n = Math.min(16, all.length);
  const fit = (k: number) => squarify([...all.slice(0, k).map((r) => r.day), ...(all.length > k ? [all.slice(k).reduce((a, r) => a + r.day, 0)] : [])], { x: 0, y: 0, w: 100, h: 100 });
  let rects = n ? fit(n) : [];
  while (n > 4 && rects.slice(0, n).some((b) => b.w < 10 || b.h < 20)) rects = fit(--n);
  const list = all.slice(0, n);
  const rest = all.slice(n);
  const cap = Math.max(0.002, ...list.map((r) => Math.abs(r.net ?? 0)));
  const ahead = all.filter((r) => (r.net ?? 0) > 0).length, behind = all.filter((r) => r.net != null && r.net < 0).length;
  const name = (r: Row) => `${r.symbol}/${r.base}${all.filter((q) => q.symbol === r.symbol && q.base === r.base).length > 1 && r.kind ? ` ${r.kind}` : ""}`;
  return (
    <section className="stx-panel" aria-label="Pool map">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-(--stx-line) px-5 py-3.5">
        <div>
          <h2 className="text-[14.5px] font-semibold text-(--stx-text)">Pool map</h2>
          <p className="text-[12px] text-(--stx-muted)">Each tile is a pool, sized by the fees it pays a day. Colour: what a provider kept after the price move. Tap a tile to plan it.</p>
        </div>
        {all.length > 0 && (
          <div className="flex items-end gap-6 font-mono">
            <p className="text-right">
              <span className="block text-[11px] uppercase tracking-[0.08em] text-(--stx-dim)">fees a day, all</span>
              <span className="text-[18px] tabular-nums text-(--stx-text)">{usd(total)}</span>
            </p>
            <p className="text-right">
              <span className="block text-[11px] uppercase tracking-[0.08em] text-(--stx-dim)">ahead · behind</span>
              <span className="text-[18px] tabular-nums"><span className="text-(--stx-up)">{ahead}</span><span className="text-(--stx-dim)"> · </span><span className="text-(--stx-down)">{behind}</span></span>
            </p>
            {/* the colour scale, with the values at its ends */}
            <div className="w-44">
              <span className="block h-2.5 rounded-sm" style={{ background: `linear-gradient(90deg, ${tint(-cap, cap).bg}, #14171b 50%, ${tint(cap, cap).bg})` }} />
              <span className="mt-1 flex justify-between text-[11px] tabular-nums text-(--stx-muted)"><span>{sgn(-cap)}</span><span>kept, 24h</span><span>{sgn(cap)}</span></span>
            </div>
          </div>
        )}
      </header>
      <div className="p-4">
        {rows === null && <i className="stx-skel block h-[420px] w-full" />}
        {rows !== null && !list.length && <p className="font-mono text-[12.5px] text-(--stx-muted)">No pool paid fees in the window yet.</p>}
        {list.length > 0 && (
          <div className="relative h-[440px]" onMouseLeave={() => setHov(null)}>
            {list.map((r, i) => {
              const b = rects[i]!;
              const t = tint(r.net, cap);
              const big = b.w > 22 && b.h > 26;
              return (
                <button
                  key={r.pair}
                  type="button"
                  onClick={() => pickPool(r.pair)}
                  onMouseEnter={() => setHov(r.pair)}
                  className={cx("absolute flex flex-col justify-between overflow-hidden p-3 text-left transition-[filter] duration-150", hov && hov !== r.pair && "brightness-75")}
                  style={{ left: `calc(${b.x}% + 1px)`, top: `calc(${b.y}% + 1px)`, width: `calc(${b.w}% - 2px)`, height: `calc(${b.h}% - 2px)`, background: t.bg, boxShadow: `inset 0 0 0 1px ${t.edge}` }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <TokenAvatar address={r.token} symbol={r.symbol} size={big ? 26 : 18} stock={stocks.has(r.token.toLowerCase())} />
                    <span className={cx("truncate font-semibold text-white", big ? "text-[17px]" : "text-[13px]")}>{name(r)}</span>
                  </span>
                  <span className="min-w-0">
                    <span className={cx("block font-mono tabular-nums text-white", big ? "text-[24px] leading-tight" : "text-[14px]")}>{`${usd(r.day)}/day`}</span>
                    <span className={cx("block truncate font-mono tabular-nums text-white/75", big ? "text-[12.5px]" : "text-[11px]")}>
                      {r.net != null ? `kept ${sgn(r.net)}` : "day not confirmed"}
                      {big && ` · ${((r.day / total) * 100).toFixed(1)}% of all fees`}
                    </span>
                    {big && <span className="block truncate font-mono text-[12px] tabular-nums text-white/60">{`${usd(r.liquidity)} deep · ${usd(r.volume)} traded${r.apr != null ? ` · ${(r.apr * 100).toFixed(0)}% a year` : ""}`}</span>}
                  </span>
                </button>
              );
            })}
            {rest.length > 0 && rects[list.length] && (
              <span className="absolute flex flex-col overflow-hidden bg-[#101216] p-3" style={{ left: `calc(${rects[list.length]!.x}% + 1px)`, top: `calc(${rects[list.length]!.y}% + 1px)`, width: `calc(${rects[list.length]!.w}% - 2px)`, height: `calc(${rects[list.length]!.h}% - 2px)`, boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.06)" }}>
                <span className="font-mono text-[13px] text-(--stx-text)">{`${rest.length} more · ${usd(rest.reduce((a, r) => a + r.day, 0))}/day`}</span>
                <span className="mt-2 grid min-h-0 flex-1 grid-cols-2 content-start gap-x-5 overflow-hidden font-mono text-[11.5px] tabular-nums">
                  {rest.slice(0, Math.max(0, Math.floor(((rects[list.length]!.h / 100) * 440 - 62) / 30)) * 2).map((r) => (
                    <button key={r.pair} type="button" onClick={() => pickPool(r.pair)} className="flex items-center justify-between gap-2 border-b border-white/[0.05] py-[3px] text-left hover:bg-white/[0.04]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <i className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: tint(r.net, cap).bg, boxShadow: `inset 0 0 0 1px ${tint(r.net, cap).edge}` }} />
                        <span className="truncate text-(--stx-text)">{r.symbol}</span>
                      </span>
                      <span className="shrink-0 text-(--stx-muted)">{`${usd(r.day)} · `}<span className={r.net == null ? "" : r.net >= 0 ? "text-(--stx-up)" : "text-(--stx-down)"}>{r.net == null ? "—" : sgn(r.net)}</span></span>
                    </button>
                  ))}
                </span>
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
