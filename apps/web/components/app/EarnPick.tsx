"use client";

/**
 * Earn · "Where did money do best?" (2 Dec 2026, workspace panel 3 Dec). From what pools really did: the last seven full
 * days of each pool, fees earned minus what price moves took back, applied to the amount typed. Only pools with five
 * or more recorded days and no open doubt from the cross-check are ranked; each carries a grade from plain facts
 * (depth, days that paid, the largest one-day price swing, whether the token is an issuer's stock token). Risky pools
 * are listed last and never on top. The past, not a promise.
 */
import { earnData } from "./earnData";
import { stockSet } from "./stockSet";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Panel } from "./stocks/Workspace";

type Daily = { day: number; net: number; move: number };
type Row = { token: string; symbol: string; pair: string; base: string; liquidity: number; apr?: number | null; kind?: "v2" | "v3" | "v4"; doubt?: string | null; days: { n: number; paid: number; daily?: Daily[] } | null };

const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n) >= 1000 ? Math.round(Math.abs(n)).toLocaleString("en-US") : Math.abs(n).toFixed(2)}`;
const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n * 100).toFixed(2)}%`;
const BASES = new Set(["0x0bd7d308f8e1639fab988df18a8011f41eacad73", "0x5fc5360d0400a0fd4f2af552add042d716f1d168"]);

type Graded = { r: Row; kept: number; grade: "Solid" | "Watch" | "Risky"; why: string[] };

/** A grade from facts anyone can check on the pool's page; each point taken off says why. */
export function gradeOf(r: Row, last: Daily[], stock: boolean): Graded {
  let s = 100;
  const why: string[] = [];
  if (r.liquidity < 250_000) (s -= 35), why.push(`only ${usd(r.liquidity)} deep`);
  else if (r.liquidity < 1_000_000) (s -= 15), why.push(`${usd(r.liquidity)} deep`);
  const paid = last.filter((d) => d.net > 0).length;
  if (paid < Math.ceil(last.length / 2)) (s -= 15), why.push(`paid on ${paid} of ${last.length} days`);
  const swing = Math.max(0, ...last.map((d) => Math.abs(d.move)));
  if (swing > 0.1) (s -= 20), why.push(`price moved ${Math.round(swing * 100)}% in a day`);
  if (!stock && !BASES.has(r.token.toLowerCase())) (s -= 15), why.push("not an issuer stock token");
  const kept = last.reduce((acc, d) => acc * (1 + d.net), 1) - 1;
  return { r, kept, grade: s >= 80 ? "Solid" : s >= 55 ? "Watch" : "Risky", why };
}

const TONE = { Solid: "var(--stx-up)", Watch: "var(--stx-warn)", Risky: "var(--stx-down)" } as const;

