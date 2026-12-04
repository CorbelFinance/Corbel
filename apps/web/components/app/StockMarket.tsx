"use client";

/**
 * Stocks · Market. The stock-token market on Robinhood Chain across every venue, as one workspace page. The market's
 * own numbers sit in the workspace strip above; this page carries the instruments, in reading order:
 *  1. while New York is closed, what each token did since the close;
 *  2. the market map (area = 24h volume or liquidity, tint = 24h move) beside breadth, movers and concentration;
 *  3. who trades where (venues × tokens);
 *  4. how hard each token's liquidity works (turnover);
 *  5. venues and pools.
 * Hover anything for the numbers; click a token to open its chart.
 */
import Link from "next/link";
import { SinceClose } from "./SinceClose";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";
import { fmtPx } from "./Candles";
import { TokenAvatar } from "./TokenAvatar";
import { FlowMap, VenueMark } from "./FlowMap";
import { TurnoverMap } from "./TurnoverMap";
import { pageZoom } from "../../lib/zoom";
import { Panel, Toggle, pct, usd, useStockSnap, type MStock, type MVenue, type Snap } from "./stocks/Workspace";

const share = (v: number) => `${Math.round(v * 100)}%`;
const big = (n: number) => n.toLocaleString("en");
/** The tint scale saturates at this move. */
const SPAN = 5;

/** Tile colours: a dark ground lit from above, brighter the bigger the move; grey when the move is unknown. */
function tint(c: number | null) {
  if (c === null) return { top: "#1a1d22", bot: "#121418", fg: "#c9ced6", edge: "rgba(255,255,255,0.05)" };
  const t = Math.min(1, Math.abs(c) / SPAN);
  const [r, g, b] = c >= 0 ? [111, 231, 168] : [255, 87, 115];
  const a = 0.1 + 0.42 * t;
  return {
    top: `rgba(${r},${g},${b},${(a + 0.07).toFixed(3)})`,
    bot: `rgba(${r},${g},${b},${(a * 0.55).toFixed(3)})`,
    fg: c >= 0 ? "#e6fff3" : "#ffe9ed",
    edge: `rgba(${r},${g},${b},${(0.18 + 0.4 * t).toFixed(3)})`,
  };
}

/** Squarified treemap: rectangles close to square, areas proportional to the values. */
type R = { x: number; y: number; w: number; h: number };
export function squarify(vals: number[], box: R): R[] {
  const out: R[] = new Array(vals.length);
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  const scale = (box.w * box.h) / total;
  let rect = { ...box };
  let row: number[] = [];
  const rest = vals.map((_, i) => i);
  const area = (i: number) => vals[i]! * scale;
  const worst = (r: number[], side: number) => {
    const s = r.reduce((a, i) => a + area(i), 0);
    const mx = Math.max(...r.map(area)), mn = Math.min(...r.map(area));
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  const place = (r: number[]) => {
    const s = r.reduce((a, i) => a + area(i), 0);
    if (rect.w >= rect.h) {
      const cw = s / rect.h;
      let y = rect.y;
      for (const i of r) {
        const h = area(i) / cw;
        out[i] = { x: rect.x, y, w: cw, h };
        y += h;
      }
      rect = { x: rect.x + cw, y: rect.y, w: rect.w - cw, h: rect.h };
    } else {
      const ch = s / rect.w;
      let x = rect.x;
      for (const i of r) {
        const w = area(i) / ch;
        out[i] = { x, y: rect.y, w, h: ch };
        x += w;
      }
      rect = { x: rect.x, y: rect.y + ch, w: rect.w, h: rect.h - ch };
    }
  };
  while (rest.length) {
    const side = Math.min(rect.w, rect.h);
    const i = rest[0]!;
    if (!row.length || worst([...row, i], side) <= worst(row, side)) {
      row.push(i);
      rest.shift();
    } else {
      place(row);
      row = [];
    }
  }
  if (row.length) place(row);
  return out;
}

/** Bars grow from zero once, after the page has data. */
function useGrown(ready: boolean) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const id = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(id);
  }, [ready]);
  return on;
}

