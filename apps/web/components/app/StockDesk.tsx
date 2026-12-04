"use client";

import { WatchButton } from "./WatchButton";
import { TokenAvatar } from "./TokenAvatar";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Idle, fmtNum, short } from "./kit";
import { Panel, Toggle } from "./stocks/Workspace";
import { Moves, Spark } from "./stocks/Rows";

type Row = { address: string; symbol: string; name: string; pools: number; price: number | null; via: string[]; keep10: number | null; market?: { price: number | null; liquidity: number; volume: number; change: number | null } | null };
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
type Lookalike = { address: string; symbol: string; name: string; pools: number };
type Desk = { block: string; at: number; rows: Row[]; lookalikes: Lookalike[]; checked: number; ms: number; stale?: boolean };

const SORTS = [
  { id: "pools", label: "Volume" },
  { id: "gap", label: "Off the close" },
  { id: "price", label: "Price" },
  { id: "az", label: "A–Z" },
] as const;

/** The chain price against the share's last regular-session close, from the weekend-gap read. */
type Gap = { token: string; close: number | null; gap: number | null; liquidity: number | null; deep?: boolean | null };

/**
 * What kind of asset a token stands for, read from its own name. Pre-IPO is a short list of companies with no public
 * listing; everything else follows the words the issuer put in the name.
 */
type Cat = "stock" | "etf" | "lev" | "commodity" | "bond" | "private";
const CAT_LABEL: Record<Cat, string> = { stock: "Stocks", etf: "ETFs", lev: "Leveraged", commodity: "Commodities", bond: "Bonds", private: "Pre-IPO" };
const CAT_CHIP: Record<Cat, string | null> = { stock: null, etf: "ETF", lev: "LEVERAGED", commodity: "COMMODITY", bond: "BONDS", private: "PRE-IPO" };
const ETF_TICKERS = new Set(["QQQ", "SPY", "VTI", "IWM", "DIA", "VOO", "EWY", "EWT", "GDX", "SPMO"]);
function category(name: string, symbol: string): Cat {
  const n = name.toLowerCase(), t = symbol.toUpperCase().replace(/^WT/, "");
  if (/anthropic|spacex|openai|stripe|databricks|\bxai\b/.test(n)) return "private";
  if (/\b[23]x\b|leveraged|ultrapro|\bbull\b|\bbear\b/.test(n)) return "lev";
  if (/treasury|\bbond|t-bill/.test(n)) return "bond";
  if (/\boil\b|\bgold\b(?! miners)|silver|natural gas|copper|commodit/.test(n) && /fund|etf|trust/.test(n)) return "commodity";
  if (/\betf\b|\bfund\b/.test(n) || ETF_TICKERS.has(t)) return "etf";
  return "stock";
}
type SortId = (typeof SORTS)[number]["id"];
const SHOWS = [
  { id: "all", label: "All" },
  { id: "real", label: "Originals" },
  { id: "fake", label: "Lookalikes" },
] as const;
type ShowId = (typeof SHOWS)[number]["id"];

/** NYSE regular session from the clock alone (no holiday calendar). */
function session(now: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  if (p.weekday === "Sat" || p.weekday === "Sun") return { id: "weekend", label: "Weekend", note: "No mint or burn: tokens float free" } as const;
  const m = Number(p.hour) * 60 + Number(p.minute);
  if (m >= 570 && m < 960) return { id: "open", label: "Market open", note: "Regular session, New York" } as const;
  if (m >= 240 && m < 1200) return { id: "extended", label: "Extended hours", note: "Pre-market or after-hours" } as const;
  return { id: "closed", label: "Market closed", note: "Overnight, New York" } as const;
}

const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
};

/**
 * Stocks → Stock tokens: is this one real? A verdict first (how many carry the issuer code, how many copy them), then
 * one table: each issuer token with its chain price, volume, liquidity and depth, and right under it any lookalike
 * that copies its name, marked with the reason. Colour is meaning: green issuer code, red lookalike, tickers neutral.
 */
