"use client";

/**
 * Earn: every way to put tokens to work here, ranked by what a provider really kept, never by a quoted rate.
 * Order: title with the read time; five figures, each with the pools behind it; three picks; filters; the board with
 * the selected pool's planner and record beside it (cards on phones). Charts and positions follow in their own panels.
 * Kept: fees minus the loss a price move takes from a full-range position (against holding). Seven days once a pool
 * has five recorded days, the last 24 hours until then, and the figure says which.
 */
import { earnData } from "../earnData";
import { stockSet } from "../stockSet";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";
import { gradeOf } from "../EarnPick";
import { TokenAvatar } from "../TokenAvatar";
import { PoolPanel } from "./PoolPanel";
import { POOL_COL, REST_COL, pct, pickPool, rate, usd } from "./fmt";

type Daily = { day: number; net: number; move: number; fees?: number; vol?: number };
export type EarnPool = {
  token: string;
  symbol: string;
  name?: string;
  pair: string;
  base: string;
  liquidity: number;
  volume: number;
  fees: number;
  swaps?: number;
  apr: number | null;
  net?: number | null;
  move?: number | null;
  kind?: "v2" | "v3" | "v4";
  doubt?: string | null;
  days: { n: number; paid: number; avgApr?: number; daily?: Daily[] } | null;
};
type Market = { id: string; token?: string; symbol: string; lltv: number; supply: number; borrow: number; util: number; supplyApr: number | null; flags: string[] };
type Grade = "Solid" | "Watch" | "Risky";
type Item = {
  key: string;
  kind: "pool" | "lend";
  name: string;
  full: string;
  token: string;
  tags: string[];
  stock: boolean;
  kept: number | null;
  window: "7d" | "24h" | null;
  fy: number | null;
  il: number | null;
  bars: number[];
  rate: number | null;
  fees: number | null;
  swaps: number | null;
  volume: number | null;
  turn: number | null;
  depth: number;
  grade: Grade | null;
  record: string | null;
  note: string | null;
  href: string;
};

export { usd, pct };
const FILTERS = [
  { id: "all", label: "All" },
  { id: "stocks", label: "Stock tokens" },
  { id: "tokens", label: "Tokens" },
  { id: "lend", label: "Lend USDG" },
  { id: "solid", label: "Solid only" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];
type Sort = "kept" | "fees" | "rate" | "turn" | "depth";
const TONE: Record<Grade, string> = { Solid: "var(--stx-up)", Watch: "var(--stx-warn)", Risky: "var(--stx-down)" };
const tone = (v: number | null | undefined) => (v == null ? "var(--stx-dim)" : v >= 0 ? "var(--stx-up)" : "var(--stx-down)");
const short = (s: string) => s.replace(/\s*•\s*Robinhood Token$/i, "").replace(/ Class A Common Stock$/i, "");

/** Shared read of /api/earn for the Earn page: retries while the server warms up. */
export function useEarn() {
  const [pools, setPools] = useState<EarnPool[] | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    let off = false;
    const load = () =>
      earnData<{ rows?: EarnPool[]; at?: number; hidden?: number }>()
        .then((j) => {
          if (off) return;
          if (!j.rows) return void setTimeout(load, 5000);
          setPools(j.rows);
          setAt(j.at ?? null);
          setHidden(j.hidden ?? 0);
        })
        .catch(() => !off && setPools([]));
    load();
    return () => {
      off = true;
    };
  }, []);
  return { pools, at, hidden };
}

/** The 24h split for a pool: fees as a share of its size, and what the price move took back. */
export function splitOf(p: EarnPool) {
  if (p.net == null || !(p.liquidity > 0)) return null;
  const fy = p.fees / p.liquidity;
  return { fy, il: p.net - fy, net: p.net };
}