type Tip = { x: number; y: number; max: number; body: ReactNode } | null;

export function StockMarket() {
  const d = useStockSnap();
  const [mapBy, setMapBy] = useState<"volume" | "liquidity">("volume");
  const [tip, setTip] = useState<Tip>(null);
  const [allPools, setAllPools] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const grown = useGrown(!!d);

  const show = (e: React.MouseEvent, body: ReactNode) => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const z = pageZoom();
    // the card sits on the far side of the pointer, so it never covers the tiles next to it
    const x = (e.clientX - r.left) / z, y = (e.clientY - r.top) / z, w = r.width / z;
    setTip({ x: x > w / 2 ? Math.max(8, x - 300) : Math.min(x + 28, w - 280), y: Math.max(8, y - 56), max: w - 280, body });
  };
  const hide = () => setTip(null);

  const map = useMemo(() => {
    if (!d) return { tiles: [], tail: null };
    const all = d.stocks.filter((s) => (mapBy === "volume" ? s.volume : s.liquidity) > 0);
    const val = (s: (typeof all)[number]) => (mapBy === "volume" ? s.volume : s.liquidity);
    // the long tail is one tile, so every drawn tile stays readable: a tile too small for its ticker goes into the tail
    // too: small tiles drawn empty read as broken
    for (let n = Math.min(28, all.length); ; n--) {
      const list = all.slice(0, n);
      const rest = all.slice(n).reduce((a, s) => a + val(s), 0);
      const rects = squarify([...list.map(val), ...(rest > 0 ? [rest] : [])], { x: 0, y: 0, w: 100, h: 100 });
      if (n > 6 && list.some((_, i) => rects[i]!.w < 7 || rects[i]!.h < 7)) continue;
      return { tiles: list.map((s, i) => ({ s, r: rects[i]! })), tail: rest > 0 ? { n: all.length - list.length, v: rest, r: rects[list.length]! } : null };
    }
  }, [d, mapBy]);

  if (!d)
    return (
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="stx-panel h-[520px]">
          <p className="px-4 pt-4 text-[13px] text-(--stx-dim)">Reading every stock pool on every venue…</p>
        </div>
        <div className="stx-panel h-[520px]" />
      </div>
    );

  const t = d.totals;
  const maxVenue = Math.max(...d.venues.map((v) => Math.max(v.volume, v.liquidity)), 1);
  // movers leave out pools too small to mean anything
  const movers = d.stocks.filter((s) => s.change !== null && s.volume >= 1000 && s.liquidity >= 5000);
  const upMost = [...movers].sort((a, b) => b.change! - a.change!).slice(0, 7);
  const downMost = [...movers].sort((a, b) => a.change! - b.change!).slice(0, 7);
  const maxMove = Math.max(...[...upMost, ...downMost].map((s) => Math.abs(s.change!)), 0.01);
  const trBase = d.breadth.up + d.breadth.down + d.breadth.flat || 1;
  const volBase = d.breadth.upVol + d.breadth.downVol || 1;
  const pools = allPools ? d.pools : d.pools.slice(0, 12);

  const tipBody = (s: MStock) => (
    <>
      <p className="flex items-center gap-2 text-[13.5px] font-semibold text-text">
        <TokenAvatar address={s.token} symbol={s.symbol} stock size={20} />
        {s.symbol} <span className="truncate font-normal text-muted">{s.name}</span>
      </p>
      <p className="mt-2 font-mono text-[22px] text-text">
        {usd(s.volume)} {s.change !== null && <span className={cx("text-[13px]", s.change >= 0 ? "text-leaf" : "text-flesh")}>{pct(s.change, 2)}</span>}
      </p>
      <dl className="mt-3 space-y-1 text-[12.5px]">
        {(
          [
            ["Price", s.price !== null ? `$${fmtPx(s.price)}` : "—"],
            ["Liquidity", usd(s.liquidity)],
            ["Trades, 24h", big(s.trades)],
            ["Pools · venues", `${s.pools} · ${s.venues}`],
            ["Turnover", s.liquidity ? `${(s.volume / s.liquidity).toFixed(2)}×` : "—"],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-6">
            <dt className="text-muted">{k}</dt>
            <dd className="font-mono text-text">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t border-(--stx-line) pt-2 text-[11.5px] text-(--stx-dim)">Click to open the chart</p>
    </>
  );

  return (
    <div ref={wrap} className="relative grid min-w-0 gap-4 overflow-x-clip" onMouseLeave={hide}>
      {/* while New York is closed: what each token did since the close (hidden while the session runs) */}
      <SinceClose s={d.sinceClose} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        {/* market map */}
        <Panel
          title="Market map"
          note={`area = ${mapBy === "volume" ? "24h volume" : "liquidity"} · tint = 24h move`}
          right={<Toggle label="Size by" value={mapBy} onChange={setMapBy} options={[{ id: "volume", label: "Volume" }, { id: "liquidity", label: "Liquidity" }] as const} />}
          foot={
            <span className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-2 font-mono">
                {pct(-SPAN, 0)}
                <span className="h-1 w-32 rounded-full bg-gradient-to-r from-[rgba(255,69,96,0.75)] via-[#1a1d22] to-[rgba(111,231,168,0.75)]" />
                {pct(SPAN, 0)}
              </span>
              <span>Chain prices trade around the clock; the shares behind them trade only while New York is open.</span>
              <span className="ml-auto">{`${map.tiles.length} largest drawn${map.tail ? ` · ${map.tail.n} more in one tile` : ""}`}</span>
            </span>
          }
        >
          <div className="relative h-[480px] overflow-hidden rounded-[10px] bg-[#060709]">
            {map.tiles.map(({ s, r }, i) => {
              const c = tint(s.change);
              const small = r.w < 7 || r.h < 7;
              const roomy = r.w > 16 && r.h > 18;
              return (
                <Link
                  key={s.token}
                  href={`/app/trade/terminal?token=${s.token}`}
                  onMouseMove={(e) => show(e, tipBody(s))}
                  aria-label={`${s.symbol}: ${usd(mapBy === "volume" ? s.volume : s.liquidity)}${s.change !== null ? `, ${pct(s.change, 2)}` : ""}`}
                  className="tile absolute flex flex-col overflow-hidden rounded-[6px] p-2.5 transition-[opacity,transform,filter,box-shadow] duration-500 hover:z-10 hover:brightness-125"
                  style={{
                    left: `calc(${r.x}% + 1.5px)`,
                    top: `calc(${r.y}% + 1.5px)`,
                    width: `calc(${r.w}% - 3px)`,
                    height: `calc(${r.h}% - 3px)`,
                    background: `linear-gradient(180deg, ${c.top}, ${c.bot})`,
                    boxShadow: `inset 0 1px 0 rgba(255,255,255,0.07), inset 0 0 0 1px ${c.edge}`,
                    opacity: grown ? 1 : 0,
                    transform: grown ? "none" : "scale(0.96)",
                    transitionDelay: `${Math.min(i, 30) * 22}ms`,
                  }}
                >
                  {!small && (
                    <>
                      <span className="flex min-w-0 items-center gap-1.5 font-mono text-[13px] font-semibold leading-none" style={{ color: c.fg }}>
                        {roomy && <TokenAvatar address={s.token} symbol={s.symbol} stock size={18} />}
                        <span className="truncate">{s.symbol}</span>
                      </span>
                      {r.h > 11 && (
                        <span className="mt-1.5 font-mono text-[12px] leading-none" style={{ color: c.fg, opacity: 0.85 }}>
                          {s.change !== null ? pct(s.change, 2) : "—"}
                        </span>
                      )}
                      {roomy && (
                        <span className="mt-auto font-mono text-[12px] leading-none" style={{ color: c.fg, opacity: 0.6 }}>
                          {usd(mapBy === "volume" ? s.volume : s.liquidity)}
                        </span>
                      )}
                      {r.w > 34 && r.h > 34 && <span className="mt-1 truncate text-[11.5px]" style={{ color: c.fg, opacity: 0.45 }}>{s.name}</span>}
                    </>
                  )}
                </Link>
              );
            })}
            {map.tail && (
              <Link
                href="/app/stocks/desk"
                className="absolute flex flex-col justify-end rounded-[6px] bg-[#111317] p-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)] hover:brightness-125"
                style={{ left: `calc(${map.tail.r.x}% + 1.5px)`, top: `calc(${map.tail.r.y}% + 1.5px)`, width: `calc(${map.tail.r.w}% - 3px)`, height: `calc(${map.tail.r.h}% - 3px)` }}
              >
                <span className="font-mono text-[12px] text-text">{`+${map.tail.n}`}</span>
                {map.tail.r.h > 10 && <span className="font-mono text-[11.5px] text-muted">{usd(map.tail.v)}</span>}
              </Link>
            )}
          </div>
        </Panel>

        <div className="grid min-w-0 content-start gap-4">
          {/* breadth and movers */}
          <Panel title="Breadth" note="last 24 hours">
            <div className="space-y-2.5">
              {(
                [
                  ["Names", d.breadth.up / trBase, d.breadth.flat / trBase, `${d.breadth.up} up`, `${d.breadth.down} down`],
                  ["Volume", d.breadth.upVol / volBase, 0, share(d.breadth.upVol / volBase), share(d.breadth.downVol / volBase)],
                ] as const
              ).map(([k, u, f, lu, ld]) => (
                <div key={k}>
                  <div className="flex items-baseline justify-between font-mono text-[11.5px]">
                    <span className="text-leaf">{lu}</span>
                    <span className="text-[11px] uppercase tracking-[0.04em] text-(--stx-dim)">{k}</span>
                    <span className="text-flesh">{ld}</span>
                  </div>
                  <div className="stx-split mt-1 h-[6px]">
                    <span className="bg-leaf" style={{ width: grown ? `${u * 100}%` : "0%" }} />
                    {f > 0 && <span className="bg-[#2a2e35]" style={{ width: grown ? `${f * 100}%` : "0%" }} />}
                    <span className="flex-1 bg-flesh" />
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 grid gap-x-5 gap-y-4 sm:grid-cols-2">
              {(
                [
                  ["Up most", upMost],
                  ["Down most", downMost],
                ] as const
              ).map(([k, list]) => (
                <div key={k} className="min-w-0">
                  <p className="mb-1.5 text-[11px] uppercase tracking-[0.04em] text-(--stx-dim)">{k}</p>
                  <ul>
                    {list.map((s) => (
                      <li key={s.token}>
                        <Link href={`/app/trade/terminal?token=${s.token}`} onMouseMove={(e) => show(e, tipBody(s))} className="relative flex items-center gap-2 rounded-md px-1.5 py-[5px] text-[12.5px] hover:bg-white/[0.03]">
                          <span aria-hidden className={cx("absolute inset-y-[3px] left-0 rounded-[4px]", s.change! >= 0 ? "bg-leaf/[0.09]" : "bg-flesh/[0.09]")} style={{ width: grown ? `${(Math.abs(s.change!) / maxMove) * 100}%` : "0%", transition: "width .9s cubic-bezier(.3,.9,.3,1)" }} />
                          <TokenAvatar address={s.token} symbol={s.symbol} stock size={16} className="relative" />
                          <span className="relative w-12 truncate font-mono text-text">{s.symbol}</span>
                          <span className={cx("relative font-mono", s.change! >= 0 ? "text-leaf" : "text-flesh")}>{pct(s.change!)}</span>
                          <span className="relative ml-auto font-mono text-[11.5px] text-(--stx-dim)">{usd(s.volume)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Panel>

          {/* concentration */}
          <Panel title="Concentration" note="share of 24h volume">
            {(
              [
                ["Stocks", d.concentration.stocks, ["Top 1", "Top 5", "Top 10", "Top 25"]],
                ["Pools", d.concentration.pools, ["Top 1", "Top 5", "Top 12"]],
              ] as const
            ).map(([k, cuts, labels]) => {
              const steps = cuts.map((c, i) => c - (cuts[i - 1] ?? 0));
              return (
                <div key={k} className="mb-3.5 last:mb-0">
                  <p className="mb-1.5 text-[11px] uppercase tracking-[0.04em] text-(--stx-dim)">{k}</p>
                  <div className="relative flex h-[22px] gap-[2px] overflow-hidden rounded-[5px] bg-[#111317]">
                    {steps.map((s, i) => (
                      <span key={i} className="flex items-center overflow-hidden whitespace-nowrap pl-1.5 font-mono text-[11px] text-[#05130c] transition-[width] duration-1000" style={{ width: grown ? `${s * 100}%` : "0%", background: `rgba(111,231,168,${0.85 - i * 0.2})`, transitionDelay: `${i * 120}ms` }}>
                        {s > 0.09 && `${labels[i]} ${share(cuts[i]!)}`}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </Panel>
        </div>
      </div>

      <FlowMap stocks={d.stocks} venues={d.venues} links={d.links ?? []} grown={grown} />

      <TurnoverMap stocks={d.stocks.filter((s) => s.volume > 0 && s.liquidity > 0)} grown={grown} onHover={(e, s) => show(e, tipBody(s))} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        {/* venues */}
        <Panel
          title="Venues"
          note="by 24h volume"
          foot={
            <span className="flex gap-4">
              <span className="flex items-center gap-1.5">
                <span className="h-[3px] w-4 rounded-full bg-leaf" /> 24h volume
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-[3px] w-4 rounded-full bg-[var(--lav)]" /> Liquidity
              </span>
            </span>
          }
        >
          <ul className="space-y-1">
            {d.venues.slice(0, 12).map((v, i) => (
              <li key={v.id} onMouseMove={(e) => show(e, <VenueTip v={v} total={t} />)} className="grid grid-cols-[minmax(0,12.5rem)_1fr_5rem] items-center gap-3 rounded-md px-1.5 py-1.5 hover:bg-white/[0.025]">
                <span className="flex min-w-0 items-center gap-2">
                  <VenueMark id={v.id} color="#3a4049" size={20} />
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] text-text">{v.id}</span>
                    <span className="block font-mono text-[11px] text-(--stx-dim)">{`${v.pools} pools · ${v.stocks} stocks`}</span>
                  </span>
                </span>
                <span className="space-y-[3px]">
                  <span className="block h-[5px] rounded-full bg-leaf transition-[width] duration-1000" style={{ width: grown ? `${Math.max(0.5, (v.volume / maxVenue) * 100)}%` : "0%", transitionDelay: `${i * 50}ms` }} />
                  <span className="block h-[3px] rounded-full bg-[var(--lav)]/80 transition-[width] duration-1000" style={{ width: grown ? `${Math.max(0.5, (v.liquidity / maxVenue) * 100)}%` : "0%", transitionDelay: `${i * 50 + 80}ms` }} />
                </span>
                <span className="text-right font-mono text-[12px] tabular-nums text-text">
                  {usd(v.volume)}
                  <span className="block text-[11px] text-(--stx-dim)">{usd(v.liquidity)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>

        {/* pools */}
        <Panel
          title="Pools"
          note="price against the stock's deepest pool"
          flush
          foot={
            d.pools.length > 12 ? (
              <button type="button" onClick={() => setAllPools((v) => !v)} className="text-[12px] text-text hover:text-leaf">
                {allPools ? "Show the top 12" : `Show all ${d.pools.length} pools`}
              </button>
            ) : undefined
          }
        >
          <div className="overflow-x-auto">
            <table className="stx-table min-w-[640px]">
              <thead>
                <tr>
                  {["Pool", "24h volume", "Liquidity", "Turnover", "Vs headline", "Trades"].map((h) => (
                    <th key={h} scope="col" className={cx(h !== "Pool" && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pools.map((p) => {
                  const st = d.stocks.find((s) => s.symbol === p.symbol);
                  return (
                    <tr key={p.pair}>
                      <td>
                        <span className="flex items-center gap-2.5">
                          {/* the pair: the stock token's logo with its quote token tucked under it */}
                          <span className="relative h-[28px] w-[34px] shrink-0">
                            {st ? <TokenAvatar address={st.token} symbol={p.symbol} stock size={26} className="!rounded-full ring-1 ring-white/10" /> : <span className="block h-[26px] w-[26px] rounded-full bg-[#15181d]" />}
                            <span className="absolute right-0 bottom-0 grid h-[16px] w-[16px] place-items-center rounded-full bg-[#1b1e24] text-[9px] font-semibold text-text ring-2 ring-(--stx-panel)">{p.quote === "WETH" || p.quote === "ETH" ? "Ξ" : p.quote.startsWith("USD") ? "$" : p.quote.slice(0, 1)}</span>
                          </span>
                          <span className="min-w-0">
                            <span className="block font-mono text-[12.5px] text-text">{`${p.symbol}/${p.quote}`}</span>
                            <span className="block text-[11.5px] text-(--stx-dim)">{p.venue}</span>
                          </span>
                        </span>
                      </td>
                      <td className="num text-text">{usd(p.volume)}</td>
                      <td className="num text-muted">{usd(p.liquidity)}</td>
                      <td className={cx("num", p.turnover !== null && p.turnover >= 1 ? "text-[#e3b341]" : "text-muted")}>{p.turnover !== null ? `${p.turnover.toFixed(2)}×` : "—"}</td>
                      <td className="num">
                        {p.gap === null ? (
                          <span className="text-(--stx-dim)">—</span>
                        ) : (
                          <span className={cx("rounded-[5px] px-1.5 py-0.5", Math.abs(p.gap) < 0.002 ? "text-muted" : p.gap > 0 ? "bg-leaf/10 text-leaf" : "bg-flesh/10 text-flesh")}>{pct(p.gap * 100, 2)}</span>
                        )}
                      </td>
                      <td className="num text-muted">{big(p.trades)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <p className="px-1 text-[11.5px] text-(--stx-dim)">
        Pools on every venue on Robinhood Chain; stock tokens from Corbel&apos;s index and issuer-code check. Read {new Date(d.at).toISOString().slice(11, 16)} UTC, refreshed every five minutes.
      </p>

      {tip && (
        <div className="pointer-events-none absolute z-50 w-[17rem] rounded-xl border border-(--stx-line2) bg-[#0a0b0e]/95 p-3.5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.95)] backdrop-blur-md" style={{ left: Math.min(tip.x, tip.max), top: tip.y }}>
          {tip.body}
        </div>
      )}
    </div>
  );
}

function VenueTip({ v, total }: { v: MVenue; total: Snap["totals"] }) {
  return (
    <>
      <p className="flex items-center gap-2 text-[13.5px] font-semibold text-text">
        <VenueMark id={v.id} color="#3a4049" size={20} />
        {v.id}
      </p>
      <p className="mt-1 font-mono text-[22px] text-text">{usd(v.volume)}</p>
      <dl className="mt-3 space-y-1 text-[12.5px]">
        {(
          [
            ["Liquidity", usd(v.liquidity)],
            ["Trades, 24h", big(v.trades)],
            ["Pools · stocks", `${v.pools} · ${v.stocks}`],
            ["Share of volume", share(v.volume / (total.volume || 1))],
            ["Share of liquidity", share(v.liquidity / (total.liquidity || 1))],
          ] as const
        ).map(([k, x]) => (
          <div key={k} className="flex justify-between gap-6">
            <dt className="text-muted">{k}</dt>
            <dd className="font-mono text-text">{x}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
