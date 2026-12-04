"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx } from "@corbel/ui";
import { Idle, Instrument, Led, Meter, Readout, Seg, fmtNum, short } from "./kit";
import { TokenAvatar } from "./TokenAvatar";
import { SwapButton } from "./SwapButton";
import { ChainActivity, MySwaps, PairChart, PairToken, QuoteSummary, SizeLadder, subjectOf } from "./QuoteMarket";
import { useActs } from "./activity";
import { useNet } from "./useNet";
import { CountUp } from "./Bay";
import { hookName, hookKnown } from "./hooks";
import { useLinked } from "./wallet";
import { RouteFlow } from "./RouteFlow";
import { GaslessWallet } from "./GaslessWallet";

type Asset = { address: string; symbol: string; decimals: number };
type Hop = { venue: "v2" | "v4" | "unwrap"; pool: string; from: string; to: string; fee: number | null; hooked: boolean; label?: string; key?: { hooks: string } };
type Route = { hops: Hop[]; amountOut: string | null; gas: number | null; ok: boolean; reason: string | null; parts?: { share: number; amountIn: string; amountOut: string; hop: Hop }[] };
type Q = { chain?: string; from: Asset; to: Asset; amountIn: string; block: string; routes: Route[]; best: number | null; impact: number | null; gasPriceWei: string; ms: number };
type Pick = { key: string; symbol: string; name?: string | null };

const PRESETS: Pick[] = [
  { key: "ETH", symbol: "ETH" },
  { key: "USDG", symbol: "USDG" },
  { key: "WETH", symbol: "WETH" },
];
const NATIVE = "0x0000000000000000000000000000000000000000";
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const WHYPE = "0xba876237b0f021a6c6d852d6c26e107997cc5e81";
const ELY_BASES: Row[] = [
  { address: NATIVE, symbol: "HYPE", name: "HYPE", price: null, change: null, volume: null },
  { address: WHYPE, symbol: "WHYPE", name: "Wrapped HYPE", price: null, change: null, volume: null },
];
const basesNow = (ely: boolean) => (ely ? ELY_BASES : BASES);
const SLIPS = [
  { id: "0.005", label: "0.5%" },
  { id: "0.01", label: "1%" },
  { id: "0.03", label: "3%" },
] as const;
const REFRESH_MS = 15_000;

const units = (raw: string, d: number) => Number(raw) / 10 ** d;
const symFor = (addr: string, q: Q) => {
  const a = addr.toLowerCase();
  if (a === NATIVE) return q.chain === "elysium" ? "HYPE" : "ETH";
  if (a === WETH) return "WETH";
  if (a === WHYPE) return "WHYPE";
  if (a === USDG) return "USDG";
  if (a === q.from.address.toLowerCase()) return q.from.symbol;
  if (a === q.to.address.toLowerCase()) return q.to.symbol;
  return short(addr);
};
/** Routes the swap button can sign from here (same rule as lib/rhSwap.ts): all v4 (up to two hops) or all V2. */
const canSign = (r: Route) => r.ok && !!r.amountOut && (r.hops.every((h) => h.venue === "v2") || (r.hops.every((h) => h.venue === "v4") && r.hops.length <= 2));
const dollars = (v: number | null) => (v === null || !Number.isFinite(v) ? null : v < 0.01 ? "< $0.01" : `$${v.toLocaleString("en", { maximumFractionDigits: v >= 100 ? 0 : 2, minimumFractionDigits: v >= 100 ? 0 : 2 })}`);
const sig = (v: number) => (v >= 1000 ? v.toLocaleString("en", { maximumFractionDigits: 2 }) : v >= 1 ? v.toLocaleString("en", { maximumFractionDigits: 4 }) : v.toPrecision(4));
// v4 fees are in hundredths of a basis point: 3000 = 0.30%, 45 = 0.0045%, 1 = 0.0001%
const feeText = (h: Hop) => (h.venue === "unwrap" ? "1:1" : h.fee === null ? "dyn. fee" : `${Number((h.fee / 10_000).toPrecision(2))}%`);

type Row = { address: string; symbol: string; name: string; price: number | null; change: number | null; volume: number | null; stock?: boolean };
const usdS = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const pxS = (v: number) => (v >= 1000 ? `$${v.toLocaleString("en", { maximumFractionDigits: 2 })}` : v >= 1 ? `$${v.toFixed(4)}` : `$${v.toPrecision(3)}`);
const BASES: Row[] = [
  { address: NATIVE, symbol: "ETH", name: "Ether", price: null, change: null, volume: null },
  { address: USDG, symbol: "USDG", name: "Global Dollar", price: 1, change: null, volume: null },
  { address: WETH, symbol: "WETH", name: "Wrapped Ether", price: null, change: null, volume: null },
];
let cache: { at: number; rows: Row[]; ely: boolean } | null = null;

