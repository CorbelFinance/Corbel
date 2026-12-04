"use client";

/**
 * Stocks workspace: one frame for every Stocks tool. A thin bar with the tools as tabs and the New York session on the
 * right, then one strip of the market's numbers (volume, liquidity, trades, tokens, venues, which way the money went),
 * then the tool. The strip replaces each tool's own headline, so the numbers are said once, in one place.
 * The market snapshot is fetched once and shared by every tool that reads it.
 */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";
import { MarketBadge } from "../MarketBadge";
import type { Since } from "../SinceClose";

export type MStock = { token: string; symbol: string; name: string; volume: number; liquidity: number; trades: number; change: number | null; price: number | null; pools: number; venues: number };
export type MVenue = { id: string; volume: number; liquidity: number; trades: number; pools: number; stocks: number };
export type MPool = { pair: string; venue: string; symbol: string; quote: string; volume: number; liquidity: number; trades: number; price: number | null; gap: number | null; turnover: number | null };
export type Snap = {
  at: number;
  totals: { volume: number; liquidity: number; trades: number; pools: number; reporting: number; stocks: number; venues: number };
  stocks: MStock[];
  venues: MVenue[];
  pools: MPool[];
  breadth: { up: number; down: number; flat: number; upVol: number; downVol: number };
  concentration: { stocks: number[]; pools: number[] };
  links: { venue: string; token: string; volume: number; liquidity: number; pools: number }[];
  sinceClose?: Since | null;
};

export const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
export const pct = (v: number, d = 1) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;

// one request for every tool on the page; a 202 means the server is still reading, so ask again
let cache: { at: number; snap: Snap } | null = null;
let inflight: Promise<Snap | null> | null = null;
const subs = new Set<(s: Snap) => void>();
function fetchSnap(): Promise<Snap | null> {
  if (inflight) return inflight;
  inflight = (async () => {
    for (let i = 0; i < 20; i++) {
      try {
        const r = await fetch("/api/stockmarket");
        if (r.status === 202) {
          await new Promise((s) => setTimeout(s, 8000));
          continue;
        }
        const j = (await r.json()) as Snap;
        cache = { at: Date.now(), snap: j };
        subs.forEach((f) => f(j));
        return j;
      } catch {
        await new Promise((s) => setTimeout(s, 8000));
      }
    }
    return null;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export function useStockSnap() {
  const [snap, setSnap] = useState<Snap | null>(() => cache?.snap ?? null);
  useEffect(() => {
    subs.add(setSnap);
    if (!cache || Date.now() - cache.at > 60_000) void fetchSnap();
    // the server refreshes every five minutes
    const id = window.setInterval(() => void fetchSnap(), 300_000);
    return () => {
      subs.delete(setSnap);
      window.clearInterval(id);
    };
  }, []);
  return snap;
}

const TABS = [
  { id: "market", label: "Market", href: "/app/stocks/market" },
  { id: "desk", label: "Stock tokens", href: "/app/stocks/desk" },
  { id: "reserves", label: "Reserves", href: "/app/stocks/reserves" },
  { id: "baskets", label: "Baskets", href: "/app/stocks/baskets" },
  { id: "loan", label: "Loan", href: "/app/stocks/loan" },
] as const;

function Cell({ label, children, sub, className }: { label: string; children: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cx("stx-cell", className)}>
      <p className="stx-label">{label}</p>
      <p className="stx-num">{children}</p>
      {sub && <p className="stx-sub">{sub}</p>}
    </div>
  );
}

export function StocksWorkspace({ tab, children }: { tab: (typeof TABS)[number]["id"]; children: ReactNode }) {
  const d = useStockSnap();
  const t = d?.totals;
  const vb = d ? d.breadth.upVol + d.breadth.downVol || 1 : 1;
  const up = d ? d.breadth.upVol / vb : 0;
  return (
    <div className="stx">
      <div className="stx-bar">
        <nav aria-label="Stocks tools" className="stx-tabs">
          {TABS.map((x) => (
            <Link key={x.id} href={x.href} aria-current={x.id === tab ? "page" : undefined} className="stx-tab">
              {x.label}
            </Link>
          ))}
        </nav>
        <div className="order-first flex w-full items-center justify-end gap-3 pt-2 sm:order-none sm:ml-auto sm:w-auto sm:pt-0">
          {d && <span className="hidden font-mono text-[11.5px] text-(--stx-dim) sm:inline">{`read ${new Date(d.at).toISOString().slice(11, 16)} UTC`}</span>}
          <MarketBadge />
        </div>
      </div>

      <div className="stx-strip" aria-label="Stock tokens, last 24 hours">
        <Cell label="24h volume">{t ? usd(t.volume) : <i className="stx-skel" />}</Cell>
        <Cell label="Liquidity">{t ? usd(t.liquidity) : <i className="stx-skel" />}</Cell>
        <Cell label="Trades">{t ? t.trades.toLocaleString("en") : <i className="stx-skel" />}</Cell>
        <Cell label="Tokens · venues">{t ? `${t.stocks} · ${t.venues}` : <i className="stx-skel" />}</Cell>
        <div className="stx-cell stx-cell-wide">
          <p className="stx-label">Where the money went, 24h</p>
          {d ? (
            <>
              <div className="mt-2 flex items-baseline justify-between gap-3 font-mono text-[12.5px]">
                <span className="text-(--stx-up)">{`${Math.round(up * 100)}% on ${d.breadth.up} rising`}</span>
                <span className="text-(--stx-down)">{`${d.breadth.down} falling · ${Math.round((1 - up) * 100)}%`}</span>
              </div>
              <div className="stx-split mt-1.5" role="img" aria-label={`${Math.round(up * 100)}% of volume on rising names`}>
                <span style={{ width: `${up * 100}%` }} className="bg-(--stx-up)" />
                <span style={{ width: `${(1 - up) * 100}%` }} className="bg-(--stx-down)" />
              </div>
            </>
          ) : (
            <i className="stx-skel mt-3 block w-full" />
          )}
        </div>
      </div>

      <div className="stx-body">{children}</div>
    </div>
  );
}

/** A panel: one surface, a quiet head with the title and its controls, no nested cards. */
export function Panel({ title, note, right, foot, children, className, flush }: { title: string; note?: ReactNode; right?: ReactNode; foot?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section aria-label={title} className={cx("stx-panel min-w-0", className)}>
      <header className="stx-head">
        <h2 className="stx-title">{title}</h2>
        {note && <span className="stx-note">{note}</span>}
        {right && <div className="ml-auto flex min-w-0 items-center gap-2">{right}</div>}
      </header>
      <div className={flush ? undefined : "px-4 pb-4"}>{children}</div>
      {foot && <footer className="stx-foot">{foot}</footer>}
    </section>
  );
}

/** Two-option pill switch, the same everywhere in the workspace. */
export function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="stx-toggle">
      {options.map((o) => (
        <button key={o.id} type="button" role="tab" aria-selected={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
