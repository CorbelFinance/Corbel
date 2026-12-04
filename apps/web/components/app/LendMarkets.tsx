"use client";

import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Chip, TokenCell } from "./stocks/Rows";
import { Panel, Toggle, usd } from "./stocks/Workspace";

export type LMarket = {
  id: string;
  token: string;
  symbol: string;
  lltv: number;
  oracle: string;
  feed: string | null;
  feedKind: "feed" | "pool" | "unknown";
  feedAge: number | null;
  oraclePrice: number | null;
  dexPrice: number | null;
  supply: number;
  borrow: number;
  available: number;
  util: number;
  borrowApr: number | null;
  supplyApr: number | null;
  block: number;
  flags: string[];
};
type Lend = { at: number; block: number; lender: string; total: number; rule: { gap: number; staleH: number; minFree: number }; markets: LMarket[] };

/** The shared lending snapshot; retries while the server is still reading the chain. */
export function useLend() {
  const [data, setData] = useState<Lend | null>(null);
  useEffect(() => {
    let alive = true, t: ReturnType<typeof setTimeout> | undefined;
    const get = (n: number) =>
      fetch("/api/lend")
        .then((r) => (r.status === 200 ? r.json() : null))
        .then((j: Lend | null) => {
          if (!alive) return;
          if (j?.markets) setData(j);
          else if (n < 6) t = setTimeout(() => get(n + 1), 4000);
        })
        .catch(() => undefined);
    get(0);
    return () => {
      alive = false;
      if (t) clearTimeout(t);
    };
  }, []);
  return data;
}

