"use client";

/**
 * App · Overview, the live layer under the stage. What each block takes, as mechanics, from the overviews traders use:
 *  - PulseStrip: the chain's numbers as one strip of tiles that count up, each with the share that explains it
 *    (a stats page of a perps exchange);
 *  - LiveBoard: the market in three live columns, new pools, curves close to graduating, the busiest tokens, each row
 *    with its risk flags and one tap to trade (the three-column pulse of the terminals, the trending home of a
 *    multi-chain terminal); a row that just arrived slides in and glows;
 *  - FlowBoard: where the money moved, the largest swaps as they land with what the wallet is, the chain's own events
 *    (launches, drains) as a log, and the day's movers both ways (smart-money and entity dashboards, a social feed).
 * Every figure is read from the same APIs the tools use; what is not read yet shows a dash, never a made-up number.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cx } from "@corbel/ui";
import { blockTone } from "@corbel/config";
import { TokenAvatar } from "./TokenAvatar";

type Trend = { swaps?: number; rows?: { token: string; symbol: string | null; volume: number; change?: number | null; swaps: number; buys?: number; liquidity?: number | null; created?: number | null; pad?: string | null; doubt?: string | null }[] };
type Brief = { counts?: { day: number; hour: number; pads?: number }; near?: { token: string; symbol: string | null; pad: string; sold: number }[]; flags?: { kind: string; token?: string }[] };
type SM = { totals?: { volume: number; stocks: number; venues: number }; breadth?: { up: number; down: number; flat: number } };
type Mand = { totals?: { runs: number; traded: number; stopped: number } | null };
type Models = { rows?: { avail?: boolean }[] };
type Radar = { head?: number; bps?: number; pools?: number; rows?: { pool: string; token: string; symbol: string | null; name?: string | null; block: number; launcher?: string | null; launches?: number; dead?: unknown; launchpad?: string | null; hooked?: boolean }[] };
type Pulse = { head?: number; counts?: { launches: number; launches24h: number; pools: number; drained: number; checked: number }; events?: { kind: string; token: string; symbol: string | null; pad: string | null; block: number }[] };
type Whale = { token: string; t: number; side: "buy" | "sell"; usd: number; symbol: string; who: string; tx: string; tags?: string[]; after5?: number | null };

const get = <T,>(u: string) =>
  fetch(u)
    .then((r) => (r.status === 200 ? (r.json() as Promise<T>) : null))
    .catch(() => null);
const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const n0 = (v: number) => Math.round(v).toLocaleString("en");
const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
const ago = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`);
const trade = (t: string) => `/app/trade/terminal?token=${t}`;
const check = (t: string) => `/app/trust/check?q=${t}`;

/** Asks a feed now and again every `ms` while the tab is visible. */
function useFeed<T>(url: string, ms: number): T | null {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    let off = false;
    const run = () => {
      if (document.visibilityState !== "visible") return;
      void get<T>(url).then((j) => !off && j && setV(j));
    };
    run();
    const t = setInterval(run, ms);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, [url, ms]);
  return v;
}

