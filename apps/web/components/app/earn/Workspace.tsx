"use client";

/**
 * Earn workspace (3 Dec 2026): the same quiet surface as the Stocks workspace (.stx: hairlines, one panel style,
 * numbers in mono), in Earn's gold. A tab bar, one strip of figures for every tracked pool, then panels in order.
 */
import { useEffect, useState, type ReactNode } from "react";

type Daily = { net: number };
type Row = { liquidity: number; volume: number; fees: number; doubt?: string | null; days: { daily?: Daily[] } | null };


const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);

function Cell({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stx-cell">
      <p className="stx-label">{label}</p>
      <p className="stx-num">{children}</p>
      {sub && <p className="stx-sub">{sub}</p>}
    </div>
  );
}

/** The page tabs above already switch between Pools and the account: the workspace starts with its strip. */
export function EarnWorkspace({ children }: { tab?: string; children: ReactNode }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    let off = false;
    const load = () =>
      fetch("/api/earn")
        .then((r) => r.json() as Promise<{ rows?: Row[]; at?: number }>)
        .then((j) => {
          if (off) return;
          if (!j.rows) return void setTimeout(load, 5000);
          setRows(j.rows);
          setAt(j.at ?? null);
        })
        .catch(() => undefined);
    load();
    return () => {
      off = true;
    };
  }, []);
  const sum = (k: "liquidity" | "volume" | "fees") => (rows ?? []).reduce((a, r) => a + (r[k] ?? 0), 0);
  // pools with five or more recorded days: how many left an LP ahead over the last seven, fees minus price moves
  const week = (rows ?? []).filter((r) => !r.doubt && (r.days?.daily?.length ?? 0) >= 5).map((r) => r.days!.daily!.slice(-7).reduce((a, d) => a * (1 + d.net), 1) - 1);
  const ahead = week.filter((x) => x > 0).length;
  const share = week.length ? ahead / week.length : 0;

  return (
    <div className="stx stx-earn">
      <div className="stx-strip" aria-label="Pools, last 24 hours">
        <Cell label="Liquidity tracked">{rows ? usd(sum("liquidity")) : <i className="stx-skel" />}</Cell>
        <Cell label="24h volume">{rows ? usd(sum("volume")) : <i className="stx-skel" />}</Cell>
        <Cell label="Paid to LPs, 24h">{rows ? usd(sum("fees")) : <i className="stx-skel" />}</Cell>
        <Cell label="Pools">{rows ? `${rows.length}` : <i className="stx-skel" />}</Cell>
        <div className="stx-cell stx-cell-wide">
          <p className="stx-label">{`Pools that left an LP ahead, last 7 days${at ? ` · read ${new Date(at).toISOString().slice(11, 16)} UTC` : ""}`}</p>
          {rows ? (
            week.length ? (
              <>
                <div className="mt-2 flex items-baseline justify-between gap-3 font-mono text-[12.5px]">
                  <span className="text-(--stx-up)">{`${ahead} ahead`}</span>
                  <span className="text-(--stx-down)">{`${week.length - ahead} behind · of ${week.length} with a week on record`}</span>
                </div>
                <div className="stx-split mt-1.5" role="img" aria-label={`${ahead} of ${week.length} pools ahead`}>
                  <span style={{ width: `${share * 100}%` }} className="bg-(--stx-up)" />
                  <span style={{ width: `${(1 - share) * 100}%` }} className="bg-(--stx-down)" />
                </div>
              </>
            ) : (
              <p className="mt-2 font-mono text-[12.5px] text-(--stx-muted)">The day-by-day record is filling in.</p>
            )
          ) : (
            <i className="stx-skel mt-3 block w-full" />
          )}
        </div>
      </div>

      <div className="stx-body">{children}</div>
    </div>
  );
}
