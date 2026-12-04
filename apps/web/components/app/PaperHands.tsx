"use client";

/**
 * Paper hands (roadmap): for each token a wallet sold, what the sold amount is worth at today's price against what the
 * sale brought in. Positive: profit left on the table by selling early; negative: a drop the sale avoided. Today's
 * price is the pool price from /api/market, in the base coin times its dollar price. Up to eight tokens, the largest
 * sales first. Facts, not advice: a price today says nothing about what selling that size would have paid.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";

type Row = { kind: string; token: string; symbol: string; amount: number; usd: number | null };
type Now = Record<string, number | null>;
const usd = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 })}`;

export function PaperHands({ rows }: { rows: Row[] }) {
  const sold = new Map<string, { symbol: string; qty: number; got: number }>();
  for (const r of rows) {
    if (r.kind !== "sell" || r.usd === null) continue;
    const k = r.token.toLowerCase();
    const s = sold.get(k) ?? { symbol: r.symbol, qty: 0, got: 0 };
    s.qty += Math.abs(r.amount);
    s.got += r.usd;
    sold.set(k, s);
  }
  const list = [...sold.entries()].sort((a, b) => b[1].got - a[1].got).slice(0, 8);
  const key = list.map(([k]) => k).join(",");
  const [now, setNow] = useState<{ key: string; p: Now } | null>(null);
  useEffect(() => {
    if (!key) return;
    let off = false;
    void Promise.all(
      key.split(",").map((t) =>
        fetch(`/api/market?token=${t}&w=4&auto=1`)
          .then((r) => (r.ok ? (r.json() as Promise<{ price?: number; base?: { usd?: number } }>) : null))
          .then((j) => [t, j?.price && j.base?.usd ? j.price * j.base.usd : null] as const)
          .catch(() => [t, null] as const),
      ),
    ).then((pairs) => !off && setNow({ key, p: Object.fromEntries(pairs) }));
    return () => {
      off = true;
    };
  }, [key]);
  if (!list.length) return null;
  const ready = now && now.key === key;
  const lines = list.map(([k, s]) => {
    const p = ready ? now.p[k] ?? null : null;
    const worth = p === null ? null : s.qty * p;
    return { k, ...s, worth, left: worth === null ? null : worth - s.got };
  });
  const total = lines.reduce((a, l) => a + (l.left ?? 0), 0);
  return (
    <div className="border-t border-line px-5 py-4">
      <p className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">Paper hands · what was sold, at today&apos;s price</span>
        {ready && (
          <span className={cx("font-mono text-[13px]", total > 0 ? "text-[#e3b341]" : "text-leaf")}>
            {total > 0 ? `${usd(total)} left on the table` : `${usd(-total)} of drops avoided`}
          </span>
        )}
      </p>
      <ul className="mt-3 divide-y divide-line">
        {lines.map((l) => (
          <li key={l.k} className="grid grid-cols-[minmax(0,6rem)_1fr_1fr_minmax(0,9rem)] items-center gap-3 py-2 text-[12.5px]">
            <span className="truncate font-mono text-text">{l.symbol}</span>
            <span className="text-muted">{`sold for ${usd(l.got)}`}</span>
            <span className="text-muted">{l.worth === null ? (ready ? "no price today" : "reading the price…") : `worth ${usd(l.worth)} today`}</span>
            <span className={cx("text-right font-mono", l.left === null ? "text-muted" : l.left > 0 ? "text-[#e3b341]" : "text-leaf")}>{l.left === null ? "—" : l.left > 0 ? `+${usd(l.left)} missed` : `${usd(-l.left)} avoided`}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11.5px] text-muted">Today&apos;s pool price times the amount sold. Selling that size today could pay less: read it as a direction, not a sum you could have had.</p>
    </div>
  );
}
