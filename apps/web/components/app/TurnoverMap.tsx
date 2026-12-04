"use client";

/**
 * Stocks · Turnover. How hard each stock token's liquidity works, three ways:
 *  - Map: liquidity across, 24h volume up (both log), dot size = trades, colour = 24h move, with the 1× and 0.1×
 *    turnover lines and the band above 1× shaded; labels placed so they never overlap;
 *  - Hottest: tokens ranked by turnover (volume / liquidity);
 *  - Thin books: roughly how far above the current price a buy of the size you pick fills, if one constant-product pool held all of the
 *    token's liquidity. Real routes split and can do better; it ranks, it does not quote.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "@corbel/ui";
import { Bay, SubTabs } from "./Bay";
import { TokenAvatar } from "./TokenAvatar";

type S = { token: string; symbol: string; name: string; volume: number; liquidity: number; trades: number; change: number | null; price: number | null; pools: number; venues: number };

const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const pct = (v: number, d = 1) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;
const VIEWS = [
  { id: "map", label: "Map" },
  { id: "hot", label: "Hottest" },
  { id: "thin", label: "Thin books" },
] as const;
const MOVES = [
  { id: "all", label: "All" },
  { id: "up", label: "Rising" },
  { id: "down", label: "Falling" },
] as const;
const SIZES = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000];
const col = (c: number | null) => {
  if (c === null) return "#6b737d";
  const t = Math.min(1, Math.abs(c) / 5);
  return c >= 0 ? `color-mix(in srgb, #6fe7a8 ${40 + t * 60}%, #6b737d)` : `color-mix(in srgb, #ff4560 ${40 + t * 60}%, #6b737d)`;
};
/**
 * How much above the current price a buy of `x` dollars fills on average, in a constant-product pool holding `liq`
 * dollars in total (half each side): out = Ry·x / (Rx + x), so the average price is spot × (1 + x / Rx).
 */
const impact = (x: number, liq: number) => (liq > 0 ? x / (liq / 2) : 1);
/** Rankings leave out pools too small to mean anything: a $22 pool that traded $273 is noise, not a hot book. */
const MIN_LIQ = 5_000, MIN_VOL = 1_000;
const ranked = (s: S) => s.liquidity >= MIN_LIQ && s.volume >= MIN_VOL;