/** Popular tokens for the picker: the trending list and the busiest stock tokens, read once per minute. */
async function loadPopular(ely: boolean): Promise<Row[]> {
  if (cache && Date.now() - cache.at < 60_000 && cache.ely === ely) return cache.rows;
  const j = (await fetch("/api/trending").then((r) => (r.ok ? r.json() : {})).catch(() => ({}))) as { rows?: { token: string; symbol: string | null; name: string | null; price?: number | null; change?: number | null; volume: number }[]; stocks?: { token: string; symbol: string; name: string; price: number | null; change: number | null; volume: number }[] };
  const rows: Row[] = [
    ...(j.stocks ?? []).map((s) => ({ address: s.token, symbol: s.symbol, name: s.name.replace(/ • Robinhood Token$/, ""), price: s.price, change: s.change, volume: s.volume, stock: true })),
    ...(j.rows ?? []).filter((r) => !["ETH", "WETH", "USDG"].includes((r.symbol ?? "").toUpperCase())).slice(0, 80).map((r) => ({ address: r.token, symbol: r.symbol ?? "?", name: r.name ?? "", price: r.price ?? null, change: r.change ?? null, volume: r.volume })),
  ];
  // ETH and WETH carry the price the trending list read for ether
  const eth = (j.rows ?? []).find((r) => (r.symbol ?? "").toUpperCase() === "ETH" || (r.symbol ?? "").toUpperCase() === "WETH");
  for (const b of BASES) if (b.symbol !== "USDG" && eth?.price) (b.price = eth.price), (b.change = eth.change ?? null);
  if (rows.length) cache = { at: Date.now(), rows, ely };
  return rows;
}

const OUR_TOKEN = "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1";