export function StockDesk() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortId>("pools");
  const [show, setShow] = useState<ShowId>("all");
  const [now, setNow] = useState(() => new Date());
  const [all, setAll] = useState(false);
  const [cat, setCat] = useState<Cat | "all">("all");
  const [gaps, setGaps] = useState<Map<string, Gap>>(new Map());
  const [gapSrc, setGapSrc] = useState("");

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const r = await fetch("/api/stocks");
        const j = (await r.json()) as Desk & { warming?: boolean; error?: string };
        if (!alive) return;
        if (r.status === 202) timer = setTimeout(load, 6000);
        else if (j.error) setErr(j.error);
        else {
          setDesk(j);
          setErr(null);
          timer = setTimeout(load, 180_000);
        }
      } catch {
        if (alive) setErr("No answer. Try again.");
      }
    };
    void load();
    // the last close of each share, read once with the page
    void fetch("/api/gap")
      .then((r) => (r.status === 200 ? (r.json() as Promise<{ rows?: Gap[]; source?: string }>) : null))
      .then((j) => {
        if (!alive || !j?.rows) return;
        setGaps(new Map(j.rows.map((g) => [g.token.toLowerCase(), g])));
        setGapSrc(j.source ?? "");
      })
      .catch(() => undefined);
    const tick = setInterval(() => setNow(new Date()), 30_000);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, []);

  const offClose = (r: Row) => {
    const g = gaps.get(r.address.toLowerCase());
    return g && g.gap !== null && g.close !== null && (g.deep ?? (g.liquidity ?? 0) >= 1000) ? g.gap : null;
  };
  const counts = new Map<Cat, number>();
  for (const r of desk?.rows ?? []) counts.set(category(r.name, r.symbol), (counts.get(category(r.name, r.symbol)) ?? 0) + 1);
  const CATS = [{ id: "all" as const, label: `All · ${desk?.rows.length ?? 0}` }, ...(Object.keys(CAT_LABEL) as Cat[]).filter((c) => counts.get(c)).map((c) => ({ id: c, label: `${CAT_LABEL[c]} · ${counts.get(c)}` }))];
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = (desk?.rows ?? []).filter((r) => (cat === "all" || category(r.name, r.symbol) === cat) && (!s || r.symbol.toLowerCase().includes(s) || r.name.toLowerCase().includes(s) || r.address.toLowerCase() === s));
    if (sort === "gap") return [...list].sort((a, b) => Math.abs(offClose(b) ?? -1) - Math.abs(offClose(a) ?? -1));
    if (sort === "az") return [...list].sort((a, b) => a.symbol.localeCompare(b.symbol));
    if (sort === "price") return [...list].sort((a, b) => (b.market?.price ?? b.price ?? -1) - (a.market?.price ?? a.price ?? -1));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk, q, sort, cat, gaps]);

  const sess = session(now);
  const priced = desk?.rows.filter((r) => r.price !== null).length ?? 0;
  // each lookalike sits right under the issuer token it copies (same ticker, ignoring a trailing x); the rest at the end
  const base = (s: string) => s.toUpperCase().replace(/X$/, "");
  const fakes = new Map<string, Lookalike[]>();
  for (const l of desk?.lookalikes ?? []) fakes.set(base(l.symbol), [...(fakes.get(base(l.symbol)) ?? []), l]);
  const shown = rows.flatMap((r) => [{ kind: "real" as const, r }, ...(show !== "real" ? (fakes.get(base(r.symbol)) ?? []).map((l) => ({ kind: "fake" as const, l, of: r.symbol })) : [])]);
  const matched = new Set(rows.flatMap((r) => (fakes.get(base(r.symbol)) ?? []).map((l) => l.address)));
  const orphans = show === "real" ? [] : (desk?.lookalikes ?? []).filter((l) => !matched.has(l.address) && (!q.trim() || l.symbol.toLowerCase().includes(q.trim().toLowerCase()) || l.name.toLowerCase().includes(q.trim().toLowerCase())));
  const list = show === "fake" ? [...shown.filter((x) => x.kind === "fake"), ...orphans.map((l) => ({ kind: "fake" as const, l, of: null as string | null }))] : [...shown, ...orphans.map((l) => ({ kind: "fake" as const, l, of: null as string | null }))];

  return (
    <Panel
      title="Stock tokens"
      note={
        desk
          ? `${desk.rows.length} carry the issuer's code · ${priced} priced now · ${desk.lookalikes.length} lookalike${desk.lookalikes.length === 1 ? "" : "s"} · ${sess.label} · block #${Number(desk.block).toLocaleString("en")}`
          : "reading the chain…"
      }
      flush
      right={
        <>
          <label className="sr-only" htmlFor="desk-q">
            Filter by ticker, name or address
          </label>
          <input id="desk-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search NVDA, Apple, 0x…" className="h-8 w-56 min-w-0 rounded-lg border px-3 text-[12.5px] text-text placeholder:text-(--stx-dim)" />
          <Toggle label="Kind" value={cat} options={CATS} onChange={setCat} />
          <Toggle label="Show" value={show} options={SHOWS} onChange={setShow} />
          <Toggle label="Sort" value={sort} options={SORTS} onChange={setSort} />
        </>
      }
      foot={`Price: selling one token to USDG at the latest block. Off the close: that price against the share's last regular-session close${gapSrc ? ` (${gapSrc})` : ""}, shown where the pool holds $1,000 or more. 1h, 1d and 1w: from the swaps on chain, hour by hour. Sell ten keeps: what a sale of ten fetches per token, against the price of one. Kind: read from the token's name.${desk ? ` Updated ${ago(desk.at)}.` : ""}`}
    >
      {err ? (
        <Idle>{err}</Idle>
      ) : !desk ? (
        <ul aria-hidden>
          {Array.from({ length: 10 }, (_, i) => (
            <li key={i} className="grid grid-cols-[2rem_minmax(0,1fr)_7rem_7rem_7rem_8rem] items-center gap-4 border-t border-(--stx-line) px-4 py-3">
              <i className="stx-skel h-6 w-6 rounded-md" />
              <i className="stx-skel w-48" />
              <i className="stx-skel w-full" />
              <i className="stx-skel w-full" />
              <i className="stx-skel w-full" />
              <i className="stx-skel w-full" />
            </li>
          ))}
        </ul>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="stx-table min-w-[1240px]">
            <caption className="sr-only">Issuer stock tokens and their lookalikes, with chain prices in USDG</caption>
            <thead>
              <tr>
                {["#", "Token", "Price", "Off the close", "24h", "1h · 1d · 1w", "24h volume", "Liquidity", "Sell ten keeps", "7 days", ""].map((h, i) => (
                  <th key={i} scope="col" className={cx(i >= 2 && i <= 7 && "num", i === 5 && "w-[11rem]")}>
                    {h || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(all ? list : list.slice(0, 30)).map((x, n) =>
                x.kind === "real" ? (
                  <tr key={x.r.address}>
                    <td className="w-10 font-mono text-[11.5px] text-(--stx-dim)">{rows.indexOf(x.r) + 1}</td>
                    <th scope="row">
                      <span className="flex items-center gap-3">
                        <TokenAvatar address={x.r.address} symbol={x.r.symbol} stock size={28} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-text">{x.r.name}</span>
                            <span title="Carries the issuer's contract code" className="rounded-[4px] bg-leaf/10 px-1 py-px font-mono text-[10px] text-leaf">
                              ISSUER
                            </span>
                            {CAT_CHIP[category(x.r.name, x.r.symbol)] && <span className="rounded-[4px] bg-white/[0.06] px-1 py-px font-mono text-[10px] text-(--stx-muted)">{CAT_CHIP[category(x.r.name, x.r.symbol)]}</span>}
                          </span>
                          <span className="block font-mono text-[11.5px] text-(--stx-dim)">{`${x.r.symbol} · ${x.r.pools} pool${x.r.pools === 1 ? "" : "s"} · ${short(x.r.address)}`}</span>
                        </span>
                      </span>
                    </th>
                    <td className="num text-[13px] font-medium text-text">{x.r.market?.price != null ? `$${fmtNum(x.r.market.price, 2)}` : x.r.price !== null ? fmtNum(x.r.price, 2) : <span className="text-(--stx-dim)">no route</span>}</td>
                    <td className="num">
                      {(() => {
                        const g = offClose(x.r), c = gaps.get(x.r.address.toLowerCase())?.close;
                        return g === null ? (
                          <span className="text-(--stx-dim)">—</span>
                        ) : (
                          <span title="Chain price against the share's last regular-session close">
                            <span className={cx("block text-[13px] font-medium", Math.abs(g) < 0.5 ? "text-text" : g > 0 ? "text-leaf" : "text-flesh")}>{`${g > 0 ? "+" : ""}${g.toFixed(2)}%`}</span>
                            <span className="block text-[11px] text-(--stx-dim)">{`close $${fmtNum(c!, 2)}`}</span>
                          </span>
                        );
                      })()}
                    </td>
                    <td className="num">{x.r.market?.change != null ? <span className={x.r.market.change >= 0 ? "text-leaf" : "text-flesh"}>{`${x.r.market.change >= 0 ? "▲" : "▼"} ${Math.abs(x.r.market.change).toFixed(2)}%`}</span> : <span className="text-(--stx-dim)">—</span>}</td>
                    <td>
                      <Moves token={x.r.address} />
                    </td>
                    <td className="num text-text">{x.r.market ? usd(x.r.market.volume) : <span className="text-(--stx-dim)">none today</span>}</td>
                    <td className="num text-muted">{x.r.market ? usd(x.r.market.liquidity) : <span className="text-(--stx-dim)">—</span>}</td>
                    <td>
                      {x.r.keep10 === null ? (
                        <span className="text-[12px] text-(--stx-dim)">no quote</span>
                      ) : (
                        <span className="flex items-center gap-2.5">
                          <span className="block h-[5px] w-20 overflow-hidden rounded-full bg-[#15181d]" role="meter" aria-label={`${x.r.symbol} keeps this share of its price when ten are sold`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x.r.keep10 * 100)}>
                            <span className={cx("block h-full rounded-full", x.r.keep10 < 0.5 ? "bg-flesh" : x.r.keep10 < 0.9 ? "bg-[#e3b341]" : "bg-leaf")} style={{ width: `${Math.max(3, x.r.keep10 * 100)}%` }} />
                          </span>
                          <span className={cx("font-mono text-[12px] tabular-nums", x.r.keep10 < 0.5 ? "text-flesh" : "text-muted")}>{x.r.keep10 < 0.5 ? "thin" : `${Math.round(x.r.keep10 * 100)}%`}</span>
                        </span>
                      )}
                    </td>
                    <td>
                      <Spark token={x.r.address} w={96} h={30} />
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <WatchButton kind="token" value={x.r.address} label={x.r.symbol} className="mr-3" />
                      <Link href={`/app/trade/terminal?token=${x.r.address}`} className="mr-3 text-[12px] text-muted hover:text-text">
                        Chart
                      </Link>
                      <Link href={`/app/trust/check?q=${x.r.address}`} className="text-[12px] text-leaf hover:underline">
                        Check →
                      </Link>
                    </td>
                  </tr>
                ) : (
                  <tr key={x.l.address} className="bg-flesh/[0.035]">
                    <td className="font-mono text-[11.5px] text-(--stx-dim)" aria-hidden>
                      {n > 0 ? "↳" : ""}
                    </td>
                    <th scope="row">
                      <span className="flex items-center gap-3">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-flesh/10 font-mono text-[11px] text-flesh">✕</span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <span className="text-[13px] text-text">{x.l.name}</span>
                            <span className="rounded-[4px] bg-flesh/10 px-1 py-px font-mono text-[10px] text-flesh">LOOKALIKE</span>
                          </span>
                          <span className="block font-mono text-[11.5px] text-(--stx-dim)">{`${x.l.symbol} · ${short(x.l.address)}`}</span>
                        </span>
                      </span>
                    </th>
                    <td colSpan={8} className="text-[12px] text-muted">
                      {x.of ? `Same name as ${x.of}, different contract code · ${x.l.pools} pools` : `Copies an issuer name, different contract code · ${x.l.pools} pools`}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <Link href={`/app/trust/check?q=${x.l.address}`} className="text-[12px] text-leaf hover:underline">
                        Check →
                      </Link>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          {!list.length && <Idle>No token matches this filter.</Idle>}
          {list.length > 30 && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mx-4 my-3 rounded-lg border border-(--stx-line2) px-3 py-1.5 text-[12px] text-text hover:border-white/30">
              {all ? "Show the first 30" : `Show all ${list.length} rows`}
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}