export function EarnPick() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [stocks, setStocks] = useState<Set<string>>(new Set());
  const [amount, setAmount] = useState(1000);
  useEffect(() => {
    let off = false;
    void earnData<{ rows?: Row[] }>()
      .then((j) => !off && setRows(j.rows ?? []))
      .catch(() => !off && setRows([]));
    void stockSet().then((x) => !off && setStocks(x)).catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);

  const { list, next, ready, total } = useMemo(() => {
    const all = rows ?? [];
    const graded = all
      .filter((r) => !r.doubt && (r.days?.daily?.length ?? 0) >= 5)
      .map((r) => gradeOf(r, r.days!.daily!.slice(-7), stocks.has(r.token.toLowerCase())));
    const rank = { Solid: 0, Watch: 0, Risky: 1 } as const;
    const top = graded.sort((a, b) => rank[a.grade] - rank[b.grade] || b.kept - a.kept).slice(0, 6);
    // while the record fills in, the deepest pools still short of five days: shown, never ranked
    const ranked = new Set(top.map((g) => g.r.pair));
    const next = all.filter((r) => !ranked.has(r.pair) && !r.doubt && r.apr != null).sort((a, b) => b.liquidity - a.liquidity).slice(0, Math.max(0, 6 - top.length));
    return { list: top, next, ready: graded.length, total: all.length };
  }, [rows, stocks]);

  return (
    <Panel
      title="Where money did best"
      note="last 7 days · fees minus what price moves took back"
      flush
      right={
        <label className="flex items-baseline gap-1.5 font-mono text-[12px] text-(--stx-muted)">
          if you put in $
          <input
            aria-label="Amount in dollars"
            inputMode="decimal"
            value={amount ? String(amount) : ""}
            onChange={(e) => setAmount(Math.max(0, Math.min(10_000_000, Number(e.target.value.replace(/[^0-9.]/g, "")) || 0)))}
            className="w-24 rounded-md border px-2 py-1 text-right font-mono text-[13px] text-(--stx-text)"
          />
        </label>
      }
      foot={`Pools with five or more recorded days and no doubt from the cross-check: ${ready} of ${total}. Grade: depth, days that paid, the largest one-day swing, issuer stock token or not. Risky pools never rank first. The past, not a promise.`}
    >
      <div className="overflow-x-auto">
        <table className="stx-table">
          <thead>
            <tr>
              <th>Pool</th>
              <th>Grade</th>
              <th>Why</th>
              <th className="num">Kept, 7 days</th>
              <th className="num">{`On ${usd(amount)}`}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows === null &&
              [0, 1, 2].map((i) => (
                <tr key={i}>
                  <td colSpan={6}>
                    <i className="stx-skel w-full" />
                  </td>
                </tr>
              ))}
            {rows !== null && list.length === 0 && (
              <tr>
                <td colSpan={6} className="text-(--stx-muted)">{`The record is filling in: ${ready} of ${total} pools have five full days.`}</td>
              </tr>
            )}
            {list.map((g) => (
              <tr key={g.r.pair}>
                <th scope="row" className="whitespace-nowrap font-semibold text-(--stx-text)">{`${g.r.symbol}/${g.r.base}`}</th>
                <td className="font-mono text-[12px]" style={{ color: TONE[g.grade] }}>{g.grade}</td>
                <td className="max-w-[22rem] truncate text-[12px] text-(--stx-muted)" title={g.why.join(" · ")}>{g.why.length ? g.why.join(" · ") : "deep · paid most days · calm price"}</td>
                <td className="num" style={{ color: g.kept >= 0 ? "var(--stx-up)" : "var(--stx-down)" }}>{pct(g.kept)}</td>
                <td className="num text-(--stx-text)">{usd(amount * g.kept)}</td>
                <td className="num">
                  <Link href={`/app/pool/${g.r.pair}`} className="text-[12px] text-(--stx-muted) hover:text-(--stx-text)">
                    Open →
                  </Link>
                </td>
              </tr>
            ))}
            {next.length > 0 && (
              <tr>
                <td colSpan={6} className="pt-4 pb-1 text-[11px] uppercase tracking-[0.04em] text-(--stx-dim)">Next to qualify · fewer than five days on record, not ranked</td>
              </tr>
            )}
            {next.map((r) => (
              <tr key={r.pair} className="text-(--stx-muted)">
                <th scope="row" className="whitespace-nowrap font-normal">{`${r.symbol}/${r.base}`}</th>
                <td className="font-mono text-[12px] text-(--stx-dim)">{`${r.days?.daily?.length ?? 0} d`}</td>
                <td className="text-[12px]">{`${r.liquidity >= 1e6 ? `$${(r.liquidity / 1e6).toFixed(2)}M` : `$${Math.round(r.liquidity / 1000)}K`} deep`}</td>
                <td className="num" colSpan={2}>{`${((r.apr ?? 0) * 100).toFixed(1)}% a year on the last day`}</td>
                <td className="num">
                  <Link href={`/app/pool/${r.pair}`} className="text-[12px] text-(--stx-muted) hover:text-(--stx-text)">
                    Open →
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