/** One side picker: a dialog with search, popular tokens and a list with prices. */
function AssetPicker({ value, onChange, label, id, ely }: { value: Pick; onChange: (p: Pick) => void; label: string; id: string; ely: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Row[] | null>(null);
  const [popular, setPopular] = useState<Row[]>([]);
  const [kind, setKind] = useState<"all" | "base" | "stocks" | "tokens">("all");

  useEffect(() => {
    if (!open) return;
    void loadPopular(ely).then(setPopular);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open, ely]);

  useEffect(() => {
    const v = q.trim();
    if (!v) {
      void Promise.resolve().then(() => setFound(null));
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/assets?q=${encodeURIComponent(v)}`);
        const j = (await r.json()) as { items?: { address: string; symbol: string | null; name: string | null }[] };
        // the real $CORBEL first; copies of our name are kept but marked (2026-11-30: eight identical rows)
        const rows = (j.items ?? []).map((it) => ({ address: it.address, symbol: it.symbol ?? short(it.address), name: it.name ?? "", price: null, change: null, volume: null }));
        setFound([...rows.filter((r) => r.address.toLowerCase() === OUR_TOKEN), ...rows.filter((r) => r.address.toLowerCase() !== OUR_TOKEN)]);
      } catch {
        setFound([]);
      }
    }, 220);
    return () => clearTimeout(t);
  }, [q]);

  const choose = (r: Row) => {
    const key = r.address === NATIVE ? "ETH" : r.address === USDG ? "USDG" : r.address === WETH ? "WETH" : r.address;
    onChange({ key, symbol: r.symbol, name: r.name });
    setOpen(false);
    setQ("");
  };
  const seen = new Set<string>();
  const BASES = basesNow(ely);
  const every = [...BASES, ...popular].filter((r) => (seen.has(r.address.toLowerCase()) ? false : (seen.add(r.address.toLowerCase()), true)));
  const list = found ?? (kind === "base" ? BASES : kind === "stocks" ? every.filter((r) => r.stock) : kind === "tokens" ? every.filter((r) => !r.stock && !BASES.includes(r)) : every);
  const isOn = (r: Row) => value.key.toLowerCase() === r.address.toLowerCase() || value.key === r.symbol;

  return (
    <>
      <button type="button" id={id} aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${value.symbol}`} onClick={() => setOpen(true)} className="m-1.5 flex items-center gap-2 rounded-full border border-[#242424] bg-[#181818] py-1.5 pl-1.5 pr-3 text-[15px] font-semibold text-text hover:border-ui/60">
        <TokenAvatar address={/^0x/.test(value.key) ? value.key : value.key === "USDG" ? USDG : value.key === "ETH" || value.key === "HYPE" ? NATIVE : ely ? WHYPE : WETH} symbol={value.symbol} size={26} />
        <span className="max-w-[8rem] truncate">{value.symbol}</span>
        <span aria-hidden className="text-[12px] text-muted">▾</span>
      </button>
      {open && (
        <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/60 px-4 pt-[10vh] backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div role="dialog" aria-label={`Choose ${label.toLowerCase()}`} className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#242424] bg-[#101010] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
            <div className="flex items-center gap-3 border-b border-[#242424] px-5 py-4">
              <span aria-hidden className="text-muted">⌕</span>
              <label htmlFor={`${id}-q`} className="sr-only">Search by name, ticker or contract address</label>
              <input id={`${id}-q`} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, ticker or contract address" spellCheck={false} autoComplete="off" className="min-w-0 flex-1 bg-transparent text-[16px] text-text outline-none placeholder:text-muted" />
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full bg-[#181818] text-muted hover:text-text">×</button>
            </div>
            {!found && (
              <div className="px-5 pt-4">
                <p className="text-[13px] text-muted"><span className="font-semibold text-text">Popular</span> tokens</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[...BASES, ...popular.filter((r) => !r.stock && (r.volume ?? 0) > 0).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)).slice(0, 5), ...popular.filter((r) => r.stock).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)).slice(0, 6)].map((r) => (
                    <button key={r.address} type="button" onClick={() => choose(r)} className={cx("flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-[14px] font-medium", isOn(r) ? "border-leaf/60 bg-leaf/10 text-text" : "border-[#242424] bg-[#181818] text-text hover:border-ui/60")}>
                      <TokenAvatar address={r.address} symbol={r.symbol} stock={r.stock} size={24} />
                      {r.symbol}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex items-center justify-between px-5 pb-1 pt-4">
              <p className="text-[13px] text-muted"><span className="font-semibold text-text">{list.length}</span> {found ? "found" : "tokens"}{!found && popular.length === 0 ? " · loading the market…" : ""}</p>
              {!found && (
                <div className="flex gap-1 rounded-full bg-[#181818] p-[3px] text-[12px]">
                  {(
                    [
                      ["all", "All"],
                      ["base", "Base"],
                      ["stocks", "Stocks"],
                      ["tokens", "Tokens"],
                    ] as const
                  ).map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setKind(k)} className={cx("rounded-full px-2.5 py-1", kind === k ? "bg-[#282828] text-text" : "text-muted hover:text-text")}>
                      {l}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <ul className="max-h-[50vh] overflow-y-auto px-2 pb-2">
              {found && found.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-muted">Nothing indexed under that. Paste the full contract address.</li>}
              {list.map((r) => (
                <li key={r.address}>
                  <div className={cx("flex items-center gap-3 rounded-xl px-3 py-2.5", isOn(r) ? "bg-[#181818]" : "hover:bg-[#161616]")}>
                    <button type="button" onClick={() => choose(r)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <TokenAvatar address={r.address} symbol={r.symbol} stock={r.stock} size={38} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-text">{r.symbol}</span>
                        <span className="block truncate text-[12px] text-muted">
                          {r.address.toLowerCase() === OUR_TOKEN && <span className="mr-1.5 rounded bg-leaf/15 px-1 font-mono text-[10.5px] text-leaf">Official</span>}
                          {r.address.toLowerCase() !== OUR_TOKEN && /corbel/i.test(`${r.symbol} ${r.name}`) && <span className="mr-1.5 rounded bg-flesh/15 px-1 font-mono text-[10.5px] text-flesh">Not ours</span>}
                          {r.address !== NATIVE ? `${r.name ? `${r.name} · ` : ""}${short(r.address)}` : r.name}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-mono text-[14px] text-text">{r.price ? pxS(r.price) : "—"}</span>
                        <span className={cx("block font-mono text-[12px]", r.change == null ? "text-muted" : r.change >= 0 ? "text-leaf" : "text-flesh")}>{r.change == null ? (r.volume ? usdS(r.volume) : "—") : `${r.change >= 0 ? "+" : ""}${r.change.toFixed(1)}%`}</span>
                      </span>
                      {isOn(r) && <span aria-hidden className="text-leaf">✓</span>}
                    </button>
                    {r.address !== NATIVE && (
                      <Link href={`/app/trade/terminal?token=${r.address}`} aria-label={`${r.symbol} chart`} title="Open the chart" className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-[#202020] hover:text-leaf">↗</Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

/** The best route in one line: each pool kind and its fee, in order. */
function routeLine(r: Route) {
  const fee = (f: number | null | undefined) => (f === null || f === undefined ? "" : ` ${Number((f / 10_000).toPrecision(2))}%`);
  return r.hops
    .filter((h) => h.venue !== "unwrap")
    .map((h) => `${h.venue === "v4" ? "Uniswap v4" : "V2"}${fee(h.fee)}`)
    .join(" → ");
}

function RoutePath({ r, q }: { r: Route; q: Q }) {
  // a split: one line per pool with its share of the trade
  if (r.parts)
    return (
      <div className="space-y-1.5">
        {r.parts.map((p) => (
          <div key={p.hop.pool} className="flex items-center gap-2">
            <span className="w-10 shrink-0 font-mono text-[12px] text-leaf">{`${Math.round(p.share * 100)}%`}</span>
            <RoutePath r={{ hops: [p.hop], amountOut: p.amountOut, gas: null, ok: true, reason: null }} q={q} />
          </div>
        ))}
      </div>
    );
  const nodes = [r.hops[0]!.from, ...r.hops.map((h) => h.to)];
  return (
    <ol className="flex flex-wrap items-center gap-y-2 font-mono text-[12px]">
      {nodes.map((n, i) => (
        <li key={`${n}-${i}`} className="flex items-center">
          <span className={cx("border px-2 py-1", i === 0 || i === nodes.length - 1 ? "border-leaf/50 text-text" : "border-line text-muted")}>{symFor(n, q)}</span>
          {i < r.hops.length && (
            <span className="flex items-center px-1.5 text-muted">
              <span aria-hidden>─</span>
              <span className="mx-1 whitespace-nowrap uppercase">
                {r.hops[i]!.label ?? (r.hops[i]!.venue === "unwrap" ? "unwrap" : `${r.hops[i]!.venue === "v2" ? "V2" : "v4"} ${feeText(r.hops[i]!)}`)}
                {r.hops[i]!.hooked && (r.hops[i]!.key?.hooks ? <span className={hookKnown(r.hops[i]!.key!.hooks) ? "text-text" : "text-muted"}>{` · ${hookName(r.hops[i]!.key!.hooks)}`}</span> : " · hook")}
              </span>
              <span aria-hidden>→</span>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Trade → Quote. The browser only calls /api/quote; every route is simulated with eth_call. */
export function Quote() {
  const ely = useNet() === "elysium";
  const [from, setFrom] = useState<Pick>(PRESETS[0]!);
  const [to, setTo] = useState<Pick>(PRESETS[1]!);
  const [amount, setAmount] = useState("0.1");
  const [slip, setSlip] = useState<(typeof SLIPS)[number]["id"]>("0.01");
  const [q, setQ] = useState<Q | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [age, setAge] = useState(0);
  const [side, setSide] = useState<"routes" | "size" | "chart" | "token" | "activity">("routes");
  const acts = useActs();
  const { linked } = useLinked();
  const [inverse, setInverse] = useState(false);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [bal, setBal] = useState<number | null>(null);
  const stamp = useRef(0);
  // gas paid in the stablecoin: opened by the old "Swap without ETH" address (?gasless=1) or from the ticket
  const [gasless, setGasless] = useState(false);
  // the market (routes, size, chart, token, activity) opens beside the ticket, so the ticket stays the one thing in view
  const [panel, setPanel] = useState(false);
  useEffect(() => {
    if (!panel) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPanel(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [panel]);
  // the way out (roadmap: exit value next to the buy): what selling the amount you get straight back returns, quoted
  // on the same routes a moment after the buy quote
  const [back, setBack] = useState<{ key: string; out: number | null } | null>(null);
  const backKey = q && q.best !== null && q.routes[q.best]?.amountOut ? `${q.to.address}|${q.from.address}|${q.routes[q.best]!.amountOut}` : null;
  useEffect(() => {
    if (!q || !backKey || q.best === null) return;
    let off = false;
    const outRaw = q.routes[q.best]!.amountOut!;
    const amt = (Number(outRaw) / 10 ** q.to.decimals).toPrecision(12).replace(/\.?0+$/, "");
    const t = setTimeout(() => {
      fetch(`/api/quote?from=${encodeURIComponent(q.to.address)}&to=${encodeURIComponent(q.from.address)}&amount=${encodeURIComponent(amt)}`)
        .then((r) => r.json() as Promise<Q>)
        .then((j) => {
          if (off) return;
          const b = j.best !== null && j.routes?.[j.best]?.amountOut ? Number(j.routes[j.best]!.amountOut) / 10 ** j.to.decimals : null;
          setBack({ key: backKey, out: b });
        })
        .catch(() => !off && setBack({ key: backKey, out: null }));
    }, 600);
    return () => {
      off = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- backKey holds the quote that matters
  }, [backKey]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("gasless") === "1") void Promise.resolve().then(() => setGasless(true));
  }, []);
  const live = useRef(false);
  const inflight = useRef(false);
  const retryAt = useRef(0);

  const run = useCallback(async (f: Pick, t: Pick, a: string, quiet = false) => {
    if (!a || Number(a) <= 0) return;
    // one background refresh at a time: a slow quote must not start a new one every tick
    if (quiet && inflight.current) return;
    inflight.current = true;
    if (!quiet) setBusy(true);
    try {
      const url = `/api/quote?from=${encodeURIComponent(f.key)}&to=${encodeURIComponent(t.key)}&amount=${encodeURIComponent(a)}${quiet ? "" : "&ask=1"}`;
      let r = await fetch(url, { cache: "no-store" });
      if (r.status === 502 || r.status === 429) {
        // one quiet retry: a busy RPC usually answers the second time; a full rate bucket refills in a few seconds
        const wait = r.status === 429 ? Math.min(8, Number(r.headers.get("retry-after")) || 3) * 1000 : 1200;
        await new Promise((res) => setTimeout(res, wait));
        r = await fetch(url, { cache: "no-store" });
      }
      const j = await r.json();
      if (!r.ok) throw new Error((j as { error: string }).error);
      const res = j as Q;
      setQ(res);
      setErr(null);
      // a side picked by address (shared link, pasted) gets its on-chain ticker
      if (f.symbol.startsWith("0x")) setFrom((p) => (p.key === f.key ? { ...p, symbol: res.from.symbol } : p));
      if (t.symbol.startsWith("0x")) setTo((p) => (p.key === t.key ? { ...p, symbol: res.to.symbol } : p));
      // a quote served from the server's last reading carries its age: the ring shows it, and the next reading comes at once
      const served = (res as Q & { age?: number }).age;
      stamp.current = Date.now() - (served ? Math.min(served, 600) * 1000 : 0);
      // the server is reading the next one now: ask again in a few seconds, not every tick
      if (served) retryAt.current = Date.now() + 4_000;
      live.current = true;
      try {
        const u = new URL(window.location.href);
        u.searchParams.set("from", f.key);
        u.searchParams.set("to", t.key);
        u.searchParams.set("amount", a);
        window.history.replaceState(null, "", u);
      } catch {
        /* fine */
      }
    } catch (e) {
      // a background refresh that fails keeps the last good quote on screen; the ring shows its age, the next tick tries again
      if (quiet && live.current) {
        retryAt.current = Date.now() + 5_000;
        return;
      }
      setErr(/Unexpected token|not valid JSON|Failed to fetch/i.test((e as Error).message) ? "The server did not answer in time. Try again in a minute." : (e as Error).message || "No answer. Try again.");
      live.current = false;
    } finally {
      inflight.current = false;
      if (!quiet) setBusy(false);
    }
  }, []);

  // shared links: ?from=&to=&amount=
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const f = p.get("from"),
      t = p.get("to"),
      a = p.get("amount");
    if (!f || !t) {
      // no shared link: show a live quote for the default pair, so the panel is never empty
      if (!document.cookie.includes("corbel_net=elysium")) void Promise.resolve().then(() => run(PRESETS[0]!, PRESETS[1]!, "0.1"));
      return;
    }
    const pick = (k: string): Pick => PRESETS.find((x) => x.key === k.toUpperCase()) ?? { key: k, symbol: short(k) };
    void Promise.resolve().then(() => {
      setFrom(pick(f));
      setTo(pick(t));
      if (a) setAmount(a);
      void run(pick(f), pick(t), a ?? "0.1");
    });
  }, [run]);

  // dollar prices: ETH and WETH from the market list, USDG at 1, every trending token and stock token by its price
  useEffect(() => {
    if (ely) return;
    let off = false;
    void Promise.resolve().then(() => !off && setPrices((p) => ({ [USDG.toLowerCase()]: 1, ...p })));
    // ether's dollar price at once from one cached quote of 1 ETH into USDG; the market list (slow on a cold server) adds the rest
    void fetch("/api/quote?from=ETH&to=USDG&amount=1")
      .then((r) => r.json())
      .then((j: { routes?: { amountOut: string | null }[]; best?: number | null }) => {
        const o = j.best != null ? j.routes?.[j.best]?.amountOut : null;
        if (!off && o) setPrices((p) => ({ [NATIVE]: Number(o) / 1e6, [WETH]: Number(o) / 1e6, ...p }));
      })
      .catch(() => undefined);
    void loadPopular(false).then((rows) => {
      if (off) return;
      const m: Record<string, number> = {};
      for (const r of [...BASES, ...rows]) if (r.price) m[r.address.toLowerCase()] = r.price;
      setPrices((p) => ({ ...p, ...m }));
    });
    return () => {
      off = true;
    };
  }, [ely]);

  // the wallet's balance of what it pays with, for "Max"; read again after a swap lands (2026-11-30: it stayed stale)
  const [swapped, setSwapped] = useState(0);
  useEffect(() => {
    const on = () => setSwapped((n) => n + 1);
    window.addEventListener("corbel:swapped", on);
    return () => window.removeEventListener("corbel:swapped", on);
  }, []);
  useEffect(() => {
    const who = linked?.address;
    if (!who) return void Promise.resolve().then(() => setBal(null));
    const token = from.key === "ETH" || from.key === "HYPE" ? NATIVE : from.key === "USDG" ? USDG : from.key === "WETH" ? WETH : from.key;
    if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return;
    let off = false;
    void fetch(`/api/balance?address=${who}&token=${token}`)
      .then((r) => r.json())
      .then((j: { amount?: number }) => !off && setBal(typeof j.amount === "number" ? j.amount : null))
      .catch(() => !off && setBal(null));
    return () => {
      off = true;
    };
  }, [linked?.address, from.key, swapped]);

  // on Elysium the default pair is HYPE into the busiest token
  useEffect(() => {
    if (!ely || new URLSearchParams(window.location.search).get("from")) return;
    let off = false;
    void fetch("/api/trending")
      .then((r) => r.json())
      .then((j: { rows?: { token: string; symbol: string | null }[] }) => {
        const top = j.rows?.[0];
        if (off || !top) return;
        const f = { key: "ETH", symbol: "HYPE" }, t = { key: top.token, symbol: top.symbol ?? short(top.token) };
        setFrom(f);
        setTo(t);
        void run(f, t, "0.1");
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [ely, run]);

  // live: re-quote quietly every 15 s while the inputs stay put
  useEffect(() => {
    const id = setInterval(() => {
      setAge(stamp.current ? Math.round((Date.now() - stamp.current) / 1000) : 0);
      if (live.current && !document.hidden && Date.now() - stamp.current > REFRESH_MS && Date.now() > retryAt.current) void run(from, to, amount, true);
    }, 1000);
    return () => clearInterval(id);
  }, [from, to, amount, run]);

  const invalidate = () => {
    live.current = false;
    setQ(null);
  };
  // edits re-quote by themselves after a short pause, so the panel never sits idle
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = setTimeout(() => void run(from, to, amount), 600);
    return () => clearTimeout(id);
  }, [from, to, amount, run]);
  const flip = () => {
    setFrom(to);
    setTo(from);
    invalidate();
  };

  const best = q && q.best !== null ? q.routes[q.best]! : null;
  const outN = best && q ? units(best.amountOut!, q.to.decimals) : null;
  const inN = q ? units(q.amountIn, q.from.decimals) : null;
  const minOut = outN !== null ? outN * (1 - Number(slip)) : null;
  const gasEth = best?.gas && q ? (best.gas * Number(q.gasPriceWei)) / 1e18 : null;
  const others = q ? q.routes.filter((_, i) => i !== q.best) : [];
  const impact = q?.impact == null ? null : Math.max(0, q.impact);
  const impactTone = impact === null ? undefined : impact < 0.01 ? "good" : impact < 0.05 ? "mid" : "bad";
  const priceOf = (a: string | undefined) => (!a ? null : a.toLowerCase() === NATIVE ? (prices[NATIVE] ?? prices[WETH] ?? null) : (prices[a.toLowerCase()] ?? null));
  const inUsd = q && inN !== null && priceOf(q.from.address) !== null ? inN * priceOf(q.from.address)! : null;
  const outUsd = q && outN !== null ? (priceOf(q.to.address) !== null ? outN * priceOf(q.to.address)! : inUsd !== null ? inUsd * (1 - (impact ?? 0)) : null) : null;
  const ethUsd = priceOf(NATIVE);
  const gasUsd = gasEth !== null && ethUsd !== null && !ely ? gasEth * ethUsd : null;
  const left = Math.max(0, Math.ceil((REFRESH_MS - age * 1000) / 1000));
  // selling the stablecoin for the gas coin: the case where gas can be paid in the stablecoin
  const fs = from.symbol.toUpperCase(), ts = to.symbol.toUpperCase();
  const stableToGas = ely ? fs === "USDC" && (ts === "HYPE" || ts === "WHYPE") : fs === "USDG" && (ts === "ETH" || ts === "WETH");

  return (
    <div className="mx-auto w-full max-w-[34rem]">
      <Instrument
        code="T-01"
        title="Ticket"
        busy={busy}
        status={<Led tone={err ? "bad" : q ? "on" : "off"} live={(!!q || busy) && !err} label={err ? "Paused" : q ? `Live · ${age}s` : busy ? "Simulating" : "Idle"} />}
        foot={
          <>
            <span>Simulated · nothing signed</span>
            <span>
              <kbd className="k">Enter</kbd> quote
            </span>
          </>
        }
      >
        <form
          className="space-y-px bg-line"
          onSubmit={(e) => {
            e.preventDefault();
            void run(from, to, amount);
          }}
        >
          <div className="bg-bg p-4">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="q-amt" className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">
                You pay
              </label>
              {bal !== null && (
                <span className="flex items-center gap-2 font-mono text-[12px] text-muted">
                  {`Balance ${sig(bal)}`}
                  <button
                    type="button"
                    disabled={bal <= 0}
                    onClick={() => {
                      // ETH keeps a little for the network fee
                      const max = from.key === "ETH" ? Math.max(0, bal - 0.0005) : bal;
                      setAmount(String(Number(max.toPrecision(10))));
                      invalidate();
                    }}
                    className="rounded-md border border-line px-1.5 py-px text-[11px] font-semibold text-text hover:border-leaf hover:text-leaf disabled:opacity-40"
                  >
                    Max
                  </button>
                </span>
              )}
            </div>
            <div className="ifield mt-2 h-16">
              <input
                id="q-amt"
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""));
                  invalidate();
                }}
                className="px-4 font-display text-3xl tabular-nums text-text"
                autoComplete="off"
              />
              <AssetPicker
                id="q-from"
                ely={ely}
                label="Pay with"
                value={from}
                onChange={(p) => {
                  setFrom(p);
                  invalidate();
                }}
              />
            </div>
            <p className="mt-1.5 h-4 font-mono text-[12px] text-muted">{dollars(inUsd) ? `≈ ${dollars(inUsd)}` : ""}{bal !== null && inN !== null && inN > bal ? <span className="ml-2 text-flesh">more than you hold</span> : null}</p>
          </div>
          <div className="relative flex h-0 items-center justify-center">
            <button type="button" onClick={flip} aria-label="Swap sides" className="absolute z-10 grid size-9 place-items-center border border-line bg-surface font-mono text-sm text-text transition-colors hover:border-ui/60 hover:text-leaf">
              ⇅
            </button>
          </div>
          <div className="bg-bg p-4">
            <span className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">You get</span>
            <div className="ifield mt-2 h-16">
              <output htmlFor="q-amt q-from q-to" aria-live="polite" className={cx("flex min-w-0 flex-1 items-center truncate px-4 font-display text-3xl tabular-nums", outN === null ? "text-muted" : "text-text")}>
                {outN === null ? "—" : <CountUp value={outN} fmt={(x) => fmtNum(x)} ms={450} />}
              </output>
              <AssetPicker
                id="q-to"
                ely={ely}
                label="Receive"
                value={to}
                onChange={(p) => {
                  setTo(p);
                  invalidate();
                }}
              />
            </div>
            <p className="mt-1.5 h-4 font-mono text-[12px] text-muted">{dollars(outUsd) ? `≈ ${dollars(outUsd)}${inUsd && outUsd ? ` (${((outUsd / inUsd - 1) * 100).toFixed(2)}%)` : ""}` : ""}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 bg-bg p-4">
            <span className="flex items-center gap-3">
              <span className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">Slippage</span>
              <Seg label="Slippage" value={slip} options={SLIPS} onChange={setSlip} />
            </span>
            <button type="submit" disabled={busy} title="Quotes by itself as you type and every 15 seconds. Tap to refresh now." aria-label={busy ? "Simulating" : `Refresh now (next in ${left} s)`} className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 font-mono text-[12px] text-muted hover:border-leaf hover:text-text">
              <svg viewBox="0 0 20 20" className={cx("h-4 w-4 -rotate-90", busy && "animate-spin")} aria-hidden>
                <circle cx="10" cy="10" r="8" fill="none" stroke="#2a2a2a" strokeWidth="2.4" />
                <circle cx="10" cy="10" r="8" fill="none" stroke="var(--color-leaf, #6fe7a8)" strokeWidth="2.4" strokeDasharray={50.27} strokeDashoffset={busy || !q ? 38 : 50.27 * (1 - left / (REFRESH_MS / 1000))} strokeLinecap="round" className="transition-[stroke-dashoffset] duration-1000 ease-linear" />
              </svg>
              {busy ? "Simulating" : q ? `${left}s` : "Quote"}
            </button>
          </div>
        </form>

        {err && <p className="border-t border-line bg-flesh-deep/50 px-4 py-3 text-sm text-text">{err}</p>}

        <div className="grid grid-cols-2 gap-px border-t border-line bg-line">
          <Readout label="Minimum received" value={minOut === null ? "—" : fmtNum(minOut)} sub={q ? `${q.to.symbol} at ${Number(slip) * 100}% slippage` : "after a quote"} dim={minOut === null} />
          <button type="button" onClick={() => setInverse((v) => !v)} title="Flip the rate" className="min-w-0 bg-bg text-left hover:bg-[#121212]">
            <Readout label="Rate · tap to flip" value={outN !== null && inN ? sig(inverse ? inN / outN : outN / inN) : "—"} sub={q ? (inverse ? `${q.from.symbol} per ${q.to.symbol}` : `${q.to.symbol} per ${q.from.symbol}`) : "—"} dim={outN === null} />
          </button>
          <div className="min-w-0 bg-bg p-4 sm:p-5">
            <p className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">Price impact</p>
            <p className={cx("mt-2.5 font-display text-xl tabular-nums sm:text-[1.75rem]", impact === null ? "text-muted" : impactTone === "bad" ? "text-flesh" : "text-text")}>{impact === null ? "—" : impact < 0.0001 ? "< 0.01%" : `${(impact * 100).toFixed(2)}%`}</p>
            <div className="mt-3">
              <Meter label="Price impact" value={impact === null ? 0 : Math.min(1, impact / 0.1)} tone={impactTone} />
            </div>
          </div>
          <Readout label="Network cost" value={gasUsd !== null ? dollars(gasUsd)! : gasEth === null ? "—" : `${sig(gasEth)} ${ely ? "HYPE" : "ETH"}`} sub={best?.gas ? `${gasEth !== null ? `${sig(gasEth)} ` : ""}${ely ? "HYPE" : "ETH"} · ${best.gas.toLocaleString("en")} gas` : "—"} dim={gasEth === null} />
        </div>
        {q && outN !== null && inN !== null && (
          <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-[12.5px]">
            <span className="text-muted">The way out</span>
            {back && back.key === backKey && back.out !== null ? (
              (() => {
                const loss = 1 - back.out / inN;
                return (
                  <span className="text-right">
                    <span className="text-muted">{`Selling ${fmtNum(outN)} ${q.to.symbol} straight back returns `}</span>
                    <span className="font-mono text-text">{`${fmtNum(back.out)} ${q.from.symbol}`}</span>
                    <span className={cx("ml-1.5 font-mono", loss > 0.05 ? "text-flesh" : loss > 0.01 ? "text-[#e3b341]" : "text-leaf")}>{`(${loss >= 0 ? "−" : "+"}${(Math.abs(loss) * 100).toFixed(2)}%)`}</span>
                  </span>
                );
              })()
            ) : (
              <span className="font-mono text-muted">{back && back.key === backKey ? "no route back" : "quoting the sell…"}</span>
            )}
          </div>
        )}
        {q && amount && !gasless && (
          <div className="border-t border-line px-4 pb-4">
            <SwapButton from={from.key} to={to.key} amount={amount} slippage={Number(slip)} />
          </div>
        )}
        {/* no ETH for gas: selling the stablecoin for the gas coin can be paid in the stablecoin itself, through a relayer
            (what was "Swap without ETH") */}
        {(gasless || stableToGas) && (
          <div className="border-t border-line px-4 py-3">
            <button type="button" aria-expanded={gasless} onClick={() => setGasless((v) => !v)} className="flex w-full items-center justify-between text-left text-[13px]">
              <span className="text-text">{ely ? "No HYPE for gas? Pay it in USDC" : "No ETH for gas? Pay it in USDG"}</span>
              <span className="font-mono text-[12px] text-muted">{gasless ? "close" : "open"}</span>
            </button>
            {gasless && (
              <div className="mt-3">
                <GaslessWallet />
              </div>
            )}
          </div>
        )}
      </Instrument>

      {/* under the ticket: the best route in one line, which opens the market, and the two prices */}
      <button
        type="button"
        onClick={() => setPanel(true)}
        aria-expanded={panel}
        aria-controls="q-market"
        className="group mt-3 flex w-full items-center justify-between gap-3 border border-line bg-surface px-4 py-3 text-left transition-[border-color,background-color] duration-200 hover:border-leaf/60 hover:bg-[#111]"
      >
        <span className="min-w-0">
          <span className="block font-mono text-[11.5px] uppercase tracking-[0.1em] text-muted">{q ? `Best of ${q.routes.filter((r) => r.ok).length} routes` : busy ? "Simulating every route" : "Routes"}</span>
          <span className="mt-1 block truncate text-[14px] text-text">{q && best ? routeLine(best) : "Pick two assets and an amount"}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 font-mono text-[12px] text-leaf">
          Routes, chart, token
          <span aria-hidden className="transition-transform duration-200 group-hover:translate-x-1">→</span>
        </span>
      </button>
      {q && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {[q.from, q.to].map((t) => {
            const p = priceOf(t.address);
            return (
              <div key={t.address} className="flex items-center gap-3 border border-line bg-surface px-4 py-3">
                <TokenAvatar address={t.address} symbol={t.symbol} size={28} />
                <span className="min-w-0">
                  <span className="block truncate text-[14px] text-text">{t.symbol}</span>
                  <span className="block font-mono text-[12.5px] tabular-nums text-muted">{dollars(p) ?? "—"}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {panel &&
        createPortal(
          <div className="fixed inset-0 z-[70] flex justify-end">
            <button type="button" aria-label="Close the market" onClick={() => setPanel(false)} className="qx-scrim absolute inset-0 bg-black/55" />
            <div id="q-market" role="dialog" aria-label="Market" className="qx-drawer relative h-full w-full max-w-[46rem] overflow-y-auto border-l border-line bg-bg">
              <button type="button" onClick={() => setPanel(false)} aria-label="Close" className="absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center border border-line bg-surface text-muted hover:text-text">
                ×
              </button>
      <Instrument
        code="T-02"
        title={q ? `${q.from.symbol} → ${q.to.symbol}` : "Market"}
        busy={busy}
        status={q && <Led label={`Block #${Number(q.block).toLocaleString("en")} · ${(q.ms / 1000).toFixed(1)} s`} />}
        foot={
          <>
            <span>{ely ? "Every pool of the token on Elysium: V2, V3 forks, Uniswap v4 and the launchpad." : "Direct, and through ETH or USDG. V2 and v4."}</span>
            {q && q.to.address.toLowerCase() !== NATIVE && q.to.address.toLowerCase() !== USDG && q.to.address.toLowerCase() !== WETH && (
              <Link href={`/app/trade/check?q=${q.to.address}`} className="text-ui underline decoration-ui/30 underline-offset-4 hover:decoration-ui">
                Check {q.to.symbol} before you buy →
              </Link>
            )}
          </>
        }
      >
        {q && <QuoteSummary q={q} />}
        <div role="tablist" aria-label="Market views" className="no-scrollbar flex gap-1 overflow-x-auto whitespace-nowrap border-b border-line px-3 py-2">
          {(
            [
              ["routes", "Routes", q ? String(q.routes.length) : null],
              ["size", "Size impact", null],
              ["chart", "Chart", q ? subjectOf(q).symbol : null],
              ["token", "Token", q ? subjectOf(q).symbol : null],
              ["activity", "Activity", acts.length ? String(acts.length) : null],
            ] as const
          ).map(([id, label, badge]) => (
            <button key={id} type="button" role="tab" aria-selected={side === id} onClick={() => setSide(id)} className={cx("flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium", side === id ? "bg-[#202020] text-text" : "text-muted hover:text-text")}>
              {label}
              {badge && <span className="rounded-full bg-[#181818] px-1.5 font-mono text-[12px] text-muted">{badge}</span>}
            </button>
          ))}
        </div>
        {side === "size" && q && <SizeLadder q={q} from={from.key} to={to.key} amount={amount} />}
        {side === "chart" && q && <PairChart key={subjectOf(q).address} token={subjectOf(q).address} symbol={subjectOf(q).symbol} />}
        {side === "token" && q && <PairToken key={subjectOf(q).address} token={subjectOf(q).address} symbol={subjectOf(q).symbol} />}
        {side === "activity" && (
          <div className="divide-y divide-line">
            <MySwaps />
            {q && <ChainActivity key={subjectOf(q).address} token={subjectOf(q).address} symbol={subjectOf(q).symbol} />}
          </div>
        )}
        {side !== "routes" && side !== "activity" && !q && <Idle>{busy ? "Simulating every route…" : "Pick two assets and an amount."}</Idle>}
        {side === "routes" && (
          <>
        {!q && !busy && <Idle>Pick two assets and an amount. Each route runs as a real swap inside a simulation.</Idle>}
        {!q && busy && <Idle>Simulating every route…</Idle>}
        {q && q.routes.length === 0 && <Idle>{ely ? "No pool of this token on Elysium took the swap." : "No pool connects these two, directly or through ETH or USDG."}</Idle>}
        {q && best && <RouteFlow route={best} sym={(a) => symFor(a, q)} fromSym={q.from.symbol} toSym={q.to.symbol} fmtOut={(raw) => fmtNum(units(raw, q.to.decimals))} />}
        {q && q.routes.length > 0 && (
          <ul className="max-h-[32rem] divide-y divide-line overflow-auto">
            {[...(best ? [best] : []), ...others.filter((r) => !outN || !r.amountOut || units(r.amountOut, q.to.decimals) >= outN * 0.01)].map((r, i) => {
              const isBest = r === best;
              const out = r.amountOut ? units(r.amountOut, q.to.decimals) : null;
              const vsBest = out !== null && outN ? out / outN - 1 : null;
              return (
                <li key={i} className={cx("irow grid gap-2 px-4 py-2.5 sm:grid-cols-[1fr_auto] sm:items-center", isBest && "bg-[color-mix(in_oklab,var(--leaf)_7%,transparent)]")}>
                  <div className="min-w-0">
                    <div className="mb-1 flex items-center gap-2 font-medium text-[12px] uppercase tracking-[0.08em]">
                      {r.parts && <span className="rounded border border-leaf/50 px-1.5 text-[11px] text-leaf">split</span>}
                      {isBest ? <span className="bg-leaf px-1.5 py-0.5 text-bg">Best</span> : r.ok ? <span className="text-muted">Alt</span> : <span className="text-flesh">No fill</span>}
                      {!ely && r.ok && !canSign(r) && <span className="rounded border border-line px-1.5 text-[11px] normal-case tracking-normal text-muted" title="This route mixes pool kinds: the swap button signs the best route it can.">quote only</span>}
                      <span className="text-muted">
                        {r.parts ? `${r.parts.length} pools` : `${r.hops.filter((h) => h.venue !== "unwrap").length} hop${r.hops.filter((h) => h.venue !== "unwrap").length > 1 ? "s" : ""}`}
                      </span>
                    </div>
                    <RoutePath r={r} q={q} />
                    {!r.ok && r.reason && <p className="mt-2 text-xs text-muted">{r.reason}</p>}
                  </div>
                  <div className="text-left sm:text-right">
                    <p className={cx("text-[15px] tabular-nums", r.ok ? "text-text" : "text-muted")}>
                      {out === null ? "—" : fmtNum(out)}
                      {out !== null && outUsd !== null && outN ? <span className="ml-2 font-mono text-[12px] text-muted">{dollars((out / outN) * outUsd)}</span> : null}
                    </p>
                    <p className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">
                      {isBest ? q.to.symbol : vsBest !== null ? `${(vsBest * 100).toFixed(2)}% vs best` : q.to.symbol}
                      {r.gas ? ` · ${r.gas.toLocaleString("en")} gas` : ""}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {q && outN ? (() => {
          const dust = others.filter((r) => r.amountOut && units(r.amountOut, q.to.decimals) < outN * 0.01).length;
          return dust ? <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-muted">{`${dust} more pool${dust === 1 ? "" : "s"} pay less than 1% of the best: almost no liquidity, left out.`}</p> : null;
        })() : null}
          </>
        )}
      </Instrument>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
