"use client";

/**
 * Fit as collateral (roadmap): an index from 0 to 100 of how well each stock token would hold up as collateral, from
 * the stock market snapshot (/api/stockmarket). Four parts, each 0 to 1, weighted as stated on the page:
 *   depth 40: pool liquidity on a log scale, $10k = 0, $10M = 1 (a liquidation has to sell into it);
 *   venues 20: venues quoting it, five or more = 1 (one venue is one point of failure);
 *   agreement 20: the widest price gap between its pools, 0% = 1, 3% or more = 0 (where the price is unclear);
 *   calm 20: today's move, 0% = 1, 10% or more = 0.
 * A part we cannot read (no pool in the snapshot) is left out and the others are scaled up. Facts, not lending terms.
 * Each row: the token, its index as a ring and a grade, the four parts as one segmented bar in their own colours with
 * the readings under it, the pool depth, and the token's last seven days.
 */
import { useMemo } from "react";
import { Panel, usd, useStockSnap, type MStock } from "./stocks/Workspace";
import { Chip, Delta, Ring, Segments, Spark, TokenCell } from "./stocks/Rows";

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const PARTS = [
  { key: "depth", label: "Depth", w: 40, color: "#6fe7a8" },
  { key: "venues", label: "Venues", w: 20, color: "#5cc8e0" },
  { key: "agree", label: "Price agreement", w: 20, color: "#8f9bff" },
  { key: "calm", label: "Calm", w: 20, color: "#e3b341" },
] as const;
type Key = (typeof PARTS)[number]["key"];

function score(s: MStock, gaps: Map<string, number>) {
  const g = gaps.get(s.symbol);
  const parts: Record<Key, number | null> = {
    depth: clamp(Math.log10(Math.max(1, s.liquidity) / 10_000) / 3),
    venues: clamp(s.venues / 5),
    agree: g === undefined ? null : clamp(1 - g / 0.03),
    calm: s.change === null ? null : clamp(1 - Math.abs(s.change) / 10),
  };
  let sum = 0, wsum = 0;
  for (const p of PARTS) {
    const v = parts[p.key];
    if (v === null) continue;
    sum += v * p.w;
    wsum += p.w;
  }
  return { parts, index: wsum ? Math.round((sum / wsum) * 100) : 0, gap: g ?? null };
}

const grade = (i: number) => (i >= 80 ? (["Strong", "up"] as const) : i >= 65 ? (["Good", "up"] as const) : i >= 45 ? (["Fair", "warn"] as const) : (["Weak", "down"] as const));

export function CollateralFit() {
  const d = useStockSnap();
  const rows = useMemo(() => {
    if (!d) return [];
    const gaps = new Map<string, number>();
    for (const p of d.pools) if (p.gap !== null) gaps.set(p.symbol, Math.max(gaps.get(p.symbol) ?? 0, Math.abs(p.gap)));
    return d.stocks
      .filter((s) => s.liquidity > 0)
      .slice(0, 24)
      .map((s) => ({ s, ...score(s, gaps) }))
      .sort((a, b) => b.index - a.index);
  }, [d]);
  if (!d) return null;
  return (
    <Panel
      title="Fit as collateral"
      note="how well each stock token would hold up as collateral · our index, not a lender's terms"
      right={
        <span className="hidden flex-wrap items-center gap-3 text-[11.5px] text-muted md:flex">
          {PARTS.map((p) => (
            <span key={p.key} className="flex items-center gap-1.5">
              <i className="h-2 w-2 rounded-[2px]" style={{ background: p.color }} />
              {`${p.label} ${p.w}`}
            </span>
          ))}
        </span>
      }
      flush
      foot="Depth: pool liquidity, $10k scores 0 and $10M scores 100. Venues: five or more score 100. Price agreement: the widest gap between its pools, 3% or more scores 0. Calm: today's move, 10% or more scores 0. A part we cannot read is left out (hatched) and the others are scaled up."
    >
      <div className="stx-tablewrap overflow-x-auto">
        <table className="stx-table min-w-[56rem]">
          <thead>
            <tr>
              <th className="w-10">#</th>
              <th>Stock token</th>
              <th>Index</th>
              <th className="w-[34%]">What makes it</th>
              <th className="num">Depth</th>
              <th className="num">24h</th>
              <th className="text-right">7 days</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, parts, index, gap }, n) => {
              const [g, tone] = grade(index);
              return (
                <tr key={s.token}>
                  <td className="text-[12px] text-(--stx-dim) tabular-nums">{n + 1}</td>
                  <td>
                    <TokenCell token={s.token} symbol={s.symbol} name={s.name} href={`/app/trade/terminal?token=${s.token}`} />
                  </td>
                  <td>
                    <span className="flex items-center gap-2.5">
                      <Ring value={index} />
                      <Chip tone={tone}>{g}</Chip>
                    </span>
                  </td>
                  <td>
                    <Segments parts={PARTS.map((p) => ({ label: p.label, weight: p.w, value: parts[p.key], color: p.color }))} />
                    <span className="mt-1.5 flex justify-between gap-2 text-[11px] text-(--stx-dim)">
                      <span>{`${s.venues} venue${s.venues === 1 ? "" : "s"}`}</span>
                      <span>{gap === null ? "one pool" : `${(gap * 100).toFixed(2)}% apart`}</span>
                      <span>{parts.calm === null ? "move not read" : `${Math.round(parts.calm * 100)} calm`}</span>
                    </span>
                  </td>
                  <td className="num">
                    <span className="block text-text">{usd(s.liquidity)}</span>
                    <span className="block text-[11px] font-normal text-(--stx-dim)">{`${Math.round((parts.depth ?? 0) * 100)} of 100`}</span>
                  </td>
                  <td className="num">
                    <Delta v={s.change} />
                  </td>
                  <td>
                    <span className="flex justify-end">
                      <Spark token={s.token} />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
