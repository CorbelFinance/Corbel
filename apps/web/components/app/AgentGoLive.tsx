"use client";

/**
 * From a paper run to real money, shown as soon: the caps are worked out and shown, hiring is off. A finished Agent Run's rules become a mandate's rules: the share of
 * equity per trade becomes a cap per trade, the busiest day of the run becomes a cap per day, both scaled to the budget
 * you type. Below, the agents that hold mandates on Robinhood Chain with their record; Hire opens the four signatures
 * with these caps filled in. The money sits in the mandate, made by your own wallet; only you withdraw, and the contract
 * refuses any trade outside the caps. Nothing here is a promise that the run's result repeats.
 */
import { useMemo, useState } from "react";
import { cx } from "@corbel/ui";

type Ev = { at: number; kind: string; data?: Record<string, unknown> };
type Rules = { perTrade: number; scoreLine: number; premium: number; stop: number; universe: string };
const START = 1_000; // the paper balance every run starts with (lib/crashTest CRASH.start)
const pct = (v: number) => `${Math.round(v * 100)}%`;
const usd = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v < 100 ? 2 : 0 });

/** The most USDG the run spent on buys inside any 24 hours, as a share of its starting balance. */
function busiestDay(events: Ev[]): number {
  const buys = events.filter((e) => e.kind === "buy" && typeof e.data?.usdg === "number").map((e) => ({ at: e.at, v: e.data!.usdg as number }));
  let best = 0;
  for (const b of buys) {
    const sum = buys.filter((x) => x.at >= b.at && x.at < b.at + 86_400_000).reduce((s, x) => s + x.v, 0);
    if (sum > best) best = sum;
  }
  return best / START;
}

export function AgentGoLive({ name, rules, events, ret }: { name: string; rules: Rules; events: Ev[]; ret: number | null }) {
  const [budget, setBudget] = useState("100");
  const [days, setDays] = useState("30");
  const B = Math.max(0, Number(budget.replace(/,/g, "")) || 0);
  const D = Math.min(90, Math.max(1, Math.round(Number(days) || 30)));
  const day = useMemo(() => busiestDay(events), [events]);
  const perTrade = B * rules.perTrade;
  // a day may spend what the run's busiest day spent, never less than one trade and never more than the budget
  const perDay = Math.min(B, Math.max(perTrade, B * day));
  const ready = B >= 5;

  const rows: [string, string, string][] = [
    ["Per trade", `${pct(rules.perTrade)} of equity`, `${usd(perTrade)} USDG`],
    ["Per day", day > 0 ? `${pct(day)} of the start, on its busiest day` : "one trade, the run never bought twice in a day", `${usd(perDay)} USDG`],
    ["Slippage", "the agent's own limit", "1% · in the contract"],
    ["Between trades", "15 minutes per step", "10 minutes · in the contract"],
    ["End date", `${D} days from signing`, "in the contract"],
    ["Stop and score line", `${pct(rules.stop)} drawdown · score ${rules.scoreLine}+`, "kept by the agent, not the contract"],
  ];

  return (
    <div className="space-y-5 p-4 sm:p-5">
      <div>
        <p className="text-[15px] font-semibold text-text">{`Run "${name}" with real money · soon`}</p>
        <p className="mt-1 max-w-[52rem] text-[13.5px] leading-relaxed text-muted">
          {`This paper run ${ret === null ? "finished" : `ended at ${ret >= 0 ? "+" : ""}${(ret * 100).toFixed(1)}%`}. Its rules will become a mandate's rules, scaled to your budget, as shown below. You will make the mandate with your own wallet; the contract refuses any trade over the caps, and only you can take the money out. A paper result says nothing certain about a real one.`}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="space-y-3">
          <label className="block">
            <span className="text-[12.5px] text-muted">Budget, USDG</span>
            <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d.,]/g, ""))} className="mt-1 h-10 w-full rounded-lg border border-line bg-transparent px-3 font-mono text-[14px] text-text focus:border-leaf/60 focus:outline-none" />
          </label>
          <label className="block">
            <span className="text-[12.5px] text-muted">Runs for, days (1 to 90)</span>
            <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} className="mt-1 h-10 w-full rounded-lg border border-line bg-transparent px-3 font-mono text-[14px] text-text focus:border-leaf/60 focus:outline-none" />
          </label>
          {!ready && <p className="text-[12.5px] text-flesh">Type a budget of at least 5 USDG.</p>}
        </div>
        <table className="w-full text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-line text-[12.5px] text-muted">
              <th className="py-2 pr-4 font-normal">Rule</th>
              <th className="py-2 pr-4 font-normal">In the paper run</th>
              <th className="py-2 font-normal">In your mandate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([a, b, c]) => (
              <tr key={a} className="border-b border-line/60 align-top">
                <td className="py-2.5 pr-4 text-text">{a}</td>
                <td className="py-2.5 pr-4 text-muted">{b}</td>
                <td className={cx("py-2.5 font-mono text-[13px]", c.includes("not the contract") ? "text-muted" : "text-leaf")}>{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface/40 px-4 py-3">
        <span className="rounded-md border border-[#e3b341]/50 px-2 py-0.5 font-mono text-[11.5px] uppercase tracking-[0.08em] text-[#e3b341]">Soon</span>
        <span className="text-[13.5px] text-muted">Taking a paper run to real money opens soon. The caps above are what your mandate will carry.</span>
      </div>
    </div>
  );
}