/** What prices the collateral: a published price feed, or the price of a DEX pool (which a trade can move). */
export const oracleKind = (m: LMarket) => (m.feedKind === "feed" ? { label: "Price feed", tone: "up" as const } : m.feedKind === "pool" ? { label: "DEX pool price", tone: "down" as const } : { label: "Source unknown", tone: "down" as const });
const ago = (h: number | null) => (h == null ? "" : h < 1 ? "updated under an hour ago" : h < 48 ? `updated ${Math.round(h)} h ago` : `updated ${Math.round(h / 24)} days ago`);
export const oracleGap = (m: LMarket) => (m.oraclePrice && m.dexPrice ? (m.oraclePrice / m.dexPrice - 1) * 100 : null);
const apr = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(v * 100 < 1 ? 2 : 1)}%`);
const SHOWN = 12;

/**
 * Stocks → Loan → where to borrow. Every lending market on chain that lends USDG against a stock token, side by
 * side: the limit, the money free to borrow right now, the rate, and what the market's oracle reads against the
 * DEX. Only a market that passes every check can be picked; the others stay listed with the reason.
 */
export function LendMarkets({ data, picked, onPick }: { data: Lend | null; picked: string | null; onPick: (m: LMarket) => void }) {
  const [view, setView] = useState<"ok" | "flagged" | "all">("ok");
  const [all, setAll] = useState(false);
  const ms = useMemo(() => data?.markets ?? [], [data]);
  const ok = ms.filter((m) => m.flags.length === 0);
  const flagged = ms.filter((m) => m.flags.length > 0);
  const rows = view === "ok" ? ok : view === "flagged" ? flagged : ms;
  const free = ok.reduce((a, m) => a + m.available, 0);
  const shown = all ? rows : rows.slice(0, SHOWN);
  const lent = ok.reduce((a, m) => a + m.borrow, 0);
  const tokens = new Set(ms.map((m) => m.token)).size;
  const top = ok[0];
  const pool = ms.filter((m) => m.feedKind !== "feed").length;
  const maxFree = Math.max(1, ...rows.map((m) => m.available));

  return (
    <Panel
      title="Where to borrow"
      note={data ? `${ms.length} Morpho markets lend USDG against ${tokens} stock tokens · block ${data.block.toLocaleString("en-US")}` : "reading the lending markets on chain…"}
      right={<Toggle label="Markets shown" value={view} onChange={(v) => (setView(v), setAll(false))} options={[{ id: "ok", label: `Pass every check · ${ok.length}` }, { id: "flagged", label: `Flagged · ${flagged.length}` }, { id: "all", label: `All · ${ms.length}` }] as const} />}
      foot={<span>{`A market can be picked only when it passes every check: priced by a published price feed (not a DEX pool), the oracle within ${data?.rule.gap ?? 2}% of the DEX, the feed updated in the last ${data?.rule.staleH ?? 80} hours, and at least $1,000 free. Read from the chain every 10 minutes. Free = supplied minus borrowed. The rate moves with use. A loan is liquidated on the oracle price, not the DEX price.`}</span>}
      flush
    >
      <div className="grid gap-px border-y border-(--stx-line) bg-(--stx-line) sm:grid-cols-4">
        {[
          { k: "Pass every check", v: data ? `${ok.length} of ${ms.length}` : "—", s: data ? `${flagged.length} flagged, listed with the reason` : "" },
          { k: "Free to borrow in them", v: data ? usd(free) : "—", s: data ? `${usd(lent)} already borrowed` : "" },
          { k: "Deepest", v: top ? `${top.symbol} · ${usd(top.available)}` : "—", s: top ? `limit ${top.lltv}% · ${apr(top.borrowApr)} a year` : "" },
          { k: "Weak or unknown oracle", v: data ? `${pool} markets` : "—", s: "DEX pool price or unreadable source: never offered" },
        ].map((x) => (
          <div key={x.k} className="bg-(--stx-panel) px-4 py-3">
            <p className="text-[11px] text-(--stx-dim)">{x.k}</p>
            <p className="mt-1 truncate text-[17px] font-semibold tabular-nums text-text">{x.v}</p>
            <p className="mt-0.5 truncate text-[11px] text-(--stx-muted)">{x.s}</p>
          </div>
        ))}
      </div>
      <div className="stx-tablewrap overflow-x-auto">
        <table className="stx-table min-w-[60rem]">
          <caption className="sr-only">Lending markets for stock tokens</caption>
          <thead>
            <tr>
              <th scope="col">Collateral</th>
              <th scope="col">Limit</th>
              <th scope="col" className="w-[24%]">Free to borrow</th>
              <th scope="col" className="num">Borrow rate</th>
              <th scope="col">Oracle against the DEX</th>
              <th scope="col" className="text-right">
                <span className="sr-only">Use</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {!data &&
              Array.from({ length: 5 }, (_, i) => (
                <tr key={i}>
                  <td colSpan={6}>
                    <span className="block h-8 animate-pulse rounded-md bg-white/[0.03]" />
                  </td>
                </tr>
              ))}
            {shown.map((m) => {
              const k = oracleKind(m), g = oracleGap(m), on = picked === m.id, bad = m.flags.length > 0;
              return (
                <tr key={m.id} className={cx(on && "bg-white/[0.035]", bad && view !== "flagged" && "opacity-60")}>
                  <th scope="row">
                    <TokenCell token={m.token} symbol={m.symbol} name={m.symbol} size={30} sub={bad ? <span className="text-[11px] text-flesh">{m.flags[0]}</span> : <span className="font-mono text-[10.5px]">{`market ${m.id.slice(0, 8)}…`}</span>} />
                  </th>
                  <td>
                    <span className="flex items-center gap-2.5">
                      <span className="w-12 text-[14px] font-semibold tabular-nums text-text">{`${m.lltv}%`}</span>
                      <span className="relative hidden h-[5px] w-16 rounded-full bg-white/[0.06] sm:block">
                        <span className="absolute inset-y-0 left-0 rounded-full bg-(--stx-acc)" style={{ width: `${m.lltv}%` }} />
                      </span>
                    </span>
                    <span className="block text-[11px] text-(--stx-dim)">{`borrow up to $${m.lltv} per $100`}</span>
                  </td>
                  <td>
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={cx("text-[14px] font-semibold tabular-nums", m.available >= (data?.rule.minFree ?? 1000) ? "text-text" : "text-(--stx-dim)")}>{usd(m.available)}</span>
                      <span className="text-[11px] tabular-nums text-(--stx-dim)">{`${Math.round(m.util * 100)}% used`}</span>
                    </span>
                    {/* free money against the deepest row; the dark part is what is already borrowed */}
                    <span className="mt-1.5 flex h-[6px] overflow-hidden rounded-full bg-white/[0.05]" title={`${usd(m.supply)} supplied · ${usd(m.borrow)} borrowed`}>
                      <span className="h-full bg-(--stx-up)" style={{ width: `${Math.max(m.available > 0 ? 1.5 : 0, Math.sqrt(m.available / maxFree) * 100)}%` }} />
                    </span>
                    <span className="mt-1 block text-[11px] text-(--stx-dim)">{`${usd(m.supply)} supplied · ${usd(m.borrow)} out`}</span>
                  </td>
                  <td className="num">
                    <span className="block text-[14px] font-medium tabular-nums text-text">{apr(m.borrowApr)}</span>
                    <span className="block text-[11px] text-(--stx-dim)">{`lenders earn ${apr(m.supplyApr)}`}</span>
                  </td>
                  <td>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Chip tone={k.tone}>{k.label}</Chip>
                      {g != null && <Chip tone={Math.abs(g) >= 5 ? "down" : Math.abs(g) >= 1 ? "warn" : "dim"}>{`${g >= 0 ? "+" : ""}${g.toFixed(Math.abs(g) < 1 ? 2 : 1)}% vs DEX`}</Chip>}
                    </span>
                    <span className="mt-1 block truncate text-[11px] tabular-nums text-(--stx-dim)">
                      {`${m.oraclePrice ? `$${m.oraclePrice.toFixed(2)}` : "no price"}${m.dexPrice ? ` · DEX $${m.dexPrice.toFixed(2)}` : ""}${m.feed ? ` · ${m.feed}` : ""}${m.feedKind === "feed" && m.feedAge != null ? ` · ${ago(m.feedAge)}` : ""}`}
                    </span>
                  </td>
                  <td className="text-right">
                    {bad ? (
                      <span className="inline-block max-w-[11rem] text-right text-[11px] leading-snug text-(--stx-dim)" title={m.flags.join(" · ")}>
                        {m.flags.length > 1 ? `Not offered · ${m.flags.length} reasons` : "Not offered"}
                      </span>
                    ) : (
                      <button type="button" onClick={() => onPick(m)} aria-pressed={on} className={cx("rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors", on ? "bg-(--stx-acc) text-[#07080a]" : "bg-white/[0.06] text-text hover:bg-white/[0.1]")}>
                        {on ? "In the calculator" : "Use"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {data && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-[13px] text-(--stx-muted)">
                  {view === "ok" ? "No market passes every check right now." : "Nothing here."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > SHOWN && (
        <div className="border-t border-(--stx-line) px-4 py-2.5">
          <button type="button" onClick={() => setAll((v) => !v)} className="text-[12.5px] font-medium text-(--stx-acc) hover:underline">
            {all ? "Show fewer" : `Show all ${rows.length}`}
          </button>
        </div>
      )}
    </Panel>
  );
}