function Scatter({ stocks, grown, onHover, move }: { stocks: S[]; grown: boolean; onHover: (e: React.MouseEvent, s: S) => void; move: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  const [hov, setHov] = useState<S | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && (setSeen(true), io.disconnect()), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // the width is read in the observer's callback, after layout
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(320, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 540, L = 74, B = 36, T = 16, R = 150;
  const g = useMemo(() => {
    const lx = stocks.map((s) => Math.log10(s.liquidity)), ly = stocks.map((s) => Math.log10(s.volume));
    const x0 = Math.floor(Math.min(...lx)), x1 = Math.ceil(Math.max(...lx)), y0 = Math.floor(Math.min(...ly)), y1 = Math.ceil(Math.max(...ly));
    const X = (v: number) => L + ((Math.log10(v) - x0) / Math.max(1, x1 - x0)) * (w - L - R);
    const Y = (v: number) => T + (1 - (Math.log10(v) - y0) / Math.max(1, y1 - y0)) * (H - T - B);
    // the outliers (books thinnest for their trade) and the busiest names wear their logo; the rest are dots
    const hot = [...stocks].filter(ranked).sort((a, b) => b.volume / b.liquidity - a.volume / a.liquidity).slice(0, 6);
    const busy = [...stocks].sort((a, b) => b.volume - a.volume).slice(0, 16);
    const marked = new Set([...hot, ...busy].map((s) => s.token));
    const vmax = Math.max(1, ...stocks.map((s) => s.volume));
    const rad = (s: S) => (marked.has(s.token) ? 9 + 12 * Math.sqrt(s.volume / vmax) : 2.5 + 3.5 * Math.sqrt(s.volume / vmax));
    // labels: ticker and turnover, tried right, left, above, below of the mark, skipped when nothing fits
    const placed: { x: number; y: number; w: number; h: number }[] = stocks.map((s) => ({ x: X(s.liquidity) - rad(s), y: Y(s.volume) - rad(s), w: rad(s) * 2, h: rad(s) * 2 }));
    const hit = (a: { x: number; y: number; w: number; h: number }) => a.x < L || a.x + a.w > w - R + 120 || a.y < 0 || a.y + a.h > H - B || placed.some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
    const labels: { s: S; x: number; y: number; anchor: "start" | "end" | "middle" }[] = [];
    for (const s of [...hot, ...busy.filter((x) => !hot.includes(x))]) {
      const cx = X(s.liquidity), cy = Y(s.volume), r = rad(s), lw = Math.max(s.symbol.length * 7.6, 34) + 6, lh = 26;
      const tries = [
        { box: { x: cx + r + 4, y: cy - lh / 2, w: lw, h: lh }, x: cx + r + 7, y: cy - 2, anchor: "start" as const },
        { box: { x: cx - r - 4 - lw, y: cy - lh / 2, w: lw, h: lh }, x: cx - r - 7, y: cy - 2, anchor: "end" as const },
        { box: { x: cx - lw / 2, y: cy - r - 4 - lh, w: lw, h: lh }, x: cx, y: cy - r - 18, anchor: "middle" as const },
        { box: { x: cx - lw / 2, y: cy + r + 4, w: lw, h: lh }, x: cx, y: cy + r + 15, anchor: "middle" as const },
      ];
      const ok = tries.find((t) => !hit(t.box));
      if (ok) {
        placed.push(ok.box);
        labels.push({ s, x: ok.x, y: ok.y, anchor: ok.anchor });
      }
    }
    // turnover lines: volume = k × liquidity, clipped to the plot
    const line = (k: number) => {
      const a = Math.max(x0, y0 - Math.log10(k)), b = Math.min(x1, y1 - Math.log10(k));
      return b > a ? { x1: X(10 ** a), y1: Y(k * 10 ** a), x2: X(10 ** b), y2: Y(k * 10 ** b) } : null;
    };
    const count = (lo: number, hi: number) => stocks.filter((s) => s.volume / s.liquidity >= lo && s.volume / s.liquidity < hi).length;
    return { x0, x1, y0, y1, X, Y, rad, labels, marked, hot: new Set(hot.map((s) => s.token)), one: line(1), tenth: line(0.1), zones: { hot: count(1, Infinity), active: count(0.1, 1), quiet: count(0, 0.1) } };
  }, [stocks, w]);

  const shown = (s: S) => move === "all" || (move === "up" ? (s.change ?? 0) > 0.05 : (s.change ?? 0) < -0.05);
  const PR = w - R; // right edge of the plot
  const on = grown && seen;
  // the entrance sweeps left to right, like a scan: each mark appears where it lives, a little after the ones to its left
  const delay = (x: number) => Math.round(250 + ((x - L) / Math.max(1, PR - L)) * 900);
  const EASE = "cubic-bezier(.16,1,.3,1)";
  // a band between two turnover lines, as a polygon clipped to the plot rectangle
  const band = (kLo: number, kHi: number) => {
    const pts: [number, number][] = [];
    const N = 40;
    for (let i = 0; i <= N; i++) {
      const lx = g.x0 + ((g.x1 - g.x0) * i) / N;
      pts.push([g.X(10 ** lx), Math.max(T, Math.min(H - B, g.Y(kHi * 10 ** lx)))]);
    }
    for (let i = N; i >= 0; i--) {
      const lx = g.x0 + ((g.x1 - g.x0) * i) / N;
      pts.push([g.X(10 ** lx), Math.max(T, Math.min(H - B, g.Y(kLo * 10 ** lx)))]);
    }
    return pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  };
  const zoneY = (k: number) => Math.max(T + 14, Math.min(H - B - 8, g.Y(k * 10 ** g.x1)));
  return (
    <div ref={box} className="relative">
      <svg width={w} height={H} className="block" role="group" aria-label="Stock tokens by liquidity and 24h volume" onMouseLeave={() => setHov(null)}>
        <defs>
          <linearGradient id="to-hot" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#e3b341" stopOpacity="0.02" />
            <stop offset="1" stopColor="#e3b341" stopOpacity="0.13" />
          </linearGradient>
          <linearGradient id="to-act" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#5cc8e0" stopOpacity="0.01" />
            <stop offset="1" stopColor="#5cc8e0" stopOpacity="0.06" />
          </linearGradient>
          <clipPath id="to-plot">
            <rect x={L} y={T} width={PR - L} height={H - T - B} rx={8} />
          </clipPath>
          <clipPath id="to-round">
            <circle r={1} />
          </clipPath>
        </defs>
        {/* three zones by turnover, each named on the right with how many tokens sit in it */}
        <g clipPath="url(#to-plot)">
          <rect x={L} y={T} width={PR - L} height={H - T - B} fill="#090a0d" />
          <g style={{ transform: on ? "scaleX(1)" : "scaleX(0)", transformOrigin: `${L}px 0`, transition: `transform 1.1s ${EASE}` }}>
            <polygon points={band(1, 1e12)} fill="url(#to-hot)" />
            <polygon points={band(0.1, 1)} fill="url(#to-act)" />
          </g>
        </g>
        {Array.from({ length: g.x1 - g.x0 + 1 }, (_, i) => {
          const x = g.X(10 ** (g.x0 + i));
          return (
            <g key={`x${i}`}>
              <line x1={x} x2={x} y1={T} y2={H - B} stroke="rgba(255,255,255,0.045)" />
              <text x={x} y={H - B + 18} textAnchor="middle" className="fill-(--stx-dim) text-[11px]">
                {usd(10 ** (g.x0 + i))}
              </text>
            </g>
          );
        })}
        {Array.from({ length: g.y1 - g.y0 + 1 }, (_, i) => {
          const y = g.Y(10 ** (g.y0 + i));
          return (
            <g key={`y${i}`}>
              <line x1={L} x2={PR} y1={y} y2={y} stroke="rgba(255,255,255,0.045)" />
              <text x={L - 10} y={y + 4} textAnchor="end" className="fill-(--stx-dim) text-[11px]">
                {usd(10 ** (g.y0 + i))}
              </text>
            </g>
          );
        })}
        {g.tenth && <line {...g.tenth} stroke="#5cc8e0" strokeOpacity=".35" strokeDasharray="3 5" style={{ opacity: on ? 1 : 0, transition: "opacity .8s .6s" }} />}
        {g.one && <line {...g.one} stroke="#e3b341" strokeOpacity=".9" strokeWidth={1.4} strokeDasharray="6 5" style={{ opacity: on ? 1 : 0, transition: "opacity .8s .4s" }} />}
        {/* zone names in the right margin, level with where each zone meets it */}
        {(
          [
            ["Hot", "trades more than its pool a day", g.zones.hot, "#e3b341", Math.max(T + 18, zoneY(1) - 70)],
            ["Active", "0.1× to 1× its pool a day", g.zones.active, "#5cc8e0", (zoneY(1) + zoneY(0.1)) / 2],
            ["Quiet", "under 0.1× a day", g.zones.quiet, "#6b737d", Math.min(H - B - 26, zoneY(0.1) + 60)],
          ] as const
        ).map(([k, sub, n, c, y]) => (
          <g key={k}>
            <rect x={PR + 14} y={y - 15} width={3} height={36} rx={1.5} fill={c} />
            <text x={PR + 24} y={y - 1} className="text-[13px] font-semibold" fill={c}>
              {`${k} · ${n}`}
            </text>
            <text x={PR + 24} y={y + 14} className="fill-(--stx-dim) text-[10.5px]">
              {sub}
            </text>
          </g>
        ))}
        <text x={PR} y={H - 4} textAnchor="end" className="fill-(--stx-dim) text-[11px]">
          Liquidity →
        </text>
        <text x={14} y={T + 4} className="fill-(--stx-dim) text-[11px]" transform={`rotate(-90 14 ${T + 4})`} textAnchor="end">
          24h volume →
        </text>
        {hov && (
          <g className="pointer-events-none">
            <line x1={L} x2={g.X(hov.liquidity)} y1={g.Y(hov.volume)} y2={g.Y(hov.volume)} stroke="#e3b341" strokeOpacity=".5" strokeDasharray="2 3" />
            <line x1={g.X(hov.liquidity)} x2={g.X(hov.liquidity)} y1={g.Y(hov.volume)} y2={H - B} stroke="#e3b341" strokeOpacity=".5" strokeDasharray="2 3" />
            <text x={L + 4} y={g.Y(hov.volume) - 5} className="fill-[#e3b341] text-[10.5px]">
              {usd(hov.volume)}
            </text>
            <text x={g.X(hov.liquidity) + 5} y={H - B - 6} className="fill-[#e3b341] text-[10.5px]">
              {usd(hov.liquidity)}
            </text>
          </g>
        )}
        {/* small marks first, logos on top */}
        {[...stocks].sort((a, b) => Number(g.marked.has(a.token)) - Number(g.marked.has(b.token)) || a.volume - b.volume).map((s, i) => {
          const x = g.X(s.liquidity), y = g.Y(s.volume), vis = shown(s), r = g.rad(s), c = col(s.change);
          const big = g.marked.has(s.token);
          return (
            <a key={s.token} href={`/app/trade/terminal?token=${s.token}`} aria-label={`${s.symbol}: ${usd(s.volume)} volume, ${usd(s.liquidity)} liquidity`}>
              <g
                style={{ transform: `translate(${x}px, ${y}px) scale(${on ? 1 : 0.35})`, opacity: on ? (vis ? 1 : 0.1) : 0, transition: `transform .7s ${EASE} ${delay(x)}ms, opacity .5s ease ${on ? delay(x) : 0}ms` }}
                onMouseMove={(e) => {
                  setHov(s);
                  onHover(e, s);
                }}
              >
                {hov?.token === s.token && <circle r={r + 7} fill="none" stroke="#e3b341" className="to-ping" />}
                <circle r={r * (big ? 1.9 : 2.6)} fill={c} opacity={big ? 0.13 : 0.08} />
                {big ? (
                  <>
                    <circle r={r + 2} fill="#07080a" stroke={c} strokeWidth={g.hot.has(s.token) ? 2.2 : 1.6} />
                    <foreignObject x={-r} y={-r} width={r * 2} height={r * 2}>
                      <div style={{ width: r * 2, height: r * 2, borderRadius: "999px", overflow: "hidden", background: "#111" }}>
                        <TokenAvatar address={s.token} symbol={s.symbol} stock size={Math.round(r * 2)} className="!rounded-full" />
                      </div>
                    </foreignObject>
                    {g.hot.has(s.token) && <circle r={r + 5.5} fill="none" stroke="#e3b341" strokeOpacity=".55" strokeDasharray="2 3" />}
                  </>
                ) : (
                  <circle r={r} fill={c} fillOpacity={0.85} stroke="#07080a" strokeWidth={1} />
                )}
              </g>
            </a>
          );
        })}
        {g.labels.map((l) => (
          <g key={l.s.token} className="pointer-events-none" style={{ opacity: on && shown(l.s) ? 1 : 0, transform: on ? "none" : "translateY(4px)", transition: `opacity .5s ease ${delay(g.X(l.s.liquidity)) + 350}ms, transform .5s ${EASE} ${delay(g.X(l.s.liquidity)) + 350}ms` }}>
            <text x={l.x} y={l.y} textAnchor={l.anchor} className="fill-text text-[12px] font-semibold">
              {l.s.symbol}
            </text>
            <text x={l.x} y={l.y + 13} textAnchor={l.anchor} className="text-[10.5px]" fill={l.s.volume >= l.s.liquidity ? "#e3b341" : "#8a929d"}>
              {`${(l.s.volume / l.s.liquidity).toFixed(l.s.volume / l.s.liquidity >= 10 ? 0 : 1)}× a day`}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function TurnoverMap({ stocks, grown, onHover }: { stocks: S[]; grown: boolean; onHover: (e: React.MouseEvent, s: S) => void }) {
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("map");
  const [move, setMove] = useState<(typeof MOVES)[number]["id"]>("all");
  const [size, setSize] = useState(2);
  const hot = useMemo(() => [...stocks].filter(ranked).sort((a, b) => b.volume / b.liquidity - a.volume / a.liquidity).slice(0, 12), [stocks]);
  const x = SIZES[size]!;
  const thin = useMemo(() => [...stocks].filter(ranked).sort((a, b) => impact(x, a.liquidity) - impact(x, b.liquidity)).reverse().slice(0, 12), [stocks, x]);
  const hmax = Math.max(...hot.map((s) => s.volume / s.liquidity), 1);
  const above = stocks.filter((s) => s.volume > s.liquidity).length;

  return (
    <Bay
      tone="amber"
      kicker="Turnover"
      title="How hard the liquidity works"
      right={<SubTabs label="View" value={view} onChange={setView} tabs={VIEWS} />}
      foot={<span>{`Turnover = 24h volume ÷ liquidity. ${above} of ${stocks.length} stock tokens traded more than their whole liquidity in the last day. Rankings leave out pools under $5K or with under $1K traded.`}</span>}
    >
      <div key={view} className="pane-in px-5 pb-5">
        {view === "map" && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3 text-[12px] text-muted">
              <SubTabs label="Move" value={move} onChange={setMove} tabs={MOVES} />
              <span className="flex items-center gap-1.5">
                <i className="h-2.5 w-2.5 rounded-full bg-[#6fe7a8]" />
                up
              </span>
              <span className="flex items-center gap-1.5">
                <i className="h-2.5 w-2.5 rounded-full bg-[#ff4560]" />
                down
              </span>
              <span>size = 24h volume · logos: the busiest names and the thinnest books · ring = today's move · dashed ring = thinnest books</span>
            </div>
            <div className="min-w-0 overflow-hidden rounded-xl bg-(--bay-bg2) p-2">
              <Scatter stocks={stocks} grown={grown} onHover={onHover} move={move} />
            </div>
          </>
        )}

        {view === "hot" && (
          <ul className="space-y-2">
            {hot.map((s, i) => {
              const t = s.volume / s.liquidity;
              return (
                <li key={s.token}>
                  <a href={`/app/trade/terminal?token=${s.token}`} onMouseMove={(e) => onHover(e, s)} className="grid grid-cols-[1.5rem_6rem_minmax(0,1fr)_4.5rem] items-center gap-3 rounded-xl px-2 py-1.5 text-[12.5px] transition-colors hover:bg-(--bay-bg2) sm:grid-cols-[1.5rem_7rem_minmax(0,1fr)_5rem_6rem_5rem]">
                    <span className="font-mono text-muted">{i + 1}</span>
                    <span className="flex items-center gap-2 font-mono text-text">
                      <TokenAvatar address={s.token} symbol={s.symbol} stock size={18} />
                      {s.symbol}
                    </span>
                    <span className="relative h-5 overflow-hidden rounded-md bg-(--bay-bg2)">
                      <span className={cx("bar-grow absolute inset-y-0 left-0 rounded-md", t >= 1 ? "bg-[#e3b341]" : "bg-[#e3b341]/45")} style={{ width: `${Math.max(3, (Math.log10(1 + t) / Math.log10(1 + hmax)) * 100)}%`, animationDelay: `${i * 0.04}s` }} />
                      <span className="absolute inset-y-0 left-2 flex items-center font-mono text-[12px] font-semibold text-[#1a1306]">{`${t.toFixed(2)}×`}</span>
                    </span>
                    <span className="text-right tabular-nums text-text">{usd(s.volume)}</span>
                    <span className="hidden text-right tabular-nums text-muted sm:block">{usd(s.liquidity)}</span>
                    <span className={cx("hidden text-right tabular-nums sm:block", (s.change ?? 0) >= 0 ? "text-leaf" : "text-flesh")}>{s.change !== null ? pct(s.change) : "—"}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}

        {view === "thin" && (
          <>
            <label className="mb-4 block rounded-2xl bg-(--bay-bg2) p-4">
              <span className="flex items-baseline justify-between text-[12.5px] text-muted">
                A buy of
                <span className="font-mono text-[22px] text-text">{usd(x)}</span>
              </span>
              <input type="range" min={0} max={SIZES.length - 1} step={1} value={size} onChange={(e) => setSize(Number(e.target.value))} className="mt-2 w-full accent-[#e3b341]" aria-label="Size of the buy" />
              <span className="mt-1 flex justify-between font-mono text-[12px] text-muted">
                {SIZES.map((s) => (
                  <span key={s}>{usd(s)}</span>
                ))}
              </span>
            </label>
            <ul className="space-y-2">
              {thin.map((s, i) => {
                const m = impact(x, s.liquidity);
                return (
                  <li key={s.token}>
                    <a href={`/app/trade/terminal?token=${s.token}`} onMouseMove={(e) => onHover(e, s)} className="grid grid-cols-[6rem_minmax(0,1fr)_4.5rem] items-center gap-3 rounded-xl px-2 py-1.5 text-[12.5px] transition-colors hover:bg-(--bay-bg2) sm:grid-cols-[7rem_minmax(0,1fr)_5rem_6rem]">
                      <span className="flex items-center gap-2 font-mono text-text">
                        <TokenAvatar address={s.token} symbol={s.symbol} stock size={18} />
                        {s.symbol}
                      </span>
                      <span className="h-3 overflow-hidden rounded-full bg-(--bay-bg2)">
                        <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(100, m * 100)}%`, background: m > 0.1 ? "#ff5a72" : m > 0.02 ? "#e3b341" : "#6fe7a8", transitionDelay: `${i * 25}ms` }} />
                      </span>
                      <span className={cx("text-right tabular-nums", m > 0.1 ? "text-flesh" : m > 0.02 ? "text-[#e3b341]" : "text-leaf")}>{m >= 10 ? ">999%" : `+${(m * 100).toFixed(m < 0.01 ? 2 : 1)}%`}</span>
                      <span className="hidden text-right tabular-nums text-muted sm:block">{`${usd(s.liquidity)} deep`}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-[12px] text-muted">Rough extra you pay over the current price, on average, if one pool held all of the token&apos;s liquidity. Routes split across pools and usually do better; check the quote before you trade.</p>
          </>
        )}
      </div>
    </Bay>
  );
}
