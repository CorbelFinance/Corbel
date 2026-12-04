"use client";

/**
 * App · Overview: the first page of the app, everything that matters on one screen, all read live.
 *
 *  1. The stage: Robinhood Chain as it moves. Each new block rolls onto a conveyor as a 3D cube with its number on
 *     top; the oldest one drops off the end. The corners hold the readings that change with it (gas, swaps in the
 *     last 30 hours, launches today, stock-token volume).
 *  2. The deck: one page per part of the app (Check, Trade, Stocks, Earn, Agents, AI), turned by the tabs or the
 *     arrow keys. Each page holds the few numbers that matter and one live instrument: the launch funnel and the
 *     agent's brief, a volume map of the busiest tokens, a heat grid of stock tokens, an APR ladder of pools, every
 *     agent run through the five gates, every model by price.
 *  3. The live layer (OverviewLive.tsx): the chain in numbers, the market in three live columns, where the money moved.
 *  4. The launch agent: what it read in the last day of launches, and what it flagged.
 *
 * Every number comes from the same APIs the tools use; what cannot be read shows a dash.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cx } from "@corbel/ui";
import { blockTone } from "@corbel/config";
import { TokenAvatar } from "./TokenAvatar";
import { NetScene } from "../site/NetScene";
import { LineBar, LaunchMap } from "./OverviewArt";
import { ScanOrb } from "./TokenPulse";
import { AwayDigest, MarketStories, AreaTab, CheckLive, TradeLive, useAreaFigures } from "./OverviewLive";
import { NAV_GROUPS } from "./AppNav";

type Net = { block: string | null; gasPriceGwei?: string };
type Trend = {
  swaps?: number;
  rows?: { token: string; symbol: string | null; volume: number; change?: number | null; swaps: number; buys?: number }[];
};
type Brief = {
  at?: number;
  by?: "agent" | "rules";
  byPad?: { name: string; day: number; hour: number }[];
  counts?: { day: number; hour: number; pads?: number; drained?: number };
  onCurve?: number;
  lines?: string[];
  flags?: { kind: string; title: string; note?: string; token?: string; creator?: string }[];
  near?: { token: string; symbol: string | null; pad: string; sold: number }[];
};
type SM = {
  totals?: { volume: number; stocks: number; venues: number };
  stocks?: {
    token: string;
    symbol: string;
    name?: string;
    change: number | null;
    volume: number;
    price?: number | null;
    liquidity?: number;
  }[];
  venues?: { id: string; volume: number; pools: number; stocks: number }[];
  breadth?: { up: number; down: number; flat: number };
};
type Earn = {
  rows?: {
    token: string;
    symbol: string;
    pair: string;
    days: { avgApr: number; paid: number; n: number } | null;
    doubt?: string | null;
    apr: number | null;
  }[];
};
type Mand = {
  totals?: { runs: number; traded: number; stopped: number } | null;
  entries?: { id: number; scenario: string; rule: string; traded: boolean; block: string; frozen: boolean }[];
};
type Pred = {
  count?: number;
  markets?: { id: number; state: string; kind: string; yesPot: string; noPot: string }[];
};
type Models = {
  rows?: {
    id?: string;
    name?: string;
    maker?: string;
    pin?: number;
    pout?: number;
    kind?: string;
    avail?: boolean;
  }[];
  provider?: boolean;
};
type D = {
  net: Net | null;
  trend: Trend | null;
  brief: Brief | null;
  sm: SM | null;
  earn: Earn | null;
  mand: Mand | null;
  pred: Pred | null;
  models: Models | null;
};

const get = <T,>(u: string) =>
  fetch(u)
    .then((r) => (r.status === 200 ? (r.json() as Promise<T>) : null))
    .catch(() => null);
const usd = (v: number) =>
  v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`;
const n0 = (v: number) => v.toLocaleString("en");
const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

function useData(): D {
  const [d, setD] = useState<D>({
    net: null,
    trend: null,
    brief: null,
    sm: null,
    earn: null,
    mand: null,
    pred: null,
    models: null,
  });
  useEffect(() => {
    let off = false;
    const put =
      <K extends keyof D>(k: K) =>
      (v: D[K]) =>
        !off && setD((s) => ({ ...s, [k]: v }));
    const slow = () => {
      void get<Trend>("/api/trending").then(put("trend"));
      void get<Brief>("/api/pads/brief").then(put("brief"));
      void get<SM>("/api/stockmarket").then(put("sm"));
      void get<Earn>("/api/earn").then(put("earn"));
      void get<Mand>("/api/mandate?log&auto=1").then(put("mand"));
      void get<Pred>("/api/predict").then(put("pred"));
      // a server just restarted may not have read the provider's list yet: keep the old figure and ask again soon
      const models = (n: number) =>
        void get<Models>("/api/compute?what=models").then((m) => {
          // the catalogue shows at once; the open ones are asked for again until the server has read them
          if (m?.rows) put("models")(m);
          if (!m?.provider && n < 6 && !off) setTimeout(() => models(n + 1), 8000);
        });
      models(0);
    };
    const fast = () => void get<Net>("/api/net").then(put("net"));
    slow();
    fast();
    // the pools' table is a ready snapshot on the server: ask for it every ten seconds, it costs nothing
    const earn = () => void get<Earn>("/api/earn").then(put("earn"));
    const a = setInterval(fast, 4000),
      b = setInterval(slow, 60_000),
      e = setInterval(earn, 10_000);
    return () => {
      off = true;
      clearInterval(a);
      clearInterval(b);
      clearInterval(e);
    };
  }, []);
  return d;
}

/* ───────────────────────────── 1 · the stage: the network, and the launches hour by hour ───────────────────────────── */