function Bars({ v, h = 20, w = 4 }: { v: number[]; h?: number; w?: number }) {
  if (!v.length) return null;
  const m = Math.max(...v.map(Math.abs), 1e-9);
  return (
    <span className="inline-flex items-center gap-[2px]" style={{ height: h }} aria-hidden>
      {v.map((x, i) => (
        <span key={i} className="relative h-full" style={{ width: w }}>
          <span className="absolute left-0 w-full rounded-[1px]" style={{ background: tone(x), height: `${Math.max(8, (Math.abs(x) / m) * 50)}%`, ...(x >= 0 ? { bottom: "50%" } : { top: "50%" }) }} />
        </span>
      ))}
    </span>
  );
}

/** Fees against the price move for one pool, from a centre line: green right, red left. */
function Split({ fy, il }: { fy: number; il: number }) {
  const m = Math.max(fy, Math.abs(il), 1e-9);
  return (
    <span className="relative block h-1.5 w-20 rounded-full bg-white/[0.05]" aria-hidden>
      <span className="absolute inset-y-0 left-1/2 rounded-r-full bg-(--stx-up)" style={{ width: `${(fy / m) * 50}%` }} />
      <span className="absolute inset-y-0 right-1/2 rounded-l-full bg-(--stx-down)" style={{ width: `${(Math.abs(il) / m) * 50}%` }} />
      <span className="absolute -inset-y-0.5 left-1/2 w-px bg-white/40" />
    </span>
  );
}

function Chip({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <span className="inline-flex items-center rounded-[5px] border px-1.5 py-px font-mono text-[10.5px] uppercase leading-[1.5]" style={{ color: color ?? "var(--stx-muted)", borderColor: color ? `color-mix(in srgb, ${color} 35%, transparent)` : "var(--stx-line2)" }}>
      {children}
    </span>
  );
}

/** A figure with the pools behind it: one stacked bar, the top pools in colour. */
function Figure({ label, value, sub, color, parts, split }: { label: string; value: ReactNode; sub?: ReactNode; color?: string; parts?: { k: string; v: number }[]; split?: [number, number] }) {
  const total = (parts ?? []).reduce((a, p) => a + Math.max(0, p.v), 0);
  return (
    <div className="flex min-w-0 flex-col px-5 py-4">
      <p className="stx-label">{label}</p>
      <p className="mt-1.5 font-mono text-[clamp(1.35rem,1.8vw,1.8rem)] leading-none tracking-[-0.02em] tabular-nums" style={{ color: color ?? "var(--stx-text)" }}>{value}</p>
      {sub && <p className="mt-1.5 text-[11.5px] leading-snug text-(--stx-muted)">{sub}</p>}
      {split && split[0] + split[1] > 0 && (
        <div className="mt-auto pt-3">
          <div className="flex h-1.5 gap-[2px] overflow-hidden rounded-full">
            <span className="bg-(--stx-up)" style={{ width: `${(split[0] / (split[0] + split[1])) * 100}%` }} />
            <span className="bg-(--stx-down)" style={{ width: `${(split[1] / (split[0] + split[1])) * 100}%` }} />
          </div>
          <p className="mt-1.5 font-mono text-[10.5px] text-(--stx-dim)">{`${split[0]} ahead · ${split[1]} behind`}</p>
        </div>
      )}
      {parts && total > 0 && (
        <div className="mt-auto pt-3">
          <div className="flex h-1.5 overflow-hidden rounded-full bg-white/[0.04]">
            {parts.map((p, i) => (
              <span key={p.k} title={`${p.k} ${usd(p.v)}`} style={{ width: `${(Math.max(0, p.v) / total) * 100}%`, background: i < POOL_COL.length && p.k !== "Others" ? POOL_COL[i] : REST_COL }} />
            ))}
          </div>
          <p className="mt-1.5 truncate font-mono text-[10.5px] text-(--stx-dim)">
            {parts
              .filter((p) => p.k !== "Others")
              .slice(0, 3)
              .map((p) => `${p.k} ${Math.round((Math.max(0, p.v) / total) * 100)}%`)
              .join(" · ")}
          </p>
        </div>
      )}
    </div>
  );
}