/** A number that counts up to its new value (still under reduced motion). */
function useCount(target: number | null, ms = 900): number | null {
  const [v, setV] = useState<number | null>(target);
  const from = useRef<number>(0);
  useEffect(() => {
    if (target == null) return;
    const still = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const a = from.current, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = still ? 1 : Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** Remembers which keys it has seen, so a row that arrives later can glow once. */
function useFresh(keys: string[]) {
  const sig = keys.join("|");
  const [st, setSt] = useState<{ seen: Set<string> | null; fresh: Set<string> }>({ seen: null, fresh: new Set() });
  useEffect(() => {
    const list = sig ? sig.split("|") : [];
    void Promise.resolve().then(() =>
      setSt((prev) => (prev.seen ? { seen: new Set([...prev.seen, ...list]), fresh: new Set(list.filter((k) => !prev.seen!.has(k))) } : { seen: new Set(list), fresh: new Set() })),
    );
  }, [sig]);
  return st.fresh;
}

/* ───────────────────────────── the strip ───────────────────────────── */

function Tile({ k, value, fmt, sub, tone, share, i }: { k: string; value: number | null; fmt: (v: number) => string; sub: string; tone: string; share?: { a: number; b: number; la: string; lb: string } | null; i: number }) {
  const v = useCount(value);
  return (
    <div className="ovl-tile relative min-w-0 overflow-hidden px-5 pb-4 pt-4" style={{ ["--t" as string]: tone, animationDelay: `${i * 45}ms` }}>
      <span aria-hidden className="absolute inset-x-5 top-0 h-[2px] rounded-b" style={{ background: tone, opacity: 0.7 }} />
      <p className="flex items-center gap-1.5 text-[12px] text-muted">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: tone }} />
        {k}
      </p>
      <p className="mt-1.5 truncate font-mono text-[22px] leading-none tabular-nums text-text">{v == null ? <span className="text-muted">···</span> : fmt(v)}</p>
      <p className="mt-1 truncate text-[12px] text-muted">{sub}</p>
      {share && share.a + share.b > 0 && (
        <div className="mt-2.5">
          <div className="flex h-1.5 overflow-hidden rounded-full bg-[#1d1d1d]">
            <span className="bar-grow h-full" style={{ width: `${(share.a / (share.a + share.b)) * 100}%`, background: tone }} />
          </div>
          <p className="mt-1 flex justify-between font-mono text-[11.5px] text-muted">
            <span>{share.la}</span>
            <span>{share.lb}</span>
          </p>
        </div>
      )}
    </div>
  );
}

export function PulseStrip({ trend, brief, sm, mand, models }: { trend: Trend | null; brief: Brief | null; sm: SM | null; mand: Mand | null; models: Models | null }) {
  const pulse = useFeed<Pulse>("/api/pulse", 15_000);
  const rows = trend?.rows ?? [];
  const vol = rows.length ? rows.reduce((a, r) => a + r.volume, 0) : null;
  const swaps = rows.reduce((a, r) => a + r.swaps, 0), buys = rows.reduce((a, r) => a + (r.buys ?? 0), 0);
  const c = pulse?.counts, br = sm?.breadth, t = mand?.totals;
  const open = models?.rows ? models.rows.filter((r) => r.avail).length : null;
  const tiles = [
    { k: "Swaps, 30h", value: trend?.swaps ?? null, fmt: n0, sub: "every pool on the chain", tone: blockTone("trade") ?? "#2fbf72", share: swaps ? { a: buys, b: swaps - buys, la: `${Math.round((buys / swaps) * 100)}% buys`, lb: `${Math.round(((swaps - buys) / swaps) * 100)}% sells` } : null },
    { k: "Volume, 30h", value: vol, fmt: usd, sub: `across the ${rows.length || "—"} busiest tokens`, tone: blockTone("trade") ?? "#2fbf72" },
    { k: "Launches, 24h", value: brief?.counts?.day ?? null, fmt: n0, sub: brief?.counts ? `${brief.counts.hour} this hour, ${brief.counts.pads ?? "—"} launchpads` : "read by the launch agent", tone: blockTone("check") ?? "#6fe7a8" },
    { k: "Pools drained", value: c?.drained ?? null, fmt: n0, sub: c ? `of ${n0(c.pools)} pools indexed` : "liquidity pulled out", tone: "#ff4d6a", share: c ? { a: c.drained, b: c.pools - c.drained, la: `${((c.drained / Math.max(1, c.pools)) * 100).toFixed(1)}% drained`, lb: "still standing" } : null },
    { k: "Tokens checked", value: c?.checked ?? null, fmt: n0, sub: "by the seven checks, all time", tone: blockTone("check") ?? "#6fe7a8" },
    { k: "Stock tokens, today", value: sm?.totals?.volume ?? null, fmt: usd, sub: sm?.totals ? `${sm.totals.stocks} tokens on ${sm.totals.venues} venues` : "volume of stock tokens", tone: blockTone("stocks") ?? "#d946ef", share: br ? { a: br.up, b: br.down + br.flat, la: `${br.up} rising`, lb: `${br.down} falling` } : null },
    { k: "Agent decisions", value: t?.runs ?? null, fmt: n0, sub: "made by the mandate contract", tone: blockTone("agents") ?? "#9b86e4", share: t && t.runs ? { a: t.traded, b: t.stopped, la: `${t.traded} traded`, lb: `${t.stopped} refused` } : null },
    { k: "AI models open", value: open, fmt: n0, sub: models?.rows ? `of ${models.rows.length} priced live` : "open in the chat", tone: "var(--ai)" },
  ];
  return (
    <section aria-label="The chain in numbers" className="ovl-strip grid grid-cols-2 overflow-hidden rounded-2xl border border-[#222] bg-[linear-gradient(180deg,#111,#0c0c0c)] md:grid-cols-4 2xl:grid-cols-8">
      {tiles.map((x, i) => (
        <Tile key={x.k} i={i} {...x} />
      ))}
    </section>
  );
}

/* ───────────────────────────── the live panels: one panel per page, columns split by hairlines ───────────────────────────── */

const Col = ({ title, hint, tone, live, href, cta, right, children }: { title: string; hint: string; tone: string; live?: boolean; href?: string; cta?: string; right?: React.ReactNode; children: React.ReactNode }) => (
  <div className="flex min-w-0 flex-col" style={{ ["--t" as string]: tone }}>
    <header className="flex items-center gap-2 border-b border-[#1d1d1d] px-4 py-3">
      {live && <span aria-hidden className="ovl-live h-2 w-2 rounded-full" style={{ background: tone }} />}
      <h3 className="text-[14px] font-semibold text-text">{title}</h3>
      <span className="truncate text-[12px] text-muted">{hint}</span>
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {right}
        {href && (
          <Link href={href} className="text-[12px] hover:underline" style={{ color: tone }}>
            {cta}
          </Link>
        )}
      </span>
    </header>
    <ul className="ovl-col flex-1 divide-y divide-[#191919] overflow-y-auto [scrollbar-width:thin]">{children}</ul>
  </div>
);
const Flag = ({ bad, children }: { bad?: boolean; children: React.ReactNode }) => <span className={cx("shrink-0 rounded px-1.5 py-px font-mono text-[11px]", bad ? "bg-flesh/12 text-flesh" : "bg-[#1d1d1d] text-[#b8c2bd]")}>{children}</span>;
const Empty = ({ what }: { what: string }) => <li className="caret px-4 py-6 font-mono text-[12px] text-muted">{what}</li>;
const Panel = ({ label, children, after }: { label: string; children: React.ReactNode; after?: React.ReactNode }) => (
  <section aria-label={label} className="ovl-panel grid overflow-hidden rounded-2xl border border-[#222] bg-[#0f0f0f] lg:grid-cols-3">
    {children}
    {/* one block: what follows the live columns sits inside the same card, under a hairline */}
    {after && <div className="border-t border-[#1d1d1d] lg:col-span-3">{after}</div>}
  </section>
);

function PoolsCol({ brief }: { brief: Brief | null }) {
  const radar = useFeed<Radar>("/api/radar", 8_000);
  const head = radar?.head ?? 0, bps = radar?.bps || 1;
  const fresh = (radar?.rows ?? []).slice(0, 14);
  const freshNew = useFresh(fresh.map((r) => r.pool));
  const flagged = new Set((brief?.flags ?? []).map((f) => f.token?.toLowerCase()).filter(Boolean));
  return (
    <Col title="New pools" hint={radar?.pools ? `${n0(radar.pools)} indexed` : "newest first"} tone={blockTone("check") ?? "#6fe7a8"} live href="/app/trust/radar" cta="Radar →">
      {!radar && <Empty what="Reading the newest pools" />}
      {fresh.map((r, i) => {
        const age = head && r.block ? (head - r.block) / bps : null;
        const serial = (r.launches ?? 0) >= 3, bad = !!r.dead || flagged.has(r.token.toLowerCase());
        return (
          <li key={r.pool} className={cx("ovl-row", freshNew.has(r.pool) && "ovl-new")} style={{ animationDelay: `${i * 30}ms` }}>
            <Link href={check(r.token)} className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-white/[0.02]">
              <TokenAvatar address={r.token} symbol={r.symbol ?? "?"} size={26} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-mono text-[13.5px] text-text">{r.symbol ?? "?"}</span>
                  {age != null && <span className="font-mono text-[11.5px] text-muted">{ago(age)}</span>}
                </span>
                <span className="mt-0.5 flex flex-wrap gap-1">
                  <Flag>{r.launchpad === "direct" ? "Uniswap" : (r.launchpad ?? "pool")}</Flag>
                  {r.hooked && <Flag>hook</Flag>}
                  {serial && <Flag bad>{`creator ×${r.launches}`}</Flag>}
                  {!!r.dead && <Flag bad>drained</Flag>}
                  {!bad && !serial && <Flag>no flags yet</Flag>}
                </span>
              </span>
              <span className="shrink-0 rounded-lg border border-[#262626] px-2 py-1 text-[12px] text-[#c9ccca]">Check</span>
            </Link>
          </li>
        );
      })}
    </Col>
  );
}

/**
 * Curve alerts (roadmap): a bell on a token close to graduating. Kept in this browser: when a watched token passes 80%
 * of its curve, or the chain shows it listed on a pool, a note appears here and, if allowed, a browser notification.
 */
const CURVE_KEY = "corbel.curve.watch";
function useCurveWatch(brief: Brief | null) {
  const [watch, setWatch] = useState<Record<string, number>>({});
  const [note, setNote] = useState<string | null>(null);
  const pulse = useFeed<Pulse>("/api/pulse", 20_000);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(CURVE_KEY) ?? "{}") as Record<string, number>;
      void Promise.resolve().then(() => setWatch(v));
    } catch {
      // storage off: nothing watched
    }
  }, []);
  const save = (v: Record<string, number>) => {
    setWatch(v);
    try {
      localStorage.setItem(CURVE_KEY, JSON.stringify(v));
    } catch {
      // a convenience only
    }
  };
  const say = (t: string) => {
    setNote(t);
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Corbel", { body: t });
    } catch {
      // notifications are optional
    }
  };
  // a watched token past 80%: said once, then remembered as said (stored as 0.8)
  useEffect(() => {
    const hits: string[] = [];
    const next = { ...watch };
    for (const n of brief?.near ?? []) {
      const k = n.token.toLowerCase();
      if (k in watch && watch[k]! < 0.8 && n.sold >= 0.8) {
        hits.push(`${n.symbol ?? "A token"} passed 80% of its curve on ${n.pad}`);
        next[k] = 0.8;
      }
    }
    for (const e of pulse?.events ?? []) {
      const k = e.token.toLowerCase();
      if (e.kind === "listed" && k in watch && watch[k]! < 1) {
        hits.push(`${e.symbol ?? "A token"} reached its pool`);
        next[k] = 1;
      }
    }
    if (hits.length) {
      void Promise.resolve().then(() => {
        save(next);
        say(hits.join(" · "));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the data moves
  }, [brief, pulse]);
  const toggle = (token: string, sold: number) => {
    const k = token.toLowerCase();
    if (k in watch) {
      const { [k]: _gone, ...rest } = watch;
      void _gone;
      save(rest);
      return;
    }
    save({ ...watch, [k]: sold >= 0.8 ? 0.8 : sold });
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
    } catch {
      // optional
    }
  };
  return { watch, toggle, note, clear: () => setNote(null) };
}

function GradCol({ brief }: { brief: Brief | null }) {
  const near = (brief?.near ?? []).slice(0, 10);
  const cw = useCurveWatch(brief);
  return (
    <Col title="Close to graduating" hint="share of the curve sold" tone={blockTone("launch") ?? "#a9c25d"} live href="/app/trust/launches" cta="Launches →">
      {!brief && <Empty what="Reading the launch curves" />}
      {brief && !near.length && <li className="px-4 py-6 text-[13px] text-muted">No curve is close right now.</li>}
      {near.map((n, i) => (
        <li key={n.token} className="ovl-row" style={{ animationDelay: `${i * 30}ms` }}>
          <Link href={trade(n.token)} className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-white/[0.02]">
            <TokenAvatar address={n.token} symbol={n.symbol ?? "?"} size={26} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate font-mono text-[13.5px] text-text">{n.symbol ?? "?"}</span>
                <span className="text-[11.5px] text-muted">{n.pad}</span>
                <span className="ml-auto font-mono text-[12.5px]" style={{ color: "var(--t)" }}>{`${Math.round(n.sold * 100)}%`}</span>
              </span>
              <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-[#1d1d1d]">
                <span className="bar-grow ovl-curve block h-full rounded-full" style={{ width: `${Math.min(100, n.sold * 100)}%`, animationDelay: `${i * 50}ms` }} />
              </span>
            </span>
            <button
              type="button"
              aria-pressed={n.token.toLowerCase() in cw.watch}
              title={n.token.toLowerCase() in cw.watch ? "Stop the curve alert" : "Alert me at 80% of the curve and when it reaches its pool"}
              onClick={(e) => (e.preventDefault(), e.stopPropagation(), cw.toggle(n.token, n.sold))}
              className={cx("grid h-7 w-7 shrink-0 place-items-center rounded-lg border text-[13px] transition-colors", n.token.toLowerCase() in cw.watch ? "border-[#e3b341]/60 text-[#e3b341]" : "border-[#262626] text-muted hover:text-text")}
            >
              {n.token.toLowerCase() in cw.watch ? "●" : "○"}
            </button>
            <span className="shrink-0 rounded-lg bg-leaf/12 px-2 py-1 text-[12px] text-leaf">Trade</span>
          </Link>
        </li>
      ))}
      {cw.note && (
        <li className="sticky bottom-0 flex items-center gap-2 border-t border-[#e3b341]/40 bg-[#14120a] px-4 py-2 text-[12.5px] text-[#e3b341]">
          <span className="min-w-0 flex-1">{cw.note}</span>
          <button type="button" onClick={cw.clear} aria-label="Dismiss" className="text-muted hover:text-text">
            ×
          </button>
        </li>
      )}
    </Col>
  );
}

function ChainCol() {
  const pulse = useFeed<Pulse>("/api/pulse", 10_000);
  const ev = (pulse?.events ?? []).slice(0, 14);
  const eNew = useFresh(ev.map((e) => `${e.kind}${e.token}${e.block}`));
  return (
    <Col title="On the chain now" hint="launches and drains, block by block" tone={blockTone("check") ?? "#6fe7a8"} live>
      {!pulse && <Empty what="Reading the latest blocks" />}
      {ev.map((e, i) => {
        const k = `${e.kind}${e.token}${e.block}`, bad = e.kind === "drained";
        return (
          <li key={k} className={cx("ovl-row font-mono text-[12.5px]", eNew.has(k) && "ovl-new")} style={{ animationDelay: `${i * 25}ms` }}>
            <Link href={check(e.token)} className="flex items-center gap-2 px-4 py-[9px] hover:bg-white/[0.02]">
              <span className="w-[5.6rem] shrink-0 text-muted">{`#${n0(e.block)}`}</span>
              <span className={cx("w-16 shrink-0", bad ? "text-flesh" : "text-leaf")}>{bad ? "drained" : e.kind}</span>
              <span className="min-w-0 flex-1 truncate text-text">{e.symbol ?? "?"}</span>
              {e.pad && <span className="shrink-0 text-muted">{e.pad}</span>}
            </Link>
          </li>
        );
      })}
    </Col>
  );
}

function TrendCol({ trend }: { trend: Trend | null }) {
  const hot = [...(trend?.rows ?? [])].filter((r) => r.token !== "0x0000000000000000000000000000000000000000").sort((a, b) => b.volume - a.volume).slice(0, 12);
  const maxV = hot[0]?.volume ?? 1;
  return (
    <Col title="Trending" hint="by volume, 30 hours" tone={blockTone("trade") ?? "#2fbf72"} href="/app/trade/terminal" cta="Terminal →">
      {!trend && <Empty what="Reading every swap" />}
      {hot.map((r, i) => {
        const bs = r.swaps ? (r.buys ?? 0) / r.swaps : null;
        return (
          <li key={r.token} className="ovl-row" style={{ animationDelay: `${i * 30}ms` }}>
            <Link href={trade(r.token)} className="relative flex items-center gap-2.5 px-4 py-2.5 hover:bg-white/[0.02]">
              <span aria-hidden className="absolute inset-y-1 left-0 rounded-r-md opacity-[0.07]" style={{ width: `${(r.volume / maxV) * 100}%`, background: "var(--t)" }} />
              <span className="w-4 shrink-0 text-right font-mono text-[11.5px] text-muted">{i + 1}</span>
              <TokenAvatar address={r.token} symbol={r.symbol ?? "?"} size={26} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-mono text-[13.5px] text-text">{r.symbol ?? "?"}</span>
                  {r.doubt && <Flag bad>few swaps</Flag>}
                </span>
                <span className="mt-0.5 block font-mono text-[11.5px] text-muted">{`${usd(r.volume)} · ${n0(r.swaps)} tx${bs != null ? ` · ${Math.round(bs * 100)}% buys` : ""}`}</span>
              </span>
              <span className={cx("shrink-0 font-mono text-[13px]", r.change == null ? "text-muted" : r.change >= 0 ? "text-leaf" : "text-flesh")}>{r.change == null ? "—" : pct(r.change)}</span>
            </Link>
          </li>
        );
      })}
    </Col>
  );
}

function SwapsCol() {
  const whales = useFeed<{ rows?: Whale[] }>("/api/whales?bots=0", 20_000);
  const w = (whales?.rows ?? []).slice(0, 12);
  const wNew = useFresh(w.map((x) => x.tx));
  const [now, setNow] = useState(0);
  useEffect(() => void Promise.resolve().then(() => setNow(Date.now() / 1000)), [whales]);
  const inflow = w.reduce((a, x) => a + (x.side === "buy" ? x.usd : -x.usd), 0);
  const right = w.length > 0 ? <span className={cx("font-mono text-[12px]", inflow >= 0 ? "text-leaf" : "text-flesh")}>{`net ${inflow >= 0 ? "+" : "−"}${usd(Math.abs(inflow))}`}</span> : null;
  return (
    <Col title="Big swaps" hint="largest, bots hidden" tone={blockTone("trade") ?? "#2fbf72"} live href="/app/trade/whales" cta="All →" right={right}>
      {!whales && <Empty what="Reading the largest swaps" />}
      {w.map((x, i) => (
        <li key={x.tx} className={cx("ovl-row", wNew.has(x.tx) && "ovl-new")} style={{ animationDelay: `${i * 30}ms` }}>
          <Link href={trade(x.token)} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 hover:bg-white/[0.02]">
            <span className={cx("w-10 rounded-md py-0.5 text-center font-mono text-[11.5px]", x.side === "buy" ? "bg-leaf/12 text-leaf" : "bg-flesh/12 text-flesh")}>{x.side}</span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <TokenAvatar address={x.token} symbol={x.symbol} size={18} />
                <span className="truncate font-mono text-[13px] text-text">{x.symbol}</span>
                {(x.tags ?? []).slice(0, 1).map((t) => (
                  <Flag key={t} bad={t === "flipped"}>
                    {t}
                  </Flag>
                ))}
              </span>
              <span className="block truncate font-mono text-[11.5px] text-muted">{`${x.who.slice(0, 6)}…${x.who.slice(-4)}${now ? ` · ${ago(now - x.t)} ago` : ""}`}</span>
            </span>
            <span className={cx("font-mono text-[13.5px]", x.side === "buy" ? "text-leaf" : "text-flesh")}>{usd(x.usd)}</span>
          </Link>
        </li>
      ))}
    </Col>
  );
}

function MoversCol({ trend }: { trend: Trend | null }) {
  const movers = [...(trend?.rows ?? [])].filter((r) => r.change != null && r.volume > 2000);
  const up = [...movers].sort((a, b) => b.change! - a.change!).slice(0, 6), down = [...movers].sort((a, b) => a.change! - b.change!).slice(0, 6);
  const groups: [string, typeof movers, "up" | "down"][] = [
    ["Rising", up, "up"],
    ["Falling", down, "down"],
  ];
  return (
    <Col title="Movers, 24h" hint="over $2K volume" tone={blockTone("trade") ?? "#2fbf72"}>
      {groups.map(([label, list, tone]) => (
        <li key={label} className="px-4 py-3">
          <p className={cx("mb-1.5 text-[12px]", tone === "up" ? "text-leaf" : "text-flesh")}>{label}</p>
          {!trend && <p className="caret font-mono text-[12px] text-muted">Reading</p>}
          <ul className="space-y-1">
            {list.map((r) => {
              const w = Math.min(100, (Math.abs(r.change!) / Math.max(1, Math.abs(list[0]!.change!))) * 100);
              return (
                <li key={r.token}>
                  <Link href={trade(r.token)} className="relative flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-white/[0.03]">
                    <span aria-hidden className={cx("bar-grow absolute inset-y-0 left-0 rounded-md", tone === "up" ? "bg-leaf/10" : "bg-flesh/10")} style={{ width: `${w}%` }} />
                    <TokenAvatar address={r.token} symbol={r.symbol ?? "?"} size={16} />
                    <span className="relative min-w-0 flex-1 truncate font-mono text-[12.5px] text-text">{r.symbol ?? "?"}</span>
                    <span className={cx("relative font-mono text-[12.5px]", tone === "up" ? "text-leaf" : "text-flesh")}>{pct(r.change!)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </Col>
  );
}

/** Check's live panel: what launched, what is about to graduate, what launched or drained block by block. */
export function CheckLive({ brief, after }: { brief: Brief | null; after?: React.ReactNode }) {
  return (
    <Panel label="Launches, live" after={after}>
      <PoolsCol brief={brief} />
      <GradCol brief={brief} />
      <ChainCol />
    </Panel>
  );
}
/** Trade's live panel: where the volume is, the largest swaps, the day's movers. */
export function TradeLive({ trend }: { trend: Trend | null }) {
  return (
    <Panel label="The market, live">
      <TrendCol trend={trend} />
      <SwapsCol />
      <MoversCol trend={trend} />
    </Panel>
  );
}

/* ───────────────────────────── the area tabs: each tab of the deck is the area's own figure ───────────────────────────── */

export type AreaFig = { value: number | null; fmt: (v: number) => string; sub: string; share?: { a: number; b: number; la: string; lb: string } | null; soon?: boolean };

/** The figure that leads each area of the app, read live; one strip that is also the switcher. */
export function useAreaFigures({ trend, brief, sm, mand, models, pools, tools }: { trend: Trend | null; brief: Brief | null; sm: SM | null; mand: Mand | null; models: Models | null; pools: number | null; tools: Record<string, number> }): Record<string, AreaFig> {
  const pulse = useFeed<Pulse>("/api/pulse", 15_000);
  const rows = trend?.rows ?? [];
  const vol = rows.length ? rows.reduce((a, r) => a + r.volume, 0) : null;
  const swaps = rows.reduce((a, r) => a + r.swaps, 0), buys = rows.reduce((a, r) => a + (r.buys ?? 0), 0);
  const c = pulse?.counts, br = sm?.breadth, t = mand?.totals;
  const open = models?.rows ? models.rows.filter((r) => r.avail).length : null;
  return {
    check: { value: brief?.counts?.day ?? null, fmt: n0, sub: c ? `launches, 24h · ${n0(c.drained)} pools drained` : "launches, 24h", share: c ? { a: c.drained, b: c.pools - c.drained, la: `${((c.drained / Math.max(1, c.pools)) * 100).toFixed(1)}% drained`, lb: `${n0(c.checked)} checked` } : null },
    trade: { value: trend?.swaps ?? null, fmt: n0, sub: vol != null ? `swaps, 30h · ${usd(vol)} volume` : "swaps, 30h", share: swaps ? { a: buys, b: swaps - buys, la: `${Math.round((buys / swaps) * 100)}% buys`, lb: `${Math.round(((swaps - buys) / swaps) * 100)}% sells` } : null },
    stocks: { value: sm?.totals?.volume ?? null, fmt: usd, sub: sm?.totals ? `today · ${sm.totals.stocks} tokens, ${sm.totals.venues} venues` : "stock tokens today", share: br ? { a: br.up, b: br.down + br.flat, la: `${br.up} rising`, lb: `${br.down} falling` } : null },
    earn: { value: pools, fmt: n0, sub: "pools that passed the checks" },
    agents: { value: t?.runs ?? null, fmt: n0, sub: "decisions by the contract", share: t && t.runs ? { a: t.traded, b: t.stopped, la: `${t.traded} traded`, lb: `${t.stopped} refused` } : null },
    ai: { value: open, fmt: n0, sub: models?.rows ? `models open of ${models.rows.length}` : "models open" },
    wallet: { value: tools.wallet ?? null, fmt: n0, sub: "tools for your wallet" },
    shield: { value: tools.shield ?? null, fmt: n0, sub: "tool: approvals and revoke" },
    predict: { value: null, fmt: n0, sub: "markets on what the chain shows", soon: true },
    launch: { value: null, fmt: n0, sub: "fair launches, rules in the contract", soon: true },
  };
}

/** One tab of the area strip: the number, a line, the share that explains it; the active one lifted in its colour. */
export function AreaTab({ n, label, tone, fig, on, i }: { n: number; label: string; tone: string; fig: AreaFig; on: boolean; i: number }) {
  const v = useCount(fig.value);
  return (
    <span className="ovl-tile relative block min-w-0 px-4 pb-3.5 pt-3.5 text-left" style={{ ["--t" as string]: tone, animationDelay: `${i * 40}ms` }}>
      <span aria-hidden className="ovt-bar absolute inset-x-0 top-0 h-[2px] rounded-b" style={{ background: tone, opacity: on ? 1 : 0.35, transform: on ? "none" : undefined }} />
      {!on && (
        <span aria-hidden className="ovt-go absolute right-3.5 top-3 font-mono text-[13px]" style={{ color: tone }}>
          →
        </span>
      )}
      <span className="flex items-center gap-1.5 text-[12.5px]">
        <span className="font-mono text-[11.5px] text-muted">{String(n).padStart(2, "0")}</span>
        <span style={{ color: on ? tone : undefined }} className={on ? "font-semibold" : "text-[#c9ccca]"}>
          {label}
        </span>
      </span>
      <span className={cx("mt-1.5 block truncate font-mono text-[22px] leading-none tabular-nums", on ? "text-text" : "text-[#dfe3e1]")}>
        {fig.soon ? <span className="text-[15px] text-muted">soon</span> : v == null ? <span className="text-muted">···</span> : fig.fmt(v)}
      </span>
      <span className="mt-1 block truncate text-[11.5px] text-muted">{fig.sub}</span>
      {fig.share && fig.share.a + fig.share.b > 0 && (
        <span className="mt-2 block">
          <span className="flex h-1 overflow-hidden rounded-full bg-[#1d1d1d]">
            <span className="bar-grow h-full" style={{ width: `${(fig.share.a / (fig.share.a + fig.share.b)) * 100}%`, background: tone }} />
          </span>
          <span className="mt-1 flex justify-between font-mono text-[11px] text-muted">
            <span>{fig.share.la}</span>
            <span>{fig.share.lb}</span>
          </span>
        </span>
      )}
    </span>
  );
}

/* ───────────────────────────── market stories (roadmap): tokens moving together, one line per group ───────────────────────────── */

/**
 * The busiest tokens grouped by where they launched, each group read as one line: how many moved, which way, and the
 * group's average 24h move weighted by volume, with its three biggest names. A group needs three tokens to count, so a
 * single token's run is not called a story. Facts only: no reason is guessed.
 */
export function MarketStories({ trend }: { trend: Trend | null }) {
  const rows = (trend?.rows ?? []).filter((r) => r.change != null && r.volume > 2_000);
  const groups = new Map<string, NonNullable<Trend["rows"]>>();
  for (const r of rows) {
    const k = r.pad ?? "Direct pools";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const stories = [...groups.entries()]
    .filter(([, g]) => g.length >= 3)
    .map(([k, g]) => {
      const vol = g.reduce((a, r) => a + r.volume, 0);
      const avg = g.reduce((a, r) => a + r.change! * r.volume, 0) / Math.max(1, vol);
      const up = g.filter((r) => r.change! > 0).length;
      return { k, g: [...g].sort((a, b) => b.volume - a.volume), avg, up, down: g.length - up, vol };
    })
    .sort((a, b) => Math.abs(b.avg) - Math.abs(a.avg))
    .slice(0, 4);
  if (!stories.length) return null;
  const max = Math.max(1, ...stories.map((s) => Math.abs(s.avg)));
  return (
    <div className="mt-5">
      <p className="mb-2 flex items-baseline justify-between">
        <span className="text-[13.5px] font-semibold text-text">Moving together</span>
        <span className="font-mono text-[11.5px] text-muted">busiest tokens by where they launched · 24h, weighted by volume</span>
      </p>
      <ul className="divide-y divide-[#1a1a1a] rounded-xl border border-[#1f1f1f] bg-[#0c0c0c]">
        {stories.map((s) => (
          <li key={s.k} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_5rem] items-center gap-4 px-4 py-2.5 text-[13px] sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_minmax(0,14rem)_5rem]">
            <span className="truncate text-text">{s.k}</span>
            <span className="min-w-0">
              <span className="flex h-1.5 overflow-hidden rounded-full bg-[#1b1b1b]">
                <span className={cx("bar-grow h-full rounded-full", s.avg >= 0 ? "bg-leaf" : "bg-flesh")} style={{ width: `${(Math.abs(s.avg) / max) * 100}%` }} />
              </span>
              <span className="mt-1 block font-mono text-[11px] text-muted">{`${s.g.length} tokens · ${s.up} up, ${s.down} down · ${usd(s.vol)}`}</span>
            </span>
            <span className="hidden min-w-0 items-center gap-1.5 sm:flex">
              {s.g.slice(0, 3).map((r) => (
                <Link key={r.token} href={`/app/trade/terminal?token=${r.token}`} className="flex min-w-0 items-center gap-1 rounded-full border border-[#242424] py-0.5 pl-0.5 pr-2 font-mono text-[11.5px] text-[#c9ccca] hover:border-leaf/50 hover:text-text">
                  <TokenAvatar address={r.token} symbol={r.symbol ?? "?"} size={16} />
                  <span className="truncate">{r.symbol ?? "?"}</span>
                </Link>
              ))}
            </span>
            <span className={cx("text-right font-mono text-[14px] tabular-nums", s.avg >= 0 ? "text-leaf" : "text-flesh")}>{pct(s.avg)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────────────────────── while you were away (roadmap) ───────────────────────────── */

/**
 * On a return visit: what moved since the last one, for the tokens you pinned in the watchlist and the busiest ones.
 * Kept in this browser only: the prices seen at the last visit and its time. Shown when at least an hour has passed
 * and something moved by 5% or more; dismissed with one tap until the next visit.
 */
const AWAY_KEY = "corbel.overview.away";
export function AwayDigest({ trend }: { trend: Trend | null }) {
  const [seen, setSeen] = useState<{ at: number; p: Record<string, number>; hours: number } | null>(null);
  const [hide, setHide] = useState(false);
  const rows = (trend?.rows ?? []) as (NonNullable<Trend["rows"]>[number] & { price?: number | null })[];
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(AWAY_KEY) ?? "null") as { at: number; p: Record<string, number> } | null;
      const hours = v ? (Date.now() - v.at) / 3_600_000 : 0;
      void Promise.resolve().then(() => setSeen(v ? { ...v, hours } : null));
    } catch {
      // storage off: no digest
    }
  }, []);
  // remember this visit once the prices are in (the digest compares against the visit before)
  useEffect(() => {
    if (!rows.length) return;
    const p: Record<string, number> = {};
    for (const r of rows) if (r.price) p[r.token.toLowerCase()] = r.price;
    try {
      localStorage.setItem(AWAY_KEY, JSON.stringify({ at: Date.now(), p }));
    } catch {
      // a convenience only
    }
  }, [rows.length]); // eslint-disable-line react-hooks/exhaustive-deps -- once per visit, when the list arrives
  if (hide || !seen || !rows.length) return null;
  const hours = seen.hours;
  if (hours < 1) return null;
  let watch: string[] = [];
  try {
    watch = JSON.parse(localStorage.getItem("corbel.overview.watch") ?? "[]") as string[];
  } catch {
    watch = [];
  }
  const moves = rows
    .filter((r) => r.price && seen.p[r.token.toLowerCase()])
    .map((r) => ({ r, ch: r.price! / seen.p[r.token.toLowerCase()]! - 1, mine: watch.includes(r.token.toLowerCase()) }))
    .filter((x) => Math.abs(x.ch) >= 0.05)
    .sort((a, b) => Number(b.mine) - Number(a.mine) || Math.abs(b.ch) - Math.abs(a.ch))
    .slice(0, 6);
  if (!moves.length) return null;
  const ago = hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
  return (
    <section aria-label="While you were away" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-[#242424] bg-[#0f0f0f] px-5 py-3">
      <span className="font-mono text-[11.5px] uppercase tracking-[0.1em] text-muted">{`Since your last visit · ${ago} ago`}</span>
      <span className="flex min-w-0 flex-1 flex-wrap gap-2">
        {moves.map(({ r, ch, mine }) => (
          <Link key={r.token} href={`/app/trade/terminal?token=${r.token}`} className={cx("flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[12px]", mine ? "border-[#f4c152]/50" : "border-[#262626]", "hover:border-leaf/60")}>
            <TokenAvatar address={r.token} symbol={r.symbol ?? "?"} size={16} />
            <span className="text-text">{r.symbol ?? "?"}</span>
            <span className={ch >= 0 ? "text-leaf" : "text-flesh"}>{pct(ch * 100)}</span>
          </Link>
        ))}
      </span>
      <button type="button" onClick={() => setHide(true)} aria-label="Dismiss" className="text-muted hover:text-text">
        ×
      </button>
    </section>
  );
}