function Stage({ d }: { d: D }) {
  const block = d.net?.block ? Number(d.net.block) : null;
  const corners = [
    { k: "Block", v: block === null ? null : `#${n0(block)}`, sub: "Robinhood Chain mainnet" },
    { k: "Gas", v: d.net?.gasPriceGwei ? `${d.net.gasPriceGwei} gwei` : null, sub: "price per unit now" },
    { k: "Swaps", v: d.trend?.swaps != null ? n0(d.trend.swaps) : null, sub: "in the last 30 hours" },
    {
      k: "Launches",
      v: d.brief?.counts ? n0(d.brief.counts.day) : null,
      sub: d.brief?.counts ? `in the last 24 hours, ${d.brief.counts.hour} this hour` : "in the last 24 hours",
    },
  ];
  return (
    <section className="ovs relative overflow-hidden lg:min-h-[clamp(560px,70vh,760px)] rounded-3xl border border-[#1f2321] bg-[#060908]">
      {/* the sky behind the range: a glow on the horizon, a slow aurora and a dust of points */}
      <div aria-hidden className="ovs-sky pointer-events-none absolute inset-0" />
      <div aria-hidden className="ovs-aurora pointer-events-none absolute inset-0" />
      <div aria-hidden className="ovs-dust pointer-events-none absolute inset-0" />
      <div className="absolute inset-0">
        <NetScene story="overview" />
      </div>
      {/* legibility: the scene fades under the text only */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(6,9,8,0.35)_0%,transparent_18%,transparent_58%,rgba(6,9,8,0.85)_92%)]" />
      {/* the readings in the corners, as on the live site */}
      <div className="pointer-events-none relative z-10 grid grid-cols-2 gap-x-6 gap-y-4 px-6 pt-6 sm:px-8 lg:grid-cols-4">
        {corners.map((c, i) => (
          <div key={c.k} className={cx("w-fit rounded-xl bg-[#070707]/80 px-3 py-2", i % 2 === 1 && "justify-self-end lg:justify-self-auto", i === 3 && "lg:justify-self-end")}>
            <p className="font-medium text-[12px] uppercase tracking-[0.1em] text-muted">{c.k}</p>
            <p className="mt-0.5 text-[20px] tabular-nums text-text">{c.v ?? <span className="text-muted">···</span>}</p>
            <p className="text-[12px] text-muted">{c.sub}</p>
          </div>
        ))}
      </div>
      {/* the head on the left, the launches card on the right */}
      <div className="pointer-events-none relative z-10 mt-40 p-4 sm:p-6 lg:absolute lg:inset-x-0 lg:bottom-0 lg:mt-0 lg:p-8">
        <div className="pointer-events-none">
          <h1 className="font-display text-[clamp(2.2rem,1.1rem+3vw,5rem)] leading-[0.98] tracking-tight text-text">
            <span className="ovs-line block overflow-hidden pb-[0.06em]">
              <span className="block">The chain,</span>
            </span>
            <span className="ovs-line block overflow-hidden pb-[0.06em]" style={{ ["--d" as string]: "140ms" }}>
              <span className="block text-[#b9c2bd]">read as it moves.</span>
            </span>
          </h1>
          <p className="ovs-fade mt-3 max-w-xl text-[14.5px] leading-relaxed text-[#c3cbc6]">Wallets, pools, agents and models, and the transactions between them. Point at any node to read it, click to open its tool.</p>
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────────── 2 · the deck: pages that turn ───────────────────────────── */

type Page = {
  id: string;
  label: string;
  href: string;
  cta: string;
  peek: (d: D) => string;
  render: (d: D) => React.ReactNode;
};

type Row = { k: React.ReactNode; v: string; tone?: "up" | "down"; href?: string };
const Rows = ({ rows }: { rows: Row[] }) => (
  <ul className="divide-y divide-[#1a1a1a] border-y border-[#1a1a1a]">
    {rows.map((r, i) => {
      const inner = (
        <>
          <span className="min-w-0 flex-1 truncate text-text">{r.k}</span>
          <span
            className={cx(
              "font-mono",
              r.tone === "up" ? "text-leaf" : r.tone === "down" ? "text-flesh" : "text-muted",
            )}
          >
            {r.v}
          </span>
          {r.href && (
            <span
              aria-hidden
              className="w-4 -translate-x-1 text-leaf opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100"
            >
              →
            </span>
          )}
        </>
      );
      return (
        <li key={i}>
          {r.href ? (
            <Link
              href={r.href}
              className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 text-[13.5px] transition-colors hover:bg-leaf/[0.05]"
            >
              {inner}
            </Link>
          ) : (
            <span className="flex items-center gap-3 py-2.5 text-[13.5px]">{inner}</span>
          )}
        </li>
      );
    })}
  </ul>
);
const Tok = ({ token, symbol, stock }: { token: string; symbol: string; stock?: boolean }) => (
  <span className="flex items-center gap-2">
    <TokenAvatar address={token} symbol={symbol} stock={stock} size={20} />
    <span className="font-mono">{symbol}</span>
  </span>
);

/* each page: a column of the few numbers that matter, and one live instrument beside it */
const Stat = ({ k, v, sub, tone }: { k: string; v: string | null; sub?: string; tone?: "up" | "down" | "ai" }) => (
  <div className="border-b border-[#1a1a1a] py-3 md:first:pt-0 md:last:border-b-0">
    <p className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">{k}</p>
    <p
      className={cx(
        "mt-1 font-display text-[26px] leading-none tabular-nums",
        tone === "up" ? "text-leaf" : tone === "down" ? "text-flesh" : tone === "ai" ? "text-[var(--ai)]" : "text-text",
      )}
    >
      {v ?? <span className="text-muted">···</span>}
    </p>
    {sub && <p className="mt-1 text-[12px] text-muted">{sub}</p>}
  </div>
);

/** The trade figures, each with the small picture that explains it. */
function TradeFigures({ d, swaps, buys, best }: { d: D; swaps: number; buys: number; best: NonNullable<Trend["rows"]>[number] | undefined }) {
  const rows = d.trend?.rows ?? [];
  const vol = rows.reduce((a, r) => a + r.volume, 0);
  const bySwaps = [...rows].sort((a, b) => b.swaps - a.swaps).slice(0, 18);
  const maxSw = Math.max(1, ...bySwaps.map((r) => r.swaps));
  const byVol = [...rows].sort((a, b) => b.volume - a.volume);
  const top = byVol.slice(0, 4), rest = vol - top.reduce((a, r) => a + r.volume, 0);
  const VT = ["#6fe7a8", "#4fc48a", "#3a9a6c", "#2c6b50"];
  const buyK = swaps ? buys / swaps : 0.5;
  const movers = [...rows].filter((r) => r.change != null && r.volume > 5000).sort((a, b) => b.change! - a.change!).slice(0, 3);
  const maxCh = Math.max(1, ...movers.map((r) => Math.abs(r.change!)));
  const cell = "min-w-0 border-b border-r border-[#1c1c1c] p-4 md:border-b-0";
  const head = (k: string, v: React.ReactNode, sub: string) => (
    <>
      <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted">{k}</p>
      <p className="mt-1.5 font-display text-[28px] leading-none tabular-nums text-text">{v}</p>
      <p className="mt-1 truncate text-[11.5px] text-muted">{sub}</p>
    </>
  );
  return (
    <>
      <div className={cell}>
        {head("Swaps · 30h", d.trend?.swaps != null ? n0(d.trend.swaps) : <span className="text-muted">···</span>, "each bar a token, by its swaps")}
        <div className="mt-3 flex h-9 items-end gap-[3px]">
          {bySwaps.map((r, k) => (
            <Link key={r.token} href={`/app/trade/terminal?token=${r.token}`} title={`${r.symbol ?? "?"}: ${n0(r.swaps)} swaps`} className="bar-grow-y flex-1 rounded-t-[2px] bg-leaf/70 transition-colors hover:bg-leaf" style={{ height: `${Math.max(6, (r.swaps / maxSw) * 100)}%`, animationDelay: `${k * 25}ms` }} />
          ))}
        </div>
      </div>
      <div className={cell}>
        {head("Volume", rows.length ? usd(vol) : <span className="text-muted">···</span>, `across ${rows.length} busiest tokens`)}
        <div className="mt-3 flex h-2 gap-[2px]">
          {top.map((r, k) => (
            <span key={r.token} className="bar-grow h-full rounded-[2px]" title={`${r.symbol}: ${usd(r.volume)}`} style={{ width: `${(r.volume / Math.max(1, vol)) * 100}%`, background: VT[k], animationDelay: `${k * 60}ms` }} />
          ))}
          {rest > 0 && <span className="h-full flex-1 rounded-[2px] bg-[#262626]" />}
        </div>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted">
          {top.slice(0, 3).map((r, k) => (
            <span key={r.token} className="flex items-center gap-1">
              <i className="h-1.5 w-1.5 rounded-sm" style={{ background: VT[k] }} />
              {`${r.symbol ?? "?"} ${Math.round((r.volume / Math.max(1, vol)) * 100)}%`}
            </span>
          ))}
        </p>
      </div>
      <div className={cell}>
        {head("Buys vs sells", swaps ? <span className={buyK >= 0.5 ? "text-leaf" : "text-flesh"}>{`${Math.round(buyK * 100)}%`}</span> : <span className="text-muted">···</span>, "of those swaps bought the token")}
        <div className="relative mt-4 h-2 rounded-full bg-[linear-gradient(90deg,#ff5d6c_0%,#3a2a2c_50%,#2a3a32_50%,#6fe7a8_100%)]">
          <span className="absolute -top-1.5 h-5 w-[2px] rounded-full bg-white shadow-[0_0_8px_#fff] transition-[left] duration-700" style={{ left: `calc(${buyK * 100}% - 1px)` }} />
        </div>
        <p className="mt-2 flex justify-between font-mono text-[11px] text-muted">
          <span className="text-flesh">{swaps ? `${n0(swaps - buys)} sells` : "sells"}</span>
          <span className="text-leaf">{swaps ? `${n0(buys)} buys` : "buys"}</span>
        </p>
      </div>
      <div className="min-w-0 p-4">
        <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted">Top movers · 24h</p>
        {best ? (
          <ul className="mt-2 space-y-1.5">
            {movers.map((r, k) => (
              <li key={r.token}>
                <Link href={`/app/trade/terminal?token=${r.token}`} className="group grid grid-cols-[1.1rem_minmax(0,4.5rem)_minmax(0,1fr)_auto] items-center gap-2 text-[12.5px]">
                  <TokenAvatar address={r.token} symbol={r.symbol ?? "?"} size={18} />
                  <span className="truncate font-mono text-text group-hover:text-leaf">{r.symbol ?? "?"}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-[#1d1d1d]">
                    <span className="bar-grow block h-full rounded-full bg-leaf" style={{ width: `${(Math.abs(r.change!) / maxCh) * 100}%`, animationDelay: `${k * 80}ms` }} />
                  </span>
                  <span className={cx("font-mono tabular-nums", k === 0 ? "text-[15px] text-leaf" : "text-leaf/80")}>{pct(r.change!)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-muted">···</p>
        )}
      </div>
    </>
  );
}

type Shape = "side" | "hero" | "top" | "right" | "bottom";
/**
 * One page of the deck. The figures sit in a different place on every page so no two read alike:
 * side (a column on the left), hero (the first figure huge), top and bottom (a row of big figures), right (a column
 * on the right). `tone` colours the page's accent.
 */
const Pane = ({ stats, title, hint, children, shape = "side", tone }: { stats: React.ReactNode; title: string; hint: string; children: React.ReactNode; shape?: Shape; tone?: string }) => {
  const head = (
    <p className="mb-3 flex items-baseline justify-between gap-3">
      <span className="flex items-center gap-2 text-[15px] font-semibold text-text">
        <span aria-hidden className="ov-tone-dot h-2 w-2 rounded-full" style={{ background: tone ?? "var(--leaf)" }} />
        {title}
      </span>
      <span className="font-mono text-[12px] text-muted">{hint}</span>
    </p>
  );
  const row = (
    <div className="ov-figrow grid grid-cols-2 overflow-hidden rounded-2xl border border-[#242424] bg-[#121212] md:grid-flow-col md:auto-cols-fr md:grid-cols-none">{stats}</div>
  );
  if (shape === "top" || shape === "bottom")
    return (
      <div className="grid gap-6" style={{ ["--ov-tone" as string]: tone }}>
        {shape === "top" && row}
        <div className="min-w-0">
          {head}
          {children}
        </div>
        {shape === "bottom" && row}
      </div>
    );
  if (shape === "right")
    return (
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_15rem] md:gap-8" style={{ ["--ov-tone" as string]: tone }}>
        <div className="min-w-0">
          {head}
          {children}
        </div>
        <div className="ov-figcol grid grid-cols-2 gap-x-5 rounded-2xl border border-[#242424] bg-[#121212] px-5 py-2 md:block">{stats}</div>
      </div>
    );
  return (
    <div className={cx("grid gap-6 md:gap-8", shape === "hero" ? "md:grid-cols-[17rem_minmax(0,1fr)] ov-hero" : "md:grid-cols-[13.5rem_minmax(0,1fr)]")} style={{ ["--ov-tone" as string]: tone }}>
      <div className="grid grid-cols-2 gap-x-5 md:block">{stats}</div>
      <div className="min-w-0">
        {head}
        {children}
      </div>
    </div>
  );
};
const Wait = ({ h = 240, what }: { h?: number; what: string }) => (
  <div style={{ height: h }} className="grid place-items-center rounded-2xl border border-dashed border-line">
    <p className="caret font-mono text-[12px] text-muted">{what}</p>
  </div>
);
/** A cell tinted by a move: green up, red down, deeper the bigger the move. */
const heat = (c: number | null | undefined) =>
  c == null
    ? "#121212"
    : `color-mix(in srgb, ${c >= 0 ? "var(--leaf)" : "var(--flesh)"} ${Math.round(8 + Math.min(42, Math.abs(c) * 5))}%, #0e0e0e)`;

/** Splits a rectangle by weight, alternating cuts along the longer side. */
type Tile = { x: number; y: number; w: number; h: number; i: number };
function treemap(vals: number[], x: number, y: number, w: number, h: number, off = 0, out: Tile[] = []): Tile[] {
  if (!vals.length) return out;
  if (vals.length === 1) {
    out.push({ x, y, w, h, i: off });
    return out;
  }
  const tot = vals.reduce((a, v) => a + v, 0);
  let acc = 0,
    cut = 0;
  while (cut < vals.length - 1 && acc + vals[cut]! <= tot / 2) acc += vals[cut++]!;
  if (cut === 0) acc = vals[cut++]!;
  const r = acc / tot;
  if (w >= h) {
    treemap(vals.slice(0, cut), x, y, w * r, h, off, out);
    treemap(vals.slice(cut), x + w * r, y, w * (1 - r), h, off + cut, out);
  } else {
    treemap(vals.slice(0, cut), x, y, w, h * r, off, out);
    treemap(vals.slice(cut), x, y + h * r, w, h * (1 - r), off + cut, out);
  }
  return out;
}

function TradeMap({ d }: { d: D }) {
  const rows = [...(d.trend?.rows ?? [])].filter((r) => r.volume > 0).sort((a, b) => b.volume - a.volume).slice(0, 16);
  if (!rows.length) return <Wait h={300} what="Reading the busiest tokens" />;
  // area by the square root of volume, so the smaller names stay readable next to ETH
  const tiles = treemap(rows.map((r) => Math.sqrt(r.volume)), 0, 0, 100, 100);
  return (
    <div className="relative h-[300px] overflow-hidden rounded-2xl">
      {tiles.map((t) => {
        const r = rows[t.i]!;
        // what fits is decided by the tile's real height in the 300px box, not its area: a wide, short tile must
        // never cut its own lines (symbol 20px, then volume and move 16px each, plus padding)
        const hpx = (t.h / 100) * 300;
        const big = t.w * t.h > 260 && hpx >= 70, showVol = hpx >= 46 && t.w >= 9, showMove = hpx >= 62 && t.w >= 9, mid = showVol;
        return (
          <Link
            key={r.token}
            href={`/app/trade/terminal?token=${r.token}`}
            title={`${r.symbol ?? "?"} · ${usd(r.volume)} in 30h${r.change == null ? "" : ` · ${pct(r.change)}`}`}
            className="ov-pop group absolute p-[2px]"
            style={{ left: `${t.x}%`, top: `${t.y}%`, width: `${t.w}%`, height: `${t.h}%`, animationDelay: `${t.i * 45}ms` }}
          >
            <span
              className="flex h-full w-full flex-col justify-between overflow-hidden rounded-lg p-2 ring-1 ring-inset ring-white/5 transition-[filter] group-hover:brightness-125"
              style={{ background: heat(r.change) }}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {mid && <TokenAvatar address={r.token} symbol={r.symbol} size={big ? 20 : 16} />}
                <span className={cx("truncate font-mono text-text", big ? "text-[14px]" : "text-[12px]")}>{r.symbol ?? "?"}</span>
              </span>
              {mid && (
                <span className="font-mono text-[12px] leading-tight">
                  <span className="block text-[#c9d6cf]">{usd(r.volume)}</span>
                  {showMove && r.change != null && <span className={r.change >= 0 ? "text-leaf" : "text-flesh"}>{pct(r.change)}</span>}
                </span>
              )}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

function StockHeat({ d }: { d: D }) {
  const s = [...(d.sm?.stocks ?? [])].sort((a, b) => b.volume - a.volume).slice(0, 24);
  if (!s.length) return <Wait h={300} what="Reading the stock tokens" />;
  return (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
      {s.map((x, i) => (
        <Link
          key={x.token}
          href={`/app/trade/terminal?token=${x.token}`}
          title={`${x.name ?? x.symbol} · ${usd(x.volume)} today`}
          className="ov-pop group rounded-lg p-2 ring-1 ring-inset ring-white/5 transition-[filter] hover:brightness-125"
          style={{ background: heat(x.change), animationDelay: `${i * 25}ms` }}
        >
          <span className="flex items-center gap-1.5">
            <TokenAvatar address={x.token} symbol={x.symbol} stock size={16} />
            <span className="truncate font-mono text-[12px] text-text">{x.symbol}</span>
          </span>
          <span className="mt-1.5 flex items-baseline justify-between gap-1 font-mono text-[12px]">
            <span className="text-[#c9d6cf]">{x.price ? `$${x.price.toFixed(x.price < 10 ? 2 : 0)}` : "—"}</span>
            <span className={x.change == null ? "text-muted" : x.change >= 0 ? "text-leaf" : "text-flesh"}>
              {x.change == null ? "—" : pct(x.change)}
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}

type ERow = NonNullable<Earn["rows"]>[number];
/** A pool's yearly rate: the 30-day average once its record has the days, else what its last day paid. */
const aprOf = (r: ERow) => r.days?.avgApr ?? r.apr ?? null;
const usable = (d: D) => (d.earn?.rows ?? []).filter((r) => aprOf(r) !== null && !r.doubt);

function AprLadder({ d }: { d: D }) {
  const rows = [...usable(d)].sort((a, b) => aprOf(b)! - aprOf(a)!).slice(0, 7);
  if (!rows.length) return <Wait h={260} what="Reading the pools" />;
  const max = aprOf(rows[0]!) || 1;
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={r.pair}>
          <Link href="/app/account/pools" className="group grid grid-cols-[7rem_minmax(0,1fr)_4rem_7.5rem] items-center gap-3 rounded-lg px-1 py-1 hover:bg-leaf/[0.05]">
            <Tok token={r.token} symbol={r.symbol} />
            <span className="relative h-5 overflow-hidden rounded-md bg-[#161616]">
              <span
                className="bar-grow absolute inset-y-0 left-0 rounded-md bg-gradient-to-r from-[#1f8a52] to-leaf"
                style={{ width: `${Math.max(1.5, (aprOf(r)! / max) * 100)}%`, animationDelay: `${i * 0.08}s` }}
              />
            </span>
            <span className="text-right tabular-nums text-[13px] text-leaf">{`${(aprOf(r)! * 100).toFixed(1)}%`}</span>
            <span className="text-right tabular-nums text-[12px] text-muted">{r.days ? `${r.days.paid}/${r.days.n} days paid` : "last day"}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const GATES = ["Assets", "Size", "Budget", "Price", "Window"];
function RulePath({ d }: { d: D }) {
  const e = d.mand?.entries ?? [];
  if (!d.mand) return <Wait h={260} what="Reading the contract's log" />;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[minmax(0,9rem)_repeat(5,minmax(0,1fr))_4.5rem] gap-1.5 font-medium text-[12px] uppercase tracking-[0.06em] text-muted">
        <span>Run</span>
        {GATES.map((g) => (
          <span key={g} className="text-center" title={g}>
            <span className="sm:hidden">{g.slice(0, 2)}</span>
            <span className="hidden sm:inline">{g}</span>
          </span>
        ))}
        <span className="text-right">Result</span>
      </div>
      {e.slice(0, 7).map((x, i) => {
        const stop = x.traded ? -1 : GATES.findIndex((g) => g.toLowerCase() === x.rule.toLowerCase());
        return (
          <div key={x.id} className="ov-pop grid grid-cols-[minmax(0,9rem)_repeat(5,minmax(0,1fr))_4.5rem] items-center gap-1.5" style={{ animationDelay: `${i * 70}ms` }}>
            <span className="truncate text-[12px] text-text">{x.scenario.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase())}</span>
            {GATES.map((g, k) => (
              <span
                key={g}
                className={cx(
                  "h-2.5 rounded-sm",
                  stop === -1 || k < stop ? "bg-leaf/70" : k === stop ? "bg-flesh" : "bg-[#191919]",
                )}
              />
            ))}
            <span className={cx("text-right tabular-nums text-[12px]", x.traded ? "text-leaf" : x.frozen ? "text-[#c46a7a]" : "text-flesh")}>
              {x.traded ? "traded" : x.frozen ? "frozen" : "refused"}
            </span>
          </div>
        );
      })}
      <p className="pt-1 text-[12px] text-muted">Each row is one Break it run on mainnet: green gates passed, red is the rule that stopped it.</p>
    </div>
  );
}

function PriceMap({ d }: { d: D }) {
  const all = (d.models?.rows ?? []).filter((r) => (r.pin ?? 0) > 0 && (r.pout ?? 0) > 0 && r.kind !== "image");
  if (!all.length) return <Wait h={300} what="Reading the model catalogue" />;
  const lx = (v: number) => Math.log10(v);
  const xs = all.map((r) => lx(r.pin!)), ys = all.map((r) => lx(r.pout!));
  const x0 = Math.floor(Math.min(...xs)), x1 = Math.ceil(Math.max(...xs)), y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
  // positions in percent of the plot box
  const X = (v: number) => ((lx(v) - x0) / (x1 - x0 || 1)) * 100, Y = (v: number) => 100 - ((lx(v) - y0) / (y1 - y0 || 1)) * 100;
  const tick = (e: number) => (e < 0 ? `$${10 ** e}` : `$${(10 ** e).toLocaleString("en")}`);
  const open = all.filter((r) => r.avail), rest = all.filter((r) => !r.avail);
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  return (
    <div className="relative h-[300px] pb-6 pl-12" role="img" aria-label="Model prices: input against output, per million tokens">
      <div className="relative h-full">
        {range(x0, x1).map((e) => (
          <span key={`x${e}`} className="absolute inset-y-0 border-l border-[#1c1c1c]" style={{ left: `${X(10 ** e)}%` }}>
            <span className="absolute -bottom-5 -translate-x-1/2 font-mono text-[12px] text-muted">{tick(e)}</span>
          </span>
        ))}
        {range(y0, y1).map((e) => (
          <span key={`y${e}`} className="absolute inset-x-0 border-t border-[#1c1c1c]" style={{ top: `${Y(10 ** e)}%` }}>
            <span className="absolute -left-2 -translate-x-full -translate-y-1/2 font-mono text-[12px] text-muted">{tick(e)}</span>
          </span>
        ))}
        {rest.map((r) => (
          <span
            key={r.id}
            title={`${r.name} · $${r.pin!.toFixed(2)} in / $${r.pout!.toFixed(2)} out`}
            className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#4d5a52]/70"
            style={{ left: `${X(r.pin!)}%`, top: `${Y(r.pout!)}%` }}
          />
        ))}
        {open.map((r, i) => (
          <Link
            key={r.id}
            href="/app/ai/chat"
            aria-label={r.name}
            title={`${r.name} · open in the chat · $${r.pin!.toFixed(2)} in / $${r.pout!.toFixed(2)} out`}
            className="ov-pop absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ai)] ring-2 ring-[#1a0b03] hover:ring-[var(--ai)]"
            style={{ left: `${X(r.pin!)}%`, top: `${Y(r.pout!)}%`, animationDelay: `${Math.min(i, 40) * 25}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

const ALL_PAGES: Page[] = [
  {
    id: "check",
    peek: (d) => (d.brief?.counts ? `${n0(d.brief.counts.day)} launches` : "…"),
    label: "Check",
    href: "/app/trust/radar",
    cta: "Open the radar",
    render: (d) => <CheckDeck d={d} />,
  },
  {
    id: "trade",
    peek: (d) => (d.trend?.swaps != null ? `${n0(d.trend.swaps)} swaps` : "…"),
    label: "Trade",
    href: "/app/trade/terminal",
    cta: "Open the terminal",
    render: (d) => {
      const rows = d.trend?.rows ?? [];
      const buys = rows.reduce((a, r) => a + (r.buys ?? 0), 0), swaps = rows.reduce((a, r) => a + r.swaps, 0);
      const best = [...rows].filter((r) => r.change != null && r.volume > 5000).sort((a, b) => b.change! - a.change!)[0];
      return (
        <Pane
          shape="top"
          tone={blockTone("trade")}
          title="Where the volume is"
          hint="size by volume, colour by 24h move · click to trade"
          stats={<TradeFigures d={d} swaps={swaps} buys={buys} best={best} />}
        >
          <TradeMap d={d} />
          <MarketStories trend={d.trend as Parameters<typeof MarketStories>[0]["trend"]} />
        </Pane>
      );
    },
  },
  {
    id: "stocks",
    peek: (d) => (d.sm?.totals ? `${usd(d.sm.totals.volume)} today` : "…"),
    label: "Stocks",
    href: "/app/stocks/market",
    cta: "Open the market map",
    render: (d) => {
      const br = d.sm?.breadth;
      const tot = br ? br.up + br.down + br.flat : 0;
      return (
        <Pane
          shape="right"
          tone={blockTone("stocks")}
          title="Stock tokens, busiest first"
          hint="colour by move against yesterday · click to trade"
          stats={
            <>
              <Stat k="Volume today" v={d.sm?.totals ? usd(d.sm.totals.volume) : null} sub={d.sm?.totals ? `${d.sm.totals.stocks} tokens on ${d.sm.totals.venues} venues` : undefined} />
              <Stat k="Rising" v={br ? `${br.up} of ${tot}` : null} sub={br ? `${br.down} falling, ${br.flat} flat` : undefined} tone={br && br.up >= br.down ? "up" : "down"} />
              {br && tot > 0 && (
                <div className="mt-1 flex h-2 overflow-hidden rounded-full">
                  <span className="bar-grow bg-leaf/80" style={{ width: `${(br.up / tot) * 100}%` }} />
                  <span className="bg-[#2e2e2e]" style={{ width: `${(br.flat / tot) * 100}%` }} />
                  <span className="bg-flesh/80" style={{ width: `${(br.down / tot) * 100}%` }} />
                </div>
              )}
            </>
          }
        >
          <StockHeat d={d} />
        </Pane>
      );
    },
  },
  {
    id: "earn",
    peek: (d) => `${(d.earn?.rows ?? []).length} pools`,
    label: "Earn",
    href: "/app/account/pools",
    cta: "Open the pools",
    render: (d) => {
      const rows = usable(d);
      const best = [...rows].sort((a, b) => aprOf(b)! - aprOf(a)!)[0];
      const steady = [...rows].filter((r) => r.days).sort((a, b) => b.days!.paid - a.days!.paid)[0];
      return (
        <Pane
          shape="side"
          tone={blockTone("earn")}
          title="What each pool paid"
          hint="average APR over 30 days · the past, not a promise"
          stats={
            <>
              <Stat k="Pools listed" v={d.earn ? n0(rows.length) : null} sub="that passed the checks" />
              <Stat k="Best APR" v={best ? `${(aprOf(best)! * 100).toFixed(1)}%` : null} sub={best ? `${best.symbol}, ${best.days ? "30-day average" : "last day"}` : undefined} tone="up" />
              <Stat k="Steadiest" v={steady ? `${steady.days!.paid}/${steady.days!.n}` : d.earn ? "—" : null} sub={steady ? `days ${steady.symbol} paid fees` : "the daily record fills in"} />
            </>
          }
        >
          <AprLadder d={d} />
        </Pane>
      );
    },
  },
  {
    id: "agents",
    peek: (d) => (d.mand?.totals ? `${d.mand.totals.runs} decisions` : "…"),
    label: "Agents",
    href: "/app/agents/log",
    cta: "Open the decision log",
    render: (d) => {
      const t = d.mand?.totals;
      return (
        <Pane
          shape="bottom"
          tone={blockTone("agents")}
          title="Every run through the five gates"
          hint="read from the mandate contract"
          stats={
            <>
              <Stat k="Decisions" v={t ? n0(t.runs) : null} sub="made by the contract, not by us" />
              <Stat k="Refused" v={t ? n0(t.stopped) : null} sub="each one slashed the agent's bond" tone="down" />
              <Stat k="Traded" v={t ? n0(t.traded) : null} sub="inside every rule" tone="up" />
            </>
          }
        >
          <RulePath d={d} />
        </Pane>
      );
    },
  },
  {
    id: "predict",
    peek: (d) => (d.pred?.count != null ? `${d.pred.count} markets` : "…"),
    label: "Predict",
    href: "/app/predict",
    cta: "Open the markets",
    render: () => null,
  },
  {
    id: "ai",
    peek: (d) => (d.models?.rows?.some((r) => r.avail) ? `${d.models.rows.filter((r) => r.avail).length} models open` : "…"),
    label: "AI & GPUs",
    href: "/app/ai/chat",
    cta: "Open the chat",
    render: (d) => {
      const all = d.models?.rows ?? [];
      const open = all.filter((r) => r.avail);
      const cheap = [...open].filter((r) => (r.pin ?? 0) > 0).sort((a, b) => a.pin! - b.pin!)[0];
      return (
        <Pane
          shape="right"
          tone="var(--ai)"
          title="Every model by price"
          hint="$ per million tokens, in against out · orange: open in the chat"
          stats={
            <>
              <Stat k="Open now" v={open.length ? n0(open.length) : null} sub="models you can chat with" tone="ai" />
              <Stat k="Catalogue" v={all.length ? n0(all.length) : null} sub="models priced live" />
              <Stat k="Cheapest open" v={cheap ? `$${cheap.pin!.toFixed(2)}` : null} sub={cheap ? `${cheap.name}, per 1M in` : undefined} tone="ai" />
            </>
          }
        >
          <PriceMap d={d} />
        </Pane>
      );
    },
  },
];
/** The menu's id of a deck page (the deck says "ai", the menu "compute"). */
const NAV_ID: Record<string, string> = { ai: "compute" };
const groupOf = (id: string) => NAV_GROUPS.find((g) => g.id === (NAV_ID[id] ?? id));
/** An area with no live instrument of its own yet: each of its tools as a card that says what it answers. */
function AreaCards({ id }: { id: string }) {
  const g = groupOf(id);
  const tone = blockTone(NAV_ID[id] ?? id) ?? "var(--leaf)";
  if (!g) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" style={{ ["--t" as string]: tone }}>
      {g.items.map((it, k) => (
        <Link key={it.href} href={it.href} className="ov-pop group relative overflow-hidden rounded-2xl border border-[#242424] bg-[#121212] p-4 transition-colors hover:border-[var(--t)]" style={{ animationDelay: `${k * 40}ms` }}>
          <span aria-hidden className="absolute inset-x-0 top-0 h-px opacity-60" style={{ background: `linear-gradient(90deg, transparent, ${tone}, transparent)` }} />
          <span className="flex items-center gap-2 text-[14px] font-semibold text-text">
            {it.title}
            {(it.tag || g.soon) && <span className="rounded-full border border-[#2a2a2a] px-1.5 text-[11.5px] font-normal text-muted">{it.tag ?? "soon"}</span>}
            <span aria-hidden className="ml-auto opacity-0 transition-opacity group-hover:opacity-100" style={{ color: tone }}>→</span>
          </span>
          <span className="mt-1 block text-[12.5px] leading-snug text-muted">{it.text}</span>
        </Link>
      ))}
    </div>
  );
}
const AREA_LINES: Record<string, [string, string]> = {
  wallet: ["Your wallet as others see it", "who can move your tokens, what selling it all really pays, what a fall does to it"],
  shield: ["A wallet that refuses to be drained", "every approval, and the one tap that takes it back"],
  launch: ["Fair launches, rules in the contract", "the window, the fee split and the refunds, written before the first buy"],
  predict: ["Stake on what the chain will show", "will a pool keep its liquidity? The chain settles it"],
};
for (const id of ["wallet", "shield", "launch"] as const) {
  const g = groupOf(id);
  if (!g) continue;
  ALL_PAGES.push({
    id,
    label: g.label,
    href: g.items[0]?.href ?? "/app/tools",
    cta: g.soon ? "See what is coming" : `Open ${g.items[0]?.title ?? g.label}`,
    peek: () => (g.soon ? "soon" : `${g.items.length} tool${g.items.length === 1 ? "" : "s"}`),
    render: () => (
      <div className="space-y-5" style={{ ["--ov-tone" as string]: blockTone(id) }}>
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-[17px] font-semibold text-text">{AREA_LINES[id]![0]}</span>
          <span className="text-[13px] text-muted">{AREA_LINES[id]![1]}</span>
        </p>
        <AreaCards id={id} />
      </div>
    ),
  });
}
{
  const p = ALL_PAGES.find((x) => x.id === "predict");
  if (p) {
    p.peek = (d) => (d.pred?.count ? `${d.pred.count} markets` : "soon");
    p.render = () => (
      <div className="space-y-5">
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-[17px] font-semibold text-text">{AREA_LINES.predict![0]}</span>
          <span className="text-[13px] text-muted">{AREA_LINES.predict![1]}</span>
        </p>
        <AreaCards id="predict" />
      </div>
    );
  }
}
// the deck covers every area of the app, in the menu's order
const ORDER = ["check", "trade", "stocks", "earn", "agents", "ai", "wallet"];
const PAGES = ORDER.map((id) => ALL_PAGES.find((p) => p.id === id)).filter((p): p is Page => !!p);


function Deck({ d, i, setI }: { d: D; i: number; setI: (n: number) => void }) {
  const [dir, setDir] = useState(1);
  const go = (n: number) => {
    setDir(n > i || (i === PAGES.length - 1 && n === 0) ? 1 : -1);
    setI((n + PAGES.length) % PAGES.length);
  };
  const p = PAGES[i]!;
  const bar = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null);
  useEffect(() => {
    const el = bar.current?.children[i] as HTMLElement | undefined;
    if (!el) return;
    const put = () => setInd({ x: el.offsetLeft, w: el.offsetWidth });
    put();
    const ro = new ResizeObserver(put);
    ro.observe(bar.current!);
    return () => ro.disconnect();
  }, [i]);
  const figs = useAreaFigures({ trend: d.trend, brief: d.brief, sm: d.sm, mand: d.mand, models: d.models, pools: d.earn ? usable(d).length : null, tools: { wallet: groupOf("wallet")?.items.length ?? 0, shield: groupOf("shield")?.items.length ?? 0 } });
  return (
    <section
      className="overflow-hidden rounded-3xl border border-line bg-[#0e0e0e]"
      onKeyDown={(e) => (e.key === "ArrowRight" ? go(i + 1) : e.key === "ArrowLeft" ? go(i - 1) : undefined)}
    >
      <div
        role="tablist"
        aria-label="Parts of the app"
        ref={bar}
        className="ovl-tabs relative flex overflow-x-auto border-b border-line [scrollbar-width:none]"
      >
        {PAGES.map((x, k) => (
          <button
            key={x.id}
            role="tab"
            type="button"
            aria-selected={k === i}
            aria-controls="ov-page"
            onClick={() => go(k)}
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              e.currentTarget.style.setProperty("--mx", `${((e.clientX - r.left) / r.width) * 100}%`);
              e.currentTarget.style.setProperty("--my", `${((e.clientY - r.top) / r.height) * 100}%`);
            }}
            title={k === i ? undefined : `Show ${x.label}`}
            className={cx("ovt group relative flex min-w-[11rem] flex-1 shrink-0 cursor-pointer flex-col justify-start text-left transition-colors", k === i ? "bg-[#151515]" : "hover:bg-[#121212]")}
            style={{ ["--t" as string]: x.id === "ai" ? "#ff9a5c" : (blockTone(NAV_ID[x.id] ?? x.id) ?? "#6fe7a8") }}
          >
            <AreaTab n={k + 1} label={x.label} tone={x.id === "ai" ? "#ff9a5c" : (blockTone(NAV_ID[x.id] ?? x.id) ?? "#6fe7a8")} fig={figs[x.id] ?? { value: null, fmt: String, sub: x.peek(d) }} on={k === i} i={k} />
          </button>
        ))}
        {ind && <span aria-hidden className="ovt-ind pointer-events-none absolute bottom-0 h-[2px] rounded-t" style={{ transform: `translateX(${ind.x}px)`, width: ind.w, background: "currentColor", color: p.id === "ai" ? "#ff9a5c" : (blockTone(NAV_ID[p.id] ?? p.id) ?? "#6fe7a8") }} />}
      </div>
      <div className="ov-stage-3d relative min-h-[330px] px-6 py-8 sm:px-10" style={{ background: `radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, ${p.id === "ai" ? "var(--ai)" : blockTone(p.id) ?? "var(--leaf)"} 7%, transparent), transparent 60%)` }}>
        <div
          id="ov-page"
          role="tabpanel"
          key={p.id}
          className={cx("ov-page", dir > 0 ? "ov-page-next" : "ov-page-prev")}
        >
          {p.render(d)}
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────────── 2b · the toolbox: small tools that work right here ───────────────────────────── */

type Check = {
  checks?: { id: string; name: string; result: "pass" | "warn" | "fail" | "unknown"; reason: string }[];
  meta?: { symbol: string | null; name: string | null };
  error?: string;
  candidates?: { address: string; symbol: string; name?: string | null; pools?: number }[];
  pick?: { address: string; symbol: string; name?: string | null; pools?: number }[];
};
const TRIES = ["TSLA", "NVDA", "USDG", "WETH"];
const READS = [
  "Buy and sell simulated",
  "Buy and sell tax",
  "Owner powers",
  "Liquidity lock",
  "Ticker copies",
  "Creator's history",
];
function QuickCheck({ bare }: { bare?: boolean } = {}) {
  const [q, setQ] = useState("");
  const [r, setR] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  // the tokens checked most today: the list beside the scanner, one tap checks a token in place
  const [most, setMost] = useState<{ token: string; symbol: string | null; n: number }[] | null>(null);
  useEffect(() => {
    let off = false;
    const load = () => void get<{ checks?: { token: string; symbol: string | null; n: number }[] }>("/api/pulse").then((j) => !off && j && setMost(j.checks ?? []));
    load();
    const t = setInterval(load, 30_000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);
  // the tokens traded most today: they fill the list under the checked ones, so it never stands half empty
  const [hot, setHot] = useState<{ token: string; symbol: string | null; volume: number }[]>([]);
  useEffect(() => {
    let off = false;
    void get<{ rows?: { token: string; symbol: string | null; volume: number }[] }>("/api/trending").then((j) => !off && j && setHot((j.rows ?? []).filter((r) => r.volume > 0 && /^0x[0-9a-fA-F]{40}$/.test(r.token))));
    return () => {
      off = true;
    };
  }, []);
  // stock tokens known to the page, so their rows show the company mark
  const [stocks, setStocks] = useState<Set<string>>(new Set());
  useEffect(() => {
    let off = false;
    void get<{ stocks?: { token: string }[] }>("/api/stockmarket").then((j) => !off && j && setStocks(new Set((j.stocks ?? []).map((x) => x.token.toLowerCase()))));
    return () => {
      off = true;
    };
  }, []);
  // the reads light up one after another while the chain is read, so the wait shows what is happening
  useEffect(() => {
    if (!busy) return;
    void Promise.resolve().then(() => setStep(0));
    const id = setInterval(() => setStep((x) => Math.min(READS.length - 1, x + 1)), 900);
    return () => clearInterval(id);
  }, [busy]);
  // a ticker answers with candidates: the busiest is checked in the same run, so busy stays on from the first
  // click to the last answer and the panel never swaps its content in between
  const run = async (v: string, depth = 0): Promise<void> => {
    const s = v.trim();
    if (!s) return;
    if (depth === 0) {
      setBusy(true);
      setR(null);
    }
    try {
      const res = await fetch(`/api/token?q=${encodeURIComponent(s)}`);
      const j = (await res.json()) as Check;
      // a word or a ticker: offer the tokens that use it, never check one on a guess
      if (j.candidates && !j.checks) return setR(j.candidates.length ? { pick: j.candidates.slice(0, 6) } : { error: `No token on the chain uses the ticker ${s.toUpperCase()}. Paste the contract address.` });
      else setR(j.error || j.checks ? j : { error: "No answer. Try again." });
    } catch {
      setR({ error: "No answer. Try again." });
    } finally {
      if (depth === 0) setBusy(false);
    }
  };
  const c = r?.checks ?? [];
  const n = (k: string) => c.filter((x) => x.result === k).length;
  const worst = c.find((x) => x.result === "fail") ?? c.find((x) => x.result === "warn");
  // the same tiles carry the wait and the answer: each read lights up, then shows how it came out
  const tiles: { name: string; state: string; reason?: string }[] = c.length
    ? c.map((x) => ({ name: x.name, state: x.result, reason: x.reason }))
    : READS.map((x, i) => ({ name: x, state: busy ? (i < step ? "read" : i === step ? "run" : "wait") : "idle" }));
  const TONE: Record<string, string> = { pass: "border-leaf/40 bg-leaf/[0.06]", warn: "border-[#e3b341]/45 bg-[#e3b341]/[0.07]", fail: "border-flesh/50 bg-flesh/[0.08]", unknown: "border-[#2a2a2a]", read: "border-leaf/30", run: "border-leaf/60 qc-scan", wait: "border-[#1f1f1f] opacity-60", idle: "border-[#1f1f1f]" };
  const WORD: Record<string, [string, string]> = { pass: ["pass", "text-leaf"], warn: ["warn", "text-[#e3b341]"], fail: ["fail", "text-flesh"], unknown: ["no data", "text-muted"], read: ["read", "text-leaf/80"], run: ["reading", "text-leaf"], wait: ["queued", "text-muted"], idle: ["", "text-muted"] };
  return (
    <Tool bare={bare} title="Is this token safe to buy?" hint="seven checks, about two seconds · or tap a token in the table">
      <form onSubmit={(e) => (e.preventDefault(), void run(q))} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="0x… or a ticker"
          spellCheck={false}
          aria-label="Token to check"
          className="h-12 min-w-0 flex-1 rounded-xl border border-[#262626] bg-[#0a0a0a] px-4 font-mono text-[14px] text-text outline-none transition-colors focus:border-ui/60"
        />
        <button type="submit" disabled={busy} className="h-12 rounded-xl bg-ui px-6 text-[14px] font-semibold text-[#0b0b0b] transition-[filter] hover:brightness-110 disabled:opacity-60">
          {busy ? "Reading…" : "Check"}
        </button>
      </form>
      <div className={cx("flex flex-wrap items-center gap-1.5", (!most?.length || c.length > 0) && "mt-3")}>
        {!most?.length &&
          TRIES.map((x) => (
            <button key={x} type="button" disabled={busy} onClick={() => (setQ(x), void run(x))} className="rounded-full border border-line px-3 py-1 font-mono text-[12px] text-text transition-colors hover:border-ui/60 disabled:opacity-50">
              {x}
            </button>
          ))}
        {c.length > 0 && (
          <span className="ml-auto flex items-center gap-3 font-mono text-[12.5px]">
            <span className="text-text">{r?.meta?.symbol ?? "token"}</span>
            <span className="text-leaf">{`${n("pass")} pass`}</span>
            <span className="text-[#e3b341]">{`${n("warn")} warn`}</span>
            <span className="text-flesh">{`${n("fail")} fail`}</span>
          </span>
        )}
      </div>
      {/* checked most today, as a table left of the scanner: one tap checks the token in place */}
      <div className={cx("mt-5 grid items-stretch gap-6", most && most.length > 0 && "xl:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]")}>
      {most && most.length > 0 && (() => {
        const seen = new Set(most.map((m) => m.token.toLowerCase()));
        const skip = new Set(["ETH", "WETH", "USDG", "USDC"]);
        const rest = hot.filter((h) => !seen.has(h.token.toLowerCase()) && !skip.has((h.symbol ?? "").toUpperCase())).slice(0, Math.max(0, 7 - Math.min(6, most.length)));
        const max = Math.max(1, ...most.map((x) => x.n));
        const top = Math.max(1, ...rest.map((h) => h.volume));
        const row = (token: string, symbol: string | null, share: number, val: string, i: number) => {
          const on = q.trim().toLowerCase() === token.toLowerCase() && (busy || c.length > 0);
          return (
            <tr key={token}>
              <td colSpan={3} className="p-0">
                <button type="button" disabled={busy} onClick={() => (setQ(token), void run(token))} className={cx("grid w-full grid-cols-[1.25rem_minmax(0,1fr)_3.5rem_3.4rem] items-center gap-2.5 border-b border-[#1c1c1c] px-2 py-2 text-left transition-colors disabled:cursor-wait", on ? "bg-leaf/[0.06]" : "hover:bg-white/[0.03]")}>
                  <TokenAvatar address={token} symbol={symbol ?? token.slice(2, 4)} stock={stocks.has(token.toLowerCase())} size={20} />
                  <span className={cx("truncate font-mono text-[12.5px]", on ? "text-leaf" : "text-text")}>{symbol ?? `${token.slice(0, 6)}…${token.slice(-4)}`}</span>
                  <LineBar share={share} lines={3} height={8} delay={i * 70} />
                  <span className="text-right font-mono text-[12px] tabular-nums text-muted">{on && busy ? "…" : val}</span>
                </button>
              </td>
            </tr>
          );
        };
        return (
          <table data-most="" className="w-full min-w-0 border-collapse">
            <caption className="sr-only">Tokens checked most today, then tokens traded most and not checked yet</caption>
            <thead>
              <tr className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted">
                <th className="border-b border-line px-2 pb-2 text-left font-normal">Checked today</th>
                <th className="border-b border-line pb-2 font-normal" />
                <th className="border-b border-line px-2 pb-2 text-right font-normal">checks</th>
              </tr>
            </thead>
            <tbody>{most.slice(0, 6).map((m, i) => row(m.token, m.symbol, m.n / max, n0(m.n), i))}</tbody>
            {rest.length > 0 && (
              <tbody>
                <tr className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted">
                  <th className="border-b border-line px-2 pb-2 pt-4 text-left font-normal">Traded, not checked</th>
                  <th className="border-b border-line pb-2 pt-4 font-normal" />
                  <th className="border-b border-line px-2 pb-2 pt-4 text-right font-normal">24h vol</th>
                </tr>
                {rest.map((h, i) => row(h.token, h.symbol, h.volume / top, h.volume >= 1e6 ? `$${(h.volume / 1e6).toFixed(1)}M` : `$${Math.round(h.volume / 1e3)}K`, i))}
              </tbody>
            )}
          </table>
        );
      })()}
      <div className="flex min-w-0">
      <div className="grid flex-1 items-stretch gap-3 md:grid-cols-[minmax(0,1fr)_minmax(200px,260px)_minmax(0,1fr)]" aria-live="polite">
        {[tiles.slice(0, Math.ceil(tiles.length / 2)), null, tiles.slice(Math.ceil(tiles.length / 2))].map((col, ci) =>
          col === null ? (
            <div key="sc" className="order-first mx-auto flex w-full max-w-[260px] flex-col items-center justify-center md:order-none">
              <div className="aspect-square w-full max-w-[220px]">
                <ScanOrb />
              </div>
              <p className="mt-1 text-center font-mono text-[24px] leading-none text-text tabular-nums">{c.length ? `${n("pass")}/${c.length}` : busy ? `${step + 1}/${READS.length}` : String(READS.length + 1)}</p>
              <p className="mt-1.5 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-muted">{c.length ? `${r?.meta?.symbol ?? "token"} passed` : busy ? "reading" : "checks"}</p>
            </div>
          ) : (
            <ul key={ci} className="flex flex-col gap-2">
              {col.map((t, k) => {
                const i = ci === 0 ? k : Math.ceil(tiles.length / 2) + k;
                return (
                  <li key={`${t.name}${i}`} className={cx("qc-tile relative flex flex-1 flex-col justify-center overflow-hidden rounded-xl border px-3 py-2 transition-colors duration-300", TONE[t.state] ?? TONE.idle, ci === 0 ? "md:text-right" : "")} style={{ animationDelay: `${i * 50}ms` }}>
                    <p className={cx("flex items-center gap-2 font-mono text-[10.5px]", ci === 0 ? "md:flex-row-reverse" : "")}>
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: ["pass", "warn", "fail", "run", "read"].includes(t.state) ? (t.state === "warn" ? "#e3b341" : t.state === "fail" ? "#ff5d6c" : "#6fe7a8") : "#3a403c" }} />
                      <span className="text-muted">{String(i + 1).padStart(2, "0")}</span>
                      <span className={cx(WORD[t.state]?.[1], ci === 0 ? "md:mr-auto" : "ml-auto")}>{WORD[t.state]?.[0]}</span>
                    </p>
                    <p className="mt-0.5 truncate text-[13px] text-text">{t.name}</p>
                    {t.reason && <p className="truncate text-[11.5px] text-muted">{t.reason}</p>}
                  </li>
                );
              })}
            </ul>
          ),
        )}
      </div>
      </div>
      </div>
      {r?.error && <p className="mt-3 text-[12.5px] text-flesh">{r.error}</p>}
      {r?.pick && (
        <div className="mt-3 rounded-xl border border-[#242424] bg-[#0c0c0c] p-3">
          <p className="font-mono text-[11.5px] text-muted">{`${r.pick.length} token${r.pick.length === 1 ? "" : "s"} use the ticker ${q.trim().toUpperCase()}. Tickers are not unique: pick the contract.`}</p>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {r.pick.map((t) => (
              <li key={t.address}>
                <button type="button" onClick={() => (setQ(t.address), void run(t.address))} className="group flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-white/[0.03]">
                  <TokenAvatar address={t.address} symbol={t.symbol} size={18} />
                  <span className="font-mono text-[12.5px] text-text">{t.symbol}</span>
                  <span className="truncate font-mono text-[11.5px] text-muted">{`${t.address.slice(0, 6)}…${t.address.slice(-4)}`}</span>
                  {t.pools != null && <span className="ml-auto shrink-0 font-mono text-[11px] text-muted">{`${t.pools} pool${t.pools === 1 ? "" : "s"}`}</span>}
                  <span aria-hidden className="text-[12px] text-leaf opacity-0 group-hover:opacity-100">›</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {worst && <p className="min-w-0 flex-1 truncate text-[12px] text-muted">{`${worst.name}: ${worst.reason}`}</p>}
          <Link href={`/app/trust/check?q=${encodeURIComponent(q.trim())}`} className="ml-auto text-[12.5px] font-semibold text-leaf">
            Full report →
          </Link>
        </div>
      )}
    </Tool>
  );
}

type QuoteR = {
  to?: { decimals: number; symbol: string };
  routes?: { amountOut: string | null; label?: string }[];
  best?: number | null;
  impact?: number | null;
  error?: string;
};
const PAIRS = [
  { from: "ETH", to: "USDG" },
  { from: "USDG", to: "ETH" },
  { from: "USDG", to: "WETH" },
] as const;
function QuickQuote() {
  const [pi, setPi] = useState(0);
  const [amt, setAmt] = useState("1");
  const [r, setR] = useState<QuoteR | null>(null);
  const [spin, setSpin] = useState(0);
  const pair = PAIRS[pi]!;
  useEffect(() => {
    let off = false;
    const v = Number(amt);
    if (!(v > 0)) return;
    const t = setTimeout(() => {
      fetch(`/api/quote?from=${pair.from}&to=${pair.to}&amount=${encodeURIComponent(amt)}`)
        .then((x) => x.json() as Promise<QuoteR>)
        .then((j) => !off && setR(j))
        .catch(() => !off && setR({ error: "No answer." }));
    }, 350);
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [amt, pair.from, pair.to]);
  const best = r?.best != null && r.routes ? r.routes[r.best] : null;
  const out = best?.amountOut && r?.to ? Number(best.amountOut) / 10 ** r.to.decimals : null;
  const ADDR: Record<string, string> = { ETH: "0x0000000000000000000000000000000000000000", USDG: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", WETH: "0x0bd7d308f8e1639fab988df18a8011f41eacad73" };
  const side = (label: string, sym: string, body: React.ReactNode) => (
    <div className="rounded-xl border border-[#222] bg-[#0a0a0a] px-4 py-3">
      <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-muted">{label}</p>
      <div className="mt-1 flex items-center gap-3">
        <div className="min-w-0 flex-1">{body}</div>
        <span className="flex shrink-0 items-center gap-2 rounded-full border border-[#2a2a2a] bg-[#111] py-1 pl-1 pr-3 font-mono text-[13px] text-text">
          <TokenAvatar address={ADDR[sym] ?? ADDR.ETH!} symbol={sym} size={22} />
          {sym}
        </span>
      </div>
    </div>
  );
  return (
    <Tool title="Quote a swap" hint="every route, simulated at the latest block">
      <div className="relative grid gap-1.5">
        {side(
          "You pay",
          pair.from,
          <input value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" aria-label="Amount" className="w-full bg-transparent font-display text-[28px] tabular-nums text-text outline-none" />,
        )}
        <button
          type="button"
          onClick={() => (setPi((i) => (i + 1) % PAIRS.length), setSpin((x) => x + 180))}
          aria-label="Next pair"
          className="absolute left-1/2 top-1/2 z-10 grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-lg border border-[#2a2a2a] bg-[#141414] text-text transition-colors hover:border-ui/60 hover:text-leaf"
        >
          <span className="transition-transform duration-300" style={{ transform: `rotate(${spin}deg)` }}>⇅</span>
        </button>
        {side(
          "You get",
          pair.to,
          <p className="truncate font-display text-[28px] tabular-nums text-text">{out != null ? out.toLocaleString("en", { maximumFractionDigits: out < 1 ? 6 : 2 }) : <span className="text-muted">···</span>}</p>,
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11.5px] text-muted">
        <span>{r?.error ? r.error : out != null ? `best of ${r?.routes?.length ?? 0} routes` : "simulating every route"}</span>
        {r?.impact != null && <span>{`impact ${(r.impact * 100).toFixed(2)}%`}</span>}
        {best?.label && <span className="truncate">{best.label}</span>}
      </div>
      <Link href={`/app/trade/quote?from=${pair.from}&to=${pair.to}&amount=${encodeURIComponent(amt)}`} className="mt-3 flex h-11 items-center justify-center gap-2 rounded-xl bg-ui text-[14px] font-semibold text-[#0b0b0b] transition-[filter] hover:brightness-110">
        Swap with this route →
      </Link>
    </Tool>
  );
}

const WATCH_KEY = "corbel.overview.watch";
function Watch({ d }: { d: D }) {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(WATCH_KEY) ?? "[]") as string[];
      void Promise.resolve().then(() => setList(v));
    } catch {
      // storage off: an empty list
    }
  }, []);
  const save = (v: string[]) => {
    setList(v);
    try {
      localStorage.setItem(WATCH_KEY, JSON.stringify(v));
    } catch {
      // convenience only
    }
  };
  const all = [
    ...(d.trend?.rows ?? []).map((r) => ({
      token: r.token,
      symbol: r.symbol ?? "?",
      change: r.change ?? null,
      stock: false,
    })),
    ...(d.sm?.stocks ?? []).map((s) => ({ token: s.token, symbol: s.symbol, change: s.change, stock: true })),
  ];
  const mine = list
    .map((a) => all.find((x) => x.token.toLowerCase() === a))
    .filter((x): x is (typeof all)[number] => !!x);
  const offer = all.filter((x) => !list.includes(x.token.toLowerCase())).slice(0, 6);
  return (
    <Tool title="Your watchlist" hint="pin a token with the star · kept in this browser">
      {!all.length && <p className="caret text-[12.5px] text-muted">Reading the busiest tokens</p>}
      <ul className="flex flex-col">
        {[...mine.map((x) => ({ ...x, on: true })), ...offer.slice(0, Math.max(3, 7 - mine.length)).map((x) => ({ ...x, on: false }))].map((x) => {
          const maxC = Math.max(1, ...all.slice(0, 20).map((y) => Math.abs(y.change ?? 0)));
          return (
            <li key={x.token} className="group grid grid-cols-[1.6rem_minmax(0,1fr)] items-center border-b border-[#1a1a1a] last:border-b-0">
              <button
                type="button"
                aria-pressed={x.on}
                aria-label={x.on ? `Unpin ${x.symbol}` : `Pin ${x.symbol}`}
                onClick={() => save(x.on ? list.filter((a) => a !== x.token.toLowerCase()) : [...list, x.token.toLowerCase()].slice(-8))}
                className={cx("text-[15px] transition-colors", x.on ? "text-[#f4c152]" : "text-[#3a3a3a] hover:text-[#f4c152]")}
              >
                {x.on ? "★" : "☆"}
              </button>
              <Link href={`/app/trade/terminal?token=${x.token}`} className="grid min-w-0 grid-cols-[1.4rem_minmax(0,5rem)_minmax(0,1fr)_4.2rem] items-center gap-2.5 py-2 pr-1 hover:bg-white/[0.02]">
                <TokenAvatar address={x.token} symbol={x.symbol} stock={x.stock} size={20} />
                <span className={cx("truncate font-mono text-[13px]", x.on ? "text-text" : "text-[#c9ccca]")}>{x.symbol}</span>
                <span className="relative h-1.5 rounded-full bg-[#1b1b1b]">
                  {x.change != null && (
                    <span className={cx("bar-grow absolute inset-y-0 rounded-full", x.change >= 0 ? "left-1/2 bg-leaf" : "right-1/2 bg-flesh")} style={{ width: `${Math.min(50, (Math.abs(x.change) / maxC) * 50)}%` }} />
                  )}
                  <span className="absolute left-1/2 top-[-3px] h-3 w-px bg-[#333]" />
                </span>
                <span className={cx("text-right font-mono text-[12.5px] tabular-nums", x.change == null ? "text-muted" : x.change >= 0 ? "text-leaf" : "text-flesh")}>{x.change == null ? "—" : pct(x.change)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Tool>
  );
}

function Tool({ title, hint, children, bare, fill }: { title: string; hint: string; children: React.ReactNode; bare?: boolean; fill?: boolean }) {
  if (bare)
    return (
      <section className="flex min-w-0 flex-col px-5 py-4">
        <p className="text-[14px] font-medium text-text">{title}</p>
        <p className="mt-0.5 font-mono text-[12px] text-muted">{hint}</p>
        <div className="mt-3 flex-1">{children}</div>
      </section>
    );
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-[#222] bg-[#0f0f0f]">
      <p className="flex items-center gap-2 border-b border-[#1d1d1d] px-5 py-3.5">
        <span aria-hidden className="h-2 w-2 rounded-full bg-leaf" />
        <span className="text-[14px] font-semibold text-text">{title}</span>
        <span className="ml-auto truncate text-[12px] text-muted">{hint}</span>
      </p>
      <div className={cx("flex-1 px-5 py-4", fill && "flex flex-col [&>ul]:flex-1")}>{children}</div>
    </section>
  );
}

/* ───────────────────────────── 4 · the board: every block under the deck follows its page ───────────────────────────── */

const FLAG_TAG: Record<string, string> = {
  serial: "serial creator",
  lookalike: "copies money",
  clone: "same ticker",
  drained: "drained",
};
function StockMovers({ d }: { d: D }) {
  const s = [...(d.sm?.stocks ?? [])]
    .filter((x) => x.change != null && x.volume > 1000 && (x.price ?? 0) >= 0.01)
    .sort((a, b) => Math.abs(b.change!) - Math.abs(a.change!))
    .slice(0, 7);
  return (
    <Tool title="Stock tokens moving" hint="against yesterday">
      <Rows
        rows={s.map((x) => ({
          k: <Tok token={x.token} symbol={x.symbol} stock />,
          v: `${x.price ? `$${x.price.toFixed(2)}  ` : ""}${pct(x.change!)}`,
          tone: x.change! >= 0 ? "up" : "down",
          href: `/app/trade/terminal?token=${x.token}`,
        }))}
      />
    </Tool>
  );
}

function nextUs(now: number) {
  for (let i = 0; i < 8; i++) {
    const day = new Date(now + i * 86_400_000);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    const at = (h: number, m: number) =>
      Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, m);
    if (now < at(13, 30)) return { k: "opens", at: at(13, 30), open: false };
    if (now < at(20, 0)) return { k: "closes", at: at(20, 0), open: true };
  }
  return { k: "opens", at: now + 86_400_000, open: false };
}
function MarketClock() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const f = setTimeout(tick, 0);
    const i = setInterval(tick, 1000);
    return () => (clearTimeout(f), clearInterval(i));
  }, []);
  const n = now ? nextUs(now) : null;
  const left = n ? Math.max(0, n.at - now) : 0;
  const pad = (v: number) => String(v).padStart(2, "0");
  return (
    <Tool title="The real market" hint="US session, UTC">
      <p className={cx("font-mono text-[12px]", n?.open ? "text-leaf" : "text-[#d9a441]")}>
        {n ? (n.open ? "● open now · tokens track the share" : "● closed · tokens trade alone") : "…"}
      </p>
      <p className="mt-3 text-[40px] leading-none tabular-nums text-text">
        {n
          ? `${pad(Math.floor(left / 3_600_000))}:${pad(Math.floor((left % 3_600_000) / 60_000))}:${pad(Math.floor((left % 60_000) / 1000))}`
          : "··:··:··"}
      </p>
      <p className="mt-1 text-[12.5px] text-muted">{n ? `until it ${n.k}` : ""}</p>
      <Link
        href="/app/stocks/market"
        className="mt-3 inline-block text-[12.5px] text-leaf underline underline-offset-2"
      >
        Stock market →
      </Link>
    </Tool>
  );
}

function Venues({ d }: { d: D }) {
  const v = (d.sm?.venues ?? []).slice(0, 6);
  const top = v[0]?.volume || 1;
  return (
    <Tool title="Where stocks trade" hint="24h volume by venue">
      <ul className="space-y-2">
        {v.map((x, k) => (
          <li key={x.id} className="text-[12.5px]">
            <span className="flex justify-between">
              <span className="text-text">{x.id}</span>
              <span className="font-mono text-muted">{usd(x.volume)}</span>
            </span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[#1f1f1f]">
              <span
                className="bar-grow block h-full rounded-full bg-leaf/80"
                style={{ width: `${(x.volume / top) * 100}%`, animationDelay: `${k * 0.06}s` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </Tool>
  );
}

function FindStock({ d }: { d: D }) {
  const [q, setQ] = useState("");
  const s = (d.sm?.stocks ?? [])
    .filter(
      (x) =>
        !q ||
        (x.symbol ?? "").toLowerCase().includes(q.toLowerCase()) ||
        (x.name ?? "").toLowerCase().includes(q.toLowerCase()),
    )
    .slice(0, 6);
  return (
    <Tool title="Find a stock token" hint="by ticker or name">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="NVDA, Tesla…"
        aria-label="Find a stock token"
        className="h-10 w-full rounded-xl border border-line bg-[#090909] px-3 font-mono text-[13px] text-text outline-none focus:border-ui/60"
      />
      <div className="mt-2">
        <Rows
          rows={s.map((x) => ({
            k: <Tok token={x.token} symbol={x.symbol} stock />,
            v: x.price ? `$${x.price.toFixed(2)}` : "—",
            href: `/app/trade/terminal?token=${x.token}`,
          }))}
        />
      </div>
    </Tool>
  );
}

function YieldCalc({ d }: { d: D }) {
  const rows = usable(d);
  const [pick, setPick] = useState(0);
  const [amt, setAmt] = useState(1000);
  const r = rows[Math.min(pick, Math.max(0, rows.length - 1))];
  const apr = r ? (aprOf(r) ?? 0) : 0;
  return (
    <Tool title="What a pool paid" hint="last 30 days, not a promise">
      <div className="flex flex-wrap gap-1">
        {rows.slice(0, 5).map((x, k) => (
          <button
            key={x.pair}
            type="button"
            onClick={() => setPick(k)}
            aria-pressed={pick === k}
            className={cx(
              "flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2 text-[12px]",
              pick === k ? "border-leaf text-text" : "border-line text-muted hover:text-text",
            )}
          >
            <TokenAvatar address={x.token} symbol={x.symbol} size={16} />
            {x.symbol}
          </button>
        ))}
      </div>
      <label className="mt-3 block text-[12px] text-muted">
        <span className="flex justify-between">
          If you had put in <span className="font-mono text-text">{usd(amt)}</span>
        </span>
        <input
          type="range"
          min={100}
          max={20000}
          step={100}
          value={amt}
          onChange={(e) => setAmt(Number(e.target.value))}
          className="mt-1.5 w-full accent-[var(--ui)]"
          aria-label="Amount"
        />
      </label>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
        {(
          [
            ["a day", (amt * apr) / 365],
            ["30 days", (amt * apr * 30) / 365],
            ["a year", amt * apr],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-xl bg-[#090909] py-2">
            <dd className="font-mono text-[15px] text-leaf">{usd(v)}</dd>
            <dt className="text-[12px] text-muted">{k}</dt>
          </div>
        ))}
      </dl>
    </Tool>
  );
}

function Steady({ d }: { d: D }) {
  const rows = [...(d.earn?.rows ?? [])]
    .filter((r) => r.days)
    .sort((a, b) => b.days!.paid - a.days!.paid)
    .slice(0, 5);
  return (
    <Tool title="Steadiest pools" hint="days that paid, of 30">
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.pair}>
            <Link href="/app/account/pools" className="block rounded-lg px-1 py-0.5 hover:bg-leaf/[0.05]">
              <span className="flex items-center gap-2 text-[13px]">
                <Tok token={r.token} symbol={r.symbol} />
                <span className="ml-auto font-mono text-[12px] text-text">{`${r.days!.paid}/${r.days!.n}`}</span>
              </span>
              <span className="mt-1 flex gap-[2px]">
                {Array.from({ length: r.days!.n }, (_, k) => (
                  <i
                    key={k}
                    className={cx(
                      "h-2 flex-1 rounded-[1px]",
                      k < r.days!.paid ? "bg-leaf/80" : "bg-[#242424]",
                    )}
                  />
                ))}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Tool>
  );
}

type GuardR = {
  verdict?: "allow" | "deny";
  symbol?: string | null;
  score?: { total: number };
  rules?: { name: string; ok: boolean; detail: string }[];
  error?: string;
};
function GuardRun() {
  const [token, setToken] = useState("");
  const [amt, setAmt] = useState("100");
  const [r, setR] = useState<GuardR | null>(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(token.trim())) return setR({ error: "Paste a token address." });
    setBusy(true);
    setR(null);
    fetch(
      `/api/guard?token=${token.trim()}&side=buy&pay=USDG&amount=${encodeURIComponent(amt)}&minScore=60&maxImpact=0.02`,
    )
      .then((x) => x.json() as Promise<GuardR>)
      .then(setR)
      .catch(() => setR({ error: "No answer." }))
      .finally(() => setBusy(false));
  };
  return (
    <Tool title="Ask the guard" hint="may an agent make this trade?">
      <form onSubmit={(e) => (e.preventDefault(), run())} className="space-y-2 lg:flex lg:items-center lg:gap-2 lg:space-y-0">
        <input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Token 0x…"
          spellCheck={false}
          aria-label="Token for the guard"
          className="h-10 w-full rounded-xl border border-line bg-[#090909] px-3 font-mono text-[12.5px] text-text outline-none focus:border-ui/60 lg:flex-1"
        />
        <div className="flex gap-2 lg:shrink-0">
          <input
            value={amt}
            onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, ""))}
            aria-label="USDG to spend"
            className="h-10 w-24 rounded-xl border border-line bg-[#090909] px-3 text-right tabular-nums text-[13px] text-text outline-none focus:border-ui/60"
          />
          <span className="self-center text-[12px] text-muted">USDG</span>
          <button
            type="submit"
            disabled={busy}
            className="ml-auto h-10 rounded-xl bg-ui px-4 text-[13px] font-semibold text-[#0b0b0b] disabled:opacity-60"
          >
            {busy ? "…" : "Run the gate"}
          </button>
        </div>
      </form>
      {r?.error && <p className="mt-2 text-[12.5px] text-flesh">{r.error}</p>}
      {r?.verdict && (
        <div className="ov-page ov-page-next mt-3">
          <p
            className={cx("font-mono text-[15px]", r.verdict === "allow" ? "text-leaf" : "text-flesh")}
          >{`${r.verdict === "allow" ? "✓ allow" : "✕ deny"} · ${r.symbol ?? "token"} · score ${r.score?.total ?? "—"}`}</p>
          <ul className="mt-1.5 space-y-0.5 text-[12px]">
            {(r.rules ?? []).slice(0, 6).map((x) => (
              <li
                key={x.name}
                className={x.ok ? "text-muted" : "text-flesh"}
              >{`${x.ok ? "✓" : "✕"} ${x.name}`}</li>
            ))}
          </ul>
        </div>
      )}
    </Tool>
  );
}

function Decisions({ d }: { d: D }) {
  const e = d.mand?.entries ?? [];
  const tape = [...e].reverse().slice(-40);
  return (
    <Tool title="The contract decided" hint="Break it runs, newest last">
      <p className="break-all font-mono text-[18px] leading-tight tracking-[0.14em]">
        {tape.map((x) => (
          <span key={x.id} className={x.traded ? "text-leaf" : x.frozen ? "text-[#8f3341]" : "text-flesh"}>
            {x.traded ? "▮" : x.frozen ? "#" : "×"}
          </span>
        ))}
      </p>
      <div className="mt-3">
        <Rows
          rows={e
            .slice(0, 4)
            .map((x) => ({
              k: x.traded ? "traded inside the rules" : `stopped by ${x.rule}`,
              v: `#${Number(x.block).toLocaleString("en")}`,
              tone: x.traded ? "up" : "down",
              href: "/app/agents/log",
            }))}
        />
      </div>
    </Tool>
  );
}

function Gates({ d }: { d: D }) {
  const stops = new Map<string, number>();
  for (const x of d.mand?.entries ?? []) if (!x.traded) stops.set(x.rule, (stops.get(x.rule) ?? 0) + 1);
  const RULES: [string, string][] = [
    ["Assets", "only what the owner listed"],
    ["Size", "a cap on every trade"],
    ["Budget", "a cap per day"],
    ["Price", "slippage and pool fee limits"],
    ["Window", "trading hours"],
  ];
  return (
    <Tool title="Five gates per trade" hint="and what each has stopped">
      <ol className="space-y-1.5">
        {RULES.map(([k, line], i) => (
          <li key={k} className="flex items-center gap-3 rounded-lg bg-[#090909] px-3 py-2 text-[12.5px]">
            <span className="font-mono text-[12px] text-[#9b86e4]">{`0${i + 1}`}</span>
            <span className="text-text">{k}</span>
            <span className="truncate text-muted">{line}</span>
            <span className={cx("ml-auto font-mono", stops.get(k) ? "text-flesh" : "text-muted")}>
              {stops.get(k) ?? 0}
            </span>
          </li>
        ))}
      </ol>
    </Tool>
  );
}

function Markets({ d }: { d: D }) {
  const ms = d.pred?.markets ?? [];
  return (
    <Tool title="Markets" hint="stake YES or NO in USDG">
      {!ms.length && <p className="text-[12.5px] text-muted">No market open right now.</p>}
      <ul className="space-y-2">
        {ms.slice(0, 4).map((m) => {
          const y = Number(m.yesPot) / 1e6,
            n = Number(m.noPot) / 1e6,
            pot = y + n;
          return (
            <li key={m.id} className="rounded-xl bg-[#090909] p-3">
              <p className="text-[13px] text-text">{`#${m.id} · ${m.kind === "survival" ? "does the pool keep its liquidity" : "price line"} · ${m.state}`}</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Link
                  href="/app/predict"
                  className="rounded-lg border border-leaf/30 bg-leaf/10 py-1.5 text-center text-[13px] font-semibold text-leaf hover:bg-leaf/20"
                >{`Yes ${pot ? Math.round((y / pot) * 100) : 50}%`}</Link>
                <Link
                  href="/app/predict"
                  className="rounded-lg border border-flesh/30 bg-flesh/10 py-1.5 text-center text-[13px] font-semibold text-flesh hover:bg-flesh/20"
                >{`No ${pot ? Math.round((n / pot) * 100) : 50}%`}</Link>
              </div>
            </li>
          );
        })}
      </ul>
    </Tool>
  );
}

function Settle() {
  const STEPS = [
    "Someone opens a market on a real pool",
    "Stakes go in, YES or NO, in USDG",
    "During the watch, anyone records the reserve",
    "After it, the chain decides; winners claim",
  ];
  return (
    <Tool title="How it settles" hint="no oracle, no vote">
      <ol className="space-y-2">
        {STEPS.map((s, i) => (
          <li key={s} className="flex gap-3 text-[13px]">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-leaf/50 font-mono text-[12px] text-leaf">
              {i + 1}
            </span>
            <span className="text-text">{s}</span>
          </li>
        ))}
      </ol>
    </Tool>
  );
}

function Pots({ d }: { d: D }) {
  const ms = d.pred?.markets ?? [];
  const tot = ms.reduce((a, m) => a + (Number(m.yesPot) + Number(m.noPot)) / 1e6, 0);
  return (
    <Tool title="On CorbelPredict" hint="read from the contract">
      <dl className="grid grid-cols-2 gap-2">
        {(
          [
            ["Markets", String(d.pred?.count ?? "—")],
            ["Open", String(ms.filter((m) => m.state === "open").length)],
            ["In the pots", usd(tot)],
            ["Fee", `${1}% of the losing pot`],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-xl bg-[#090909] px-3 py-2.5">
            <dt className="text-[12px] text-muted">{k}</dt>
            <dd className="font-mono text-[16px] text-text">{v}</dd>
          </div>
        ))}
      </dl>
    </Tool>
  );
}

function AskModel() {
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <Tool title="Ask a model" hint="sign in with your wallet">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          router.push(`/app/ai/chat${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
        }}
        className="lg:flex lg:items-stretch lg:gap-3"
      >
        <textarea
          value={q}
          onChange={(e) => setQ(e.target.value)}
          rows={2}
          placeholder="Explain a token's sell tax in one line…"
          aria-label="Your question"
          className="w-full resize-none rounded-xl border border-line bg-[#090909] p-3 text-[13px] text-text outline-none focus:border-[var(--ai)]"
        />
        <button
          type="submit"
          className="mt-2 h-10 w-full rounded-xl bg-[var(--ai)] px-6 text-[13px] font-semibold text-[#1a0b03] lg:mt-0 lg:h-auto lg:w-auto lg:shrink-0"
        >
          Open the chat →
        </button>
      </form>
    </Tool>
  );
}

function CheapModels({ d }: { d: D }) {
  const rows = (d.models?.rows ?? [])
    .filter((r) => (r.pin ?? 0) > 0 && r.kind === "text")
    .sort((a, b) => (a.pin ?? 0) - (b.pin ?? 0))
    .slice(0, 6);
  return (
    <Tool title="Cheapest text models" hint="$ per million tokens, in / out">
      <Rows
        rows={rows.map((r) => ({
          k: <span className="truncate">{r.name}</span>,
          v: `$${(r.pin ?? 0).toFixed(2)} / $${(r.pout ?? 0).toFixed(2)}`,
          href: "/app/ai/models",
        }))}
      />
    </Tool>
  );
}

type Gpu = { name: string; vram: number; secure: number | null; community: number | null };
function GpuFit() {
  const [b, setB] = useState(70);
  const [gpus, setGpus] = useState<Gpu[] | null>(null);
  useEffect(() => {
    let off = false;
    void get<{ rows?: Gpu[] }>("/api/compute?what=gpus").then((j) => !off && setGpus(j?.rows ?? []));
    return () => {
      off = true;
    };
  }, []);
  const need = Math.ceil(b * 2 * 1.2);
  const fit = (gpus ?? [])
    .filter((g) => g.vram >= need)
    .sort(
      (x, y) => Math.min(x.community ?? 1e9, x.secure ?? 1e9) - Math.min(y.community ?? 1e9, y.secure ?? 1e9),
    )
    .slice(0, 3);
  return (
    <Tool title="Which GPU fits" hint="FP16 weights plus headroom">
      <label className="block text-[12px] text-muted">
        <span className="flex justify-between">
          Model size <span className="font-mono text-[var(--ai)]">{`${b}B · ${need} GB`}</span>
        </span>
        <input
          type="range"
          min={1}
          max={200}
          value={b}
          onChange={(e) => setB(Number(e.target.value))}
          className="mt-1.5 w-full accent-[var(--ai)]"
          aria-label="Model size in billions"
        />
      </label>
      <ul className="mt-2 space-y-1.5">
        {fit.map((g) => (
          <li key={g.name} className="flex justify-between rounded-lg bg-[#090909] px-3 py-2 text-[12.5px]">
            <span className="text-text">{`${g.name} · ${g.vram} GB`}</span>
            <span className="font-mono text-[var(--ai)]">{`$${Math.min(g.community ?? 1e9, g.secure ?? 1e9).toFixed(2)}/h`}</span>
          </li>
        ))}
        {gpus && !fit.length && (
          <li className="text-[12.5px] text-muted">No single GPU holds it; split across several.</li>
        )}
      </ul>
    </Tool>
  );
}

/* ───────────────────────────── Check · the launches at a glance ───────────────────────────── */

const ago = (ms: number) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  return s < 90 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
/** Who to avoid, folded: the same flag twice is one row with a count. */
function foldFlags(b: Brief | null) {
  const m = new Map<string, NonNullable<Brief["flags"]>[number] & { n: number }>();
  for (const f of b?.flags ?? []) {
    const k = `${f.kind}|${f.title}`, had = m.get(k);
    if (had) had.n++;
    else m.set(k, { ...f, n: 1 });
  }
  return [...m.values()];
}

function CheckDeck({ d }: { d: D }) {
  const b = d.brief, c = b?.counts;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  const pads = [...(b?.byPad ?? [])].sort((x, y) => y.day - x.day);
  const padSum = pads.reduce((a, p) => a + p.day, 0) || 1;
  const PAD_TONE = ["#6fe7a8", "#4fc48a", "#3a9a6c", "#8d9aa6", "#5f6b74", "#3c4449", "#2c3236"];
  const flags = foldFlags(b);
  const kinds = flags.reduce<Record<string, number>>((a, f) => ((a[f.kind] = (a[f.kind] ?? 0) + f.n), a), {});
  const [pad, setPad] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  if (!b?.counts) return <Wait h={420} what="Reading the launches" />;
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-12 [&>*]:min-w-0">
      {/* B · where they came from: each launchpad opens in place */}
      <section className="ov-pop flex flex-col rounded-2xl border border-[#242424] bg-[#101110] p-5 lg:col-span-7">
        <p className="flex items-baseline justify-between gap-3">
          <span className="flex items-center gap-2 text-[14px] font-semibold text-text">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-leaf" />
            Where they came from
          </span>
          <span className="font-mono text-[11.5px] text-muted">{`${n0(c!.day)} launches · 24h · last hour`}</span>
        </p>
        {/* the day split by launchpad: one bar, a gap between parts */}
        <div className="mt-4 flex h-2 gap-[3px]">
          {pads.map((p, i) => (
            <button key={p.name} type="button" onClick={() => setPad(pad === p.name ? null : p.name)} title={`${p.name}: ${n0(p.day)}`} aria-label={`${p.name}: ${n0(p.day)}`} className="bar-grow h-full rounded-[2px] transition-opacity hover:opacity-100" style={{ width: `${Math.max(0.6, (p.day / padSum) * 100)}%`, background: PAD_TONE[i] ?? "#2c3236", opacity: pad && pad !== p.name ? 0.35 : 1, animationDelay: `${i * 60}ms` }} />
          ))}
        </div>
        <ul className="mt-3 flex flex-1 flex-col">
          {pads.map((p, i) => {
            const open = pad === p.name;
            const tone = PAD_TONE[i] ?? "#2c3236";
            const near = (b.near ?? []).filter((x) => x.pad === p.name).slice(0, 3);
            const bad = flags.filter((f) => (f.note ?? "").includes(` on ${p.name}`)).slice(0, 3);
            return (
              <li key={p.name} className={cx("flex flex-col justify-center border-b border-[#1a1a1a] last:border-b-0", !pad && "flex-1")}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setPad(open ? null : p.name)}
                  className={cx("group relative grid w-full grid-cols-[minmax(0,1fr)_3.6rem_2.8rem_1rem] items-center gap-3 py-2.5 pl-4 pr-2 text-left transition-colors sm:grid-cols-[minmax(7rem,10rem)_minmax(0,1fr)_4rem_3rem_3rem_1rem]", open ? "bg-[#141614]" : "hover:bg-[#131413]")}
                >
                  <span aria-hidden className={cx("absolute inset-y-1.5 left-0 w-[2px] rounded-full transition-opacity", open ? "opacity-100" : "opacity-0 group-hover:opacity-100")} style={{ background: tone }} />
                  <span className="truncate text-[13.5px] text-[#e2e5e3]">{p.name}</span>
                  <span className="hidden sm:block">
                    <LineBar share={p.day / (pads[0]?.day || 1)} lines={5} height={12} delay={i * 60} />
                  </span>
                  <span className="text-right font-mono text-[14px] tabular-nums text-text">{n0(p.day)}</span>
                  <span className="hidden text-right font-mono text-[12px] tabular-nums text-muted sm:block">{`${((p.day / padSum) * 100).toFixed(0)}%`}</span>
                  <span className={cx("text-right font-mono text-[12px] tabular-nums", p.hour > 0 ? "text-leaf" : "text-muted")}>{`+${n0(p.hour)}`}</span>
                  <span aria-hidden className={cx("text-right font-mono text-[12px] text-muted transition-transform duration-300", open ? "rotate-90 text-leaf" : "group-hover:translate-x-0.5 group-hover:text-text")}>›</span>
                </button>
                {open && (
                  <div className="ov-open grid gap-3 px-4 pb-4 pt-1 sm:grid-cols-3">
                    <div className="rounded-xl border border-[#1f221f] bg-[#0c0d0c] p-3">
                      <p className="text-[11px] uppercase tracking-[0.08em] text-muted">Share of the day</p>
                      <p className="mt-1 font-mono text-[22px] tabular-nums" style={{ color: tone }}>{`${((p.day / padSum) * 100).toFixed(1)}%`}</p>
                      <p className="mt-1 font-mono text-[11.5px] text-muted">{`#${i + 1} of ${pads.length} · ${n0(p.hour)} this hour`}</p>
                    </div>
                    <div className="rounded-xl border border-[#1f221f] bg-[#0c0d0c] p-3">
                      <p className="text-[11px] uppercase tracking-[0.08em] text-muted">Close to graduating</p>
                      {near.length ? (
                        <ul className="mt-1.5 space-y-1">
                          {near.map((x) => (
                            <li key={x.token}>
                              <Link href={`/app/trust/check?q=${x.token}`} className="flex justify-between font-mono text-[12.5px] text-text hover:text-leaf">
                                <span className="truncate">{x.symbol ?? `${x.token.slice(0, 6)}…`}</span>
                                <span className="text-leaf">{`${Math.round(x.sold * 100)}%`}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-[12.5px] text-muted">None from here today.</p>
                      )}
                    </div>
                    <div className="rounded-xl border border-[#1f221f] bg-[#0c0d0c] p-3">
                      <p className="text-[11px] uppercase tracking-[0.08em] text-muted">Flagged from here</p>
                      {bad.length ? (
                        <ul className="mt-1.5 space-y-1">
                          {bad.map((f, k) => (
                            <li key={k}>
                              <Link href={f.token ? `/app/trust/check?q=${f.token}` : "/app/trust/radar"} className="block truncate text-[12.5px] text-[#e3b341] hover:text-text">
                                {f.title}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-[12.5px] text-muted">Nothing flagged today.</p>
                      )}
                      <Link href="/app/trust/launches" className="mt-2 inline-block font-mono text-[11.5px] text-leaf hover:text-text">
                        Launch analytics →
                      </Link>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
          {!pads.length && <li className="py-2 text-[12.5px] text-muted">No launchpad counted yet.</li>}
        </ul>
      </section>

      {/* C · who to avoid: the kinds filter the list */}
      <section className="ov-pop flex flex-col rounded-2xl border border-[#242424] bg-[#101110] p-5 lg:col-span-5" style={{ animationDelay: "60ms" }}>
        <p className="flex items-baseline justify-between gap-3">
          <span className="flex items-center gap-2 text-[14px] font-semibold text-text">
            <span className="h-1.5 w-1.5 rounded-full bg-flesh" />
            Who to avoid
          </span>
          <span className="font-mono text-[11.5px] text-muted">{`${n0(flags.reduce((a, f) => a + f.n, 0))} flagged · 24h`}</span>
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by kind">
          {Object.entries(kinds).map(([k, n]) => {
            const red = k === "drained" || k === "lookalike";
            const on = kind === k;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => setKind(on ? null : k)}
                className={cx(
                  "rounded-md border px-2 py-1 font-mono text-[11.5px] transition-colors",
                  red ? (on ? "border-flesh bg-flesh/20 text-flesh" : "border-flesh/30 bg-flesh/[0.06] text-flesh hover:border-flesh/70") : on ? "border-[#e3b341] bg-[#e3b341]/20 text-[#e3b341]" : "border-[#e3b341]/30 bg-[#e3b341]/[0.06] text-[#e3b341] hover:border-[#e3b341]/70",
                )}
              >
                {`${FLAG_TAG[k] ?? k} ${n}`}
              </button>
            );
          })}
          {!flags.length && <span className="text-[12.5px] text-muted">Nothing out of line in the last day.</span>}
        </div>
        <ul className="mt-3 flex-1">
          {flags
            .filter((x) => !kind || x.kind === kind)
            .slice(0, 7)
            .map((x, k) => {
              const red = x.kind === "drained" || x.kind === "lookalike";
              return (
                <li key={k} className="border-b border-[#1a1a1a] last:border-b-0">
                  <Link href={x.token ? `/app/trust/check?q=${x.token}` : "/app/trust/radar"} className="group relative flex items-center gap-3 py-2.5 pl-4 pr-2 transition-colors hover:bg-[#131413]">
                    <span aria-hidden className={cx("absolute inset-y-1.5 left-0 w-[2px] rounded-full opacity-0 transition-opacity group-hover:opacity-100", red ? "bg-flesh" : "bg-[#e3b341]")} />
                    <span className={cx("shrink-0 rounded px-1.5 py-0.5 font-mono text-[10.5px]", red ? "bg-flesh/10 text-flesh" : "bg-[#e3b341]/10 text-[#e3b341]")}>{FLAG_TAG[x.kind] ?? x.kind}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13.5px] text-text">{x.title}</span>
                        {x.n > 1 && <span className="shrink-0 rounded bg-[#1d1d1d] px-1 font-mono text-[10.5px] text-muted">{`×${x.n}`}</span>}
                      </span>
                      {x.note && <span className="block truncate text-[11.5px] text-muted">{x.note}</span>}
                    </span>
                    <span className="shrink-0 font-mono text-[11.5px] text-leaf opacity-0 transition-[opacity,transform] group-hover:translate-x-0.5 group-hover:opacity-100">Check →</span>
                  </Link>
                </li>
              );
            })}
        </ul>
      </section>

      {/* D · the day as a system: chain → launchpads → what became of them */}
      <section className="ov-pop rounded-2xl border border-[#242424] bg-[#0b0c0b] p-5 lg:col-span-12" style={{ animationDelay: "180ms" }}>
        <p className="flex items-center justify-between gap-3 font-mono text-[11.5px] text-muted">
          <span className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-leaf" />
            {`launch map · last 24h${b.at ? ` · ${ago(b.at)}` : ""}`}
          </span>
          <span>log scale · read from every pool</span>
        </p>
        <div className="mt-4">
          <LaunchMap day={c!.day} hour={c!.hour} pads={pads} onCurve={b.onCurve ?? 0} near={b.near ?? []} drained={c!.drained ?? 0} flagKinds={Object.entries(kinds).map(([k, n]) => ({ k: FLAG_TAG[k] ?? k, n }))} />
        </div>
      </section>
    </div>
  );
}

type Cell = [React.ReactNode, string];
function Board({ id, d }: { id: string; d: D }) {
  // spans per cell on wide screens; every row adds up to 12 so nothing is left empty
  const sets: Record<string, Cell[]> = {
    check: [
      // the live launches and the token check as one block
      [<CheckLive key="l" brief={d.brief} after={<QuickCheck bare />} />, "lg:col-span-12"],
    ],
    trade: [
      [<TradeLive key="l" trend={d.trend} />, "lg:col-span-12"],
      [<QuickQuote key="a" />, "lg:col-span-5"],
      [<Watch key="d" d={d} />, "lg:col-span-7"],
    ],
    stocks: [
      [<StockMovers key="a" d={d} />, "lg:col-span-5 lg:row-span-2"],
      [<MarketClock key="b" />, "lg:col-span-7"],
      [<Venues key="c" d={d} />, "lg:col-span-4"],
      [<FindStock key="d" d={d} />, "lg:col-span-3"],
    ],
    earn: [
      [<YieldCalc key="a" d={d} />, "lg:col-span-5"],
      [<Steady key="b" d={d} />, "lg:col-span-7"],
    ],
    agents: [
      [<Decisions key="b" d={d} />, "lg:col-span-7"],
      [<Gates key="c" d={d} />, "lg:col-span-5"],
      [<GuardRun key="a" />, "lg:col-span-12"],
    ],
    predict: [
      [<Pots key="b" d={d} />, "lg:col-span-5"],
      [<Settle key="c" />, "lg:col-span-7"],
      [<Markets key="a" d={d} />, "lg:col-span-12"],
    ],
    ai: [
      [<AskModel key="a" />, "lg:col-span-12"],
      [<CheapModels key="b" d={d} />, "lg:col-span-6"],
      [<GpuFit key="c" />, "lg:col-span-6"],
    ],
  };
  const s = sets[id] ?? [];
  return (
    <div key={id} className="ov-board grid grid-flow-row-dense grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-12">
      {s.map(([node, span], k) => (
        <div key={k} className={cx("grid min-w-0 grid-cols-1 [&>*]:h-full [&>*]:min-w-0", span)}>
          {node}
        </div>
      ))}
    </div>
  );
}

export function Overview() {
  const d = useData();
  const [page, setPage] = useState(0);
  return (
    <div className="space-y-6">
      <Stage d={d} />
      <AwayDigest trend={d.trend as Parameters<typeof AwayDigest>[0]["trend"]} />
      <Deck d={d} i={page} setI={setPage} />
      <Board id={PAGES[page]!.id} d={d} />
      <p className="text-center text-[13px] text-muted">
        Everything else lives in the menu on the left, or{" "}
        <Link href="/app/tools" className="text-leaf underline underline-offset-2">
          every tool on one screen
        </Link>
        .
      </p>
    </div>
  );
}