export function EarnHub() {
  const { pools, at, hidden } = useEarn();
  const [markets, setMarkets] = useState<Market[] | null>(null);
  const [lendSlow, setLendSlow] = useState(false);
  const [stocks, setStocks] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("kept");
  const [sel, setSel] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    const lend = () =>
      fetch("/api/lend")
        .then((r) => (r.status === 202 ? null : (r.json() as Promise<{ markets?: Market[] }>)))
        .then((j) => (off ? null : j ? setMarkets(j.markets ?? []) : setTimeout(lend, 15_000)))
        .catch(() => !off && setMarkets([]));
    lend();
    const slow = setTimeout(() => !off && setLendSlow(true), 20_000);
    void stockSet().then((x) => !off && setStocks(x)).catch(() => undefined);
    // a chart or a card elsewhere on the page picks a pool: select it and bring the planner into view
    const onPick = (e: Event) => {
      setSel((e as CustomEvent<string>).detail);
      (document.getElementById("earn-planner") ?? document.getElementById("earn-board"))?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    window.addEventListener("earn:pick", onPick);
    return () => {
      off = true;
      clearTimeout(slow);
      window.removeEventListener("earn:pick", onPick);
    };
  }, []);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const p of pools ?? []) {
      const stock = stocks.has(p.token.toLowerCase());
      const daily = p.days?.daily ?? [];
      const week = daily.length >= 5 && !p.doubt ? gradeOf(p, daily.slice(-7), stock) : null;
      const s = splitOf(p);
      out.push({
        key: p.pair,
        kind: "pool",
        name: `${p.symbol}/${p.base}`,
        full: short(p.name ?? p.symbol),
        token: p.token,
        tags: [p.kind ?? "v2", ...(stock ? ["stock"] : [])],
        stock,
        kept: week ? week.kept : s ? s.net : null,
        window: week ? "7d" : s ? "24h" : null,
        fy: s?.fy ?? null,
        il: s?.il ?? null,
        bars: daily.slice(-7).map((d) => d.net),
        rate: p.apr,
        fees: p.fees,
        swaps: p.swaps ?? null,
        volume: p.volume,
        turn: p.liquidity > 0 ? p.volume / p.liquidity : null,
        depth: p.liquidity,
        // a pool the cross-check doubts stays listed, marked, with the doubt in its own words
        grade: p.doubt ? "Risky" : week ? week.grade : null,
        record: week ? null : s ? `${Math.min(daily.length, 5)}/5 days` : "day not confirmed",
        note: p.doubt ? p.doubt : week ? (week.why.length ? week.why.join(" · ") : "deep · paid most days · calm price") : null,
        href: `/app/pool/${p.pair}`,
      });
    }
    for (const m of markets ?? []) {
      out.push({
        key: m.id,
        kind: "lend",
        name: `Lend USDG · ${m.symbol}`,
        full: `${rate(m.util)} lent out · liquidated at ${m.lltv}% LTV`,
        token: m.token ?? "",
        tags: ["lend"],
        stock: true,
        kept: null,
        window: null,
        fy: null,
        il: null,
        bars: [],
        rate: m.supplyApr,
        fees: null,
        swaps: null,
        volume: m.borrow,
        turn: m.util,
        depth: m.supply,
        grade: m.flags.length ? "Risky" : (m.supplyApr ?? 0) > 0 ? "Solid" : null,
        record: null,
        note: m.flags.length ? m.flags[0]! : null,
        href: "/app/stocks/loan",
      });
    }
    return out;
  }, [pools, markets, stocks]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const f = items.filter(
      (x) =>
        // lending markets under $1,000 are dust: only the Lend USDG view lists them
        (filter === "lend" || x.kind !== "lend" || x.depth >= 1000) &&
        (filter === "all" || (filter === "lend" ? x.kind === "lend" : filter === "stocks" ? x.kind === "pool" && x.stock : filter === "tokens" ? x.kind === "pool" && !x.stock : x.grade === "Solid")) &&
        (!s || `${x.name} ${x.full}`.toLowerCase().includes(s)),
    );
    const k = (x: Item) => (sort === "kept" ? (x.kept ?? -1e9) + (x.grade === "Risky" ? -1e6 : 0) : sort === "fees" ? (x.fees ?? -1) : sort === "rate" ? (x.rate ?? -1) : sort === "turn" ? (x.turn ?? -1) : x.depth);
    return f.sort((a, b) => k(b) - k(a) || b.depth - a.depth);
  }, [items, filter, q, sort]);

  const P = useMemo(() => pools ?? [], [pools]);
  const byPair = useMemo(() => new Map(P.map((p) => [p.pair, p])), [P]);
  const firstPool = list.find((x) => x.kind === "pool")?.key ?? null;
  const picked = byPair.get(sel ?? "") ?? byPair.get(firstPool ?? "") ?? null;

  const total = P.reduce((a, p) => a + p.liquidity, 0);
  const paid = P.reduce((a, p) => a + (p.fees ?? 0), 0);
  const vol = P.reduce((a, p) => a + (p.volume ?? 0), 0);
  const swaps = P.reduce((a, p) => a + (p.swaps ?? 0), 0);
  // what all LPs kept together over the last day, in dollars: each pool's net share times its size
  const keptUsd = P.reduce((a, p) => a + (p.net ?? 0) * p.liquidity, 0);
  const lent = (markets ?? []).reduce((a, m) => a + m.borrow, 0);
  const ahead = P.filter((p) => (p.net ?? 0) > 0).length;
  const counted = P.filter((p) => p.net != null).length;
  const maxDepth = Math.max(1, ...items.map((x) => x.depth));
  // the same colour per pool on every figure: ranked by depth
  const ranked = [...P].sort((a, b) => b.liquidity - a.liquidity);
  const parts = (f: (p: EarnPool) => number) => {
    const top = ranked.slice(0, 5).map((p) => ({ k: p.symbol, v: f(p) }));
    const rest = ranked.slice(5).reduce((a, p) => a + f(p), 0);
    return rest > 0 ? [...top, { k: "Others", v: rest }] : top;
  };

  const day = new Map(P.map((p) => [p.pair, p.net ?? null]));
  const pool = items.filter((x) => x.kind === "pool" && x.grade !== "Risky");
  const picks = [
    { title: "Kept the most, 24h", sub: "Fees minus the price move", x: [...pool].filter((x) => day.get(x.key) != null).sort((a, b) => day.get(b.key)! - day.get(a.key)!)[0], v: (x: Item) => pct(day.get(x.key)!, 2), c: (x: Item) => tone(day.get(x.key)) },
    { title: "Highest rate, $250K+ deep", sub: "Last day's fees, yearly", x: [...pool].filter((x) => x.rate != null && x.depth >= 250_000).sort((a, b) => b.rate! - a.rate!)[0], v: (x: Item) => rate(x.rate!), c: () => "var(--stx-text)" },
    { title: "Busiest for its size", sub: "Volume against depth, 24h", x: [...pool].filter((x) => x.turn != null && x.depth >= 100_000).sort((a, b) => b.turn! - a.turn!)[0], v: (x: Item) => `${x.turn!.toFixed(1)}×`, c: () => "var(--stx-text)" },
  ];

  const Deposit = ({ x, wide }: { x: Item; wide?: boolean }) => (
    <Link href={x.href} onClick={(e) => e.stopPropagation()} className={cx("rounded-md bg-(--stx-acc) px-3 py-1 text-center text-[12.5px] font-semibold text-black hover:brightness-110", wide && "flex-1 py-1.5")}>
      {x.kind === "lend" ? "Lend" : "Deposit"}
    </Link>
  );

  return (
    <div className="stx stx-earn">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 pb-5">
        <div className="max-w-[46rem]">
          <h1 className="text-[clamp(1.7rem,2.4vw,2.3rem)] font-semibold tracking-[-0.025em] text-(--stx-text)">Earn</h1>
          <p className="mt-1.5 text-[14px] leading-relaxed text-(--stx-muted)">
            Provide liquidity to Robinhood Chain pools or lend USDG. Every pool is ranked by what a provider really kept after price moves, read from its own swaps.
          </p>
        </div>
        <p className="flex items-center gap-2 font-mono text-[12px] text-(--stx-muted)">
          <span className={cx("h-1.5 w-1.5 rounded-full", pools ? "bg-(--stx-up) shadow-[0_0_8px_var(--stx-up)]" : "bg-(--stx-dim)")} />
          {pools ? `${P.length} pools${hidden ? ` · ${hidden} smaller counted` : ""} · read ${at ? new Date(at).toISOString().slice(11, 16) + " UTC" : "now"}` : "Reading the pools…"}
        </p>
      </header>

      <section aria-label="Last 24 hours" className="stx-panel earn-kpis grid grid-cols-2 lg:grid-cols-5">
        <Figure label="In pools" value={pools ? usd(total) : "…"} sub={pools ? `${P.length} pools listed` : " "} parts={pools ? parts((p) => p.liquidity) : undefined} />
        <Figure label="Traded, 24h" value={pools ? usd(vol) : "…"} sub={pools ? `${swaps.toLocaleString("en-US")} swaps` : " "} parts={pools ? parts((p) => p.volume) : undefined} />
        <Figure label="Paid to LPs, 24h" value={pools ? usd(paid) : "…"} color="var(--stx-up)" sub={pools && total ? `${pct(paid / total, 3)} of what is in pools` : " "} parts={pools ? parts((p) => p.fees) : undefined} />
        <Figure
          label="Kept after price moves"
          value={pools ? usd(keptUsd) : "…"}
          color={pools ? tone(keptUsd) : undefined}
          sub={pools ? `${ahead} of ${counted} pools left LPs ahead of holding${P.length > counted ? ` · ${P.length - counted} not counted: no confirmed day` : ""}` : " "}
          split={pools ? [ahead, counted - ahead] : undefined}
        />
        <Figure label="USDG lent out" value={markets ? usd(lent) : lendSlow ? "—" : "…"} sub={markets ? `${markets.length} lending markets` : lendSlow ? "Lending markets are still loading" : " "} />
      </section>

      <section aria-label="Picks" className="mt-4 grid gap-3 md:grid-cols-3">
        {picks.map((c) => (
          <button
            key={c.title}
            type="button"
            disabled={!c.x}
            onClick={() => c.x && pickPool(c.x.key)}
            className={cx("stx-panel group flex flex-col p-4 text-left transition-colors", c.x && "hover:border-(--stx-acc)/50", c.x && picked?.pair === c.x.key && "border-(--stx-acc)/60")}
          >
            <p className="text-[12.5px] font-semibold text-(--stx-text)">{c.title}</p>
            <p className="text-[11.5px] text-(--stx-dim)">{c.sub}</p>
            {c.x ? (
              <div className="mt-3 flex items-center gap-3">
                <TokenAvatar address={c.x.token} symbol={c.x.name} size={34} stock={c.x.stock} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-(--stx-text)">{c.x.name}</p>
                  <p className="truncate text-[11.5px] text-(--stx-muted)">{`${usd(c.x.depth)} deep · ${usd(c.x.fees ?? 0)} fees`}</p>
                </div>
                <p className="font-mono text-[22px] leading-none tabular-nums" style={{ color: c.c(c.x) }}>{c.v(c.x)}</p>
              </div>
            ) : (
              <p className="mt-3 text-[12.5px] text-(--stx-muted)">{pools === null ? "Reading…" : "Nothing qualifies yet."}</p>
            )}
            {c.x && <p className="mt-3 font-mono text-[11px] text-(--stx-dim) group-hover:text-(--stx-acc)">Plan a deposit →</p>}
          </button>
        ))}
      </section>

      <div id="earn-board" className="mt-6 flex scroll-mt-20 flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Show" className="stx-toggle max-w-full overflow-x-auto">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)} className="whitespace-nowrap">
              {f.label}
            </button>
          ))}
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a token" aria-label="Search a token" className="h-8 w-full rounded-lg border px-3 text-[13px] text-(--stx-text) sm:ml-auto sm:w-56" />
      </div>

      <div className="mt-3 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_336px] 2xl:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-label="Every way to earn" className="stx-panel min-w-0">
          {/* phones: one card per pool */}
          <ul className="divide-y divide-(--stx-line) md:hidden">
            {pools === null && (
              <li className="p-4">
                <i className="stx-skel block w-full" />
              </li>
            )}
            {list.map((x) => (
              <li key={x.key} className={cx("space-y-3 p-4", picked?.pair === x.key && "bg-white/[0.025]")}>
                <div className="flex items-center gap-3">
                  {x.token ? <TokenAvatar address={x.token} symbol={x.name} size={32} stock={x.stock} /> : <i className="h-8 w-8" />}
                  <div className="min-w-0 flex-1">
                    <Link href={x.href} className="block truncate font-semibold text-(--stx-text)">{x.name}</Link>
                    <p className="truncate text-[12px] text-(--stx-muted)">{x.full}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-[17px] tabular-nums" style={{ color: tone(x.kept) }}>{x.kept == null ? "—" : pct(x.kept)}</p>
                    <p className="font-mono text-[10.5px] text-(--stx-dim)">{x.window ? `kept, ${x.window}` : "kept"}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {x.tags.map((t) => (
                    <Chip key={t}>{t}</Chip>
                  ))}
                  {x.grade && <Chip color={TONE[x.grade]}>{x.grade}</Chip>}
                  {x.record && <Chip>{x.record}</Chip>}
                </div>
                <dl className="grid grid-cols-3 gap-2 font-mono text-[12.5px]">
                  <div>
                    <dt className="stx-label">Fees 24h</dt>
                    <dd className="mt-0.5 text-(--stx-text)">{x.fees == null ? "—" : usd(x.fees)}</dd>
                  </div>
                  <div>
                    <dt className="stx-label">Rate now</dt>
                    <dd className="mt-0.5 text-(--stx-text)">{x.rate == null ? "—" : rate(x.rate)}</dd>
                  </div>
                  <div>
                    <dt className="stx-label">Depth</dt>
                    <dd className="mt-0.5 text-(--stx-text)">{usd(x.depth)}</dd>
                  </div>
                </dl>
                <span className="flex gap-1.5">
                  {x.kind === "pool" && (
                    <button type="button" onClick={() => (setSel(x.key), document.getElementById("earn-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }))} className="flex-1 rounded-md border border-(--stx-line2) py-1.5 text-[12.5px] text-(--stx-muted)">
                      Plan
                    </button>
                  )}
                  <Deposit x={x} wide />
                </span>
              </li>
            ))}
          </ul>

          <div className="overflow-x-auto max-md:hidden">
            <table className="stx-table earn-board">
              <thead>
                <tr>
                  <th className="w-8 max-2xl:hidden">#</th>
                  <th>Pool or market</th>
                  {(
                    [
                      ["kept", "Kept after move"],
                      ["fees", "Fees, 24h"],
                      ["rate", "Rate now"],
                      ["turn", "Volume / depth"],
                      ["depth", "Depth"],
                    ] as const
                  ).map(([id, label]) => (
                    <th key={id} className="num">
                      <button type="button" onClick={() => setSort(id)} className={sort === id ? "text-(--stx-text)" : "hover:text-(--stx-text)"} aria-pressed={sort === id}>
                        {`${label}${sort === id ? " ↓" : ""}`}
                      </button>
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {pools === null &&
                  [0, 1, 2, 3, 4].map((i) => (
                    <tr key={i}>
                      <td colSpan={8}>
                        <i className="stx-skel w-full" />
                      </td>
                    </tr>
                  ))}
                {list.map((x, i) => {
                  const on = picked?.pair === x.key;
                  return (
                    <tr key={x.key} onClick={() => x.kind === "pool" && setSel(x.key)} aria-selected={on} className={cx(x.kind === "pool" && "cursor-pointer", on && "earn-on")}>
                      <td className="font-mono text-[11.5px] text-(--stx-dim) max-2xl:hidden">{i + 1}</td>
                      <th scope="row" className="min-w-[13rem]">
                        <span className="flex items-center gap-3">
                          {x.token ? <TokenAvatar address={x.token} symbol={x.name} size={30} stock={x.stock} /> : <i className="h-[30px] w-[30px]" />}
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="mr-0.5 font-semibold text-(--stx-text)">{x.name}</span>
                              {x.tags.map((t) => (
                                <Chip key={t}>{t}</Chip>
                              ))}
                              {x.grade && <Chip color={TONE[x.grade]}>{x.grade}</Chip>}
                            </span>
                            <span className="mt-0.5 block max-w-[16rem] truncate text-[12px] font-normal text-(--stx-muted)" title={x.note ?? x.full}>
                              {x.full}
                              {x.note ? <span className="text-(--stx-dim)">{` · ${x.note}`}</span> : x.record ? <span className="text-(--stx-dim)">{` · ${x.record} on record`}</span> : null}
                            </span>
                          </span>
                        </span>
                      </th>
                      <td className="num">
                        <span className="flex items-center justify-end gap-2.5">
                          {x.window === "7d" ? <Bars v={x.bars} /> : x.fy != null && x.il != null ? <Split fy={x.fy} il={x.il} /> : null}
                          <span className="min-w-[6.5rem]">
                            <span className="block text-[14px]" style={{ color: tone(x.kept) }}>
                              {x.kept == null ? "—" : pct(x.kept)}
                              {x.window && <span className="ml-1 text-[10px] text-(--stx-dim)">{x.window}</span>}
                            </span>
                            {x.window === "24h" && x.fy != null && x.il != null && <span className="block whitespace-nowrap text-[10.5px] text-(--stx-dim)">{`${pct(x.fy)} − ${(Math.abs(x.il) * 100).toFixed(2)}%`}</span>}
                          </span>
                        </span>
                      </td>
                      <td className="num">
                        <span className="block text-(--stx-text)">{x.fees == null ? "—" : usd(x.fees)}</span>
                        <span className="block text-[10.5px] text-(--stx-dim)">{x.swaps != null ? `${x.swaps.toLocaleString("en-US")} swaps` : x.volume != null ? `${usd(x.volume)} borrowed` : ""}</span>
                      </td>
                      <td className="num">
                        <span className="block text-(--stx-text)">{x.rate == null ? "—" : rate(x.rate)}</span>
                        <span className="block text-[10.5px] text-(--stx-dim)">{x.kind === "lend" ? "supply" : "yearly"}</span>
                      </td>
                      <td className="num">
                        <span className="block text-(--stx-text)">{x.turn == null ? "—" : x.kind === "lend" ? rate(x.turn) : `${x.turn.toFixed(2)}×`}</span>
                        <span className="block text-[10.5px] text-(--stx-dim)">{x.kind === "lend" ? "lent out" : x.volume != null ? usd(x.volume) : ""}</span>
                      </td>
                      <td className="num">
                        <span className="block text-(--stx-text)">{usd(x.depth)}</span>
                        <span className="ml-auto mt-1 block h-[3px] w-16 rounded-full bg-white/[0.05]">
                          <span className="ml-auto block h-full rounded-full bg-(--stx-muted)" style={{ width: `${Math.max(3, (x.depth / maxDepth) * 100)}%` }} />
                        </span>
                      </td>
                      <td className="num">
                        <Deposit x={x} />
                      </td>
                    </tr>
                  );
                })}
                {pools !== null && list.length === 0 && (
                  <tr>
                    <td colSpan={8} className="text-(--stx-muted)">Nothing matches.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <footer className="stx-foot flex flex-wrap gap-x-5 gap-y-1">
            <span>Kept: fees minus the price-move loss of a full-range position, against holding. 7 days once a pool has five recorded days, 24h until then.</span>
            <span>Grade: depth, days that paid, the largest one-day swing.</span>
            {hidden > 0 && <span>{`${hidden} more pools read, each under $1K deep: a yearly rate there means nothing.`}</span>}
            <span>The past, not a promise.</span>
          </footer>
        </section>

        <div id="earn-panel" className="scroll-mt-20 xl:sticky xl:top-16">
          <PoolPanel key={picked?.pair ?? "none"} pool={picked} stock={picked ? stocks.has(picked.token.toLowerCase()) : false} />
        </div>
      </div>
    </div>
  );
}
