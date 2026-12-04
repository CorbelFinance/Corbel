"use client";

/**
 * Agents · Agent Run · Paper league. The week's standings of finished runs (players by a short hash, never a wallet),
 * the prizes (services, never coins), the caller's own place and why it can or cannot win, the last champion's plan
 * to run, the champion's pick of a later week's market and the hall of fame with each podium's seal on chain.
 * All from /api/paperleague.
 */
import { useCallback, useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Instrument, Led } from "./kit";

type Row = { player: string; name: string; plan: string; runs: number; hours: number; score: number; best: number; qualified: boolean; eligible: boolean; why: string | null };
type Prize = { credits: number; grow: number; tier: string; calls: number; badge: string };
type Hall = { week: string; at: number; hash: string; tx: string | null; podium: { place: number; player: string; name: string; score: number; runs: number; credits: number; tier: string; calls: number; badge: string }[] };
type L = {
  week: string;
  firstWeek: string;
  firstStarts: number;
  ends: number;
  rule: { universe: string; by: string | null };
  next: { week: string | null; rule: { universe: string; by: string | null } | null };
  rules: { minRuns: number; minHours: number; boostDays: number; callsDays: number; growShare: number; monthCredits: number };
  prizes: Prize[];
  standings: Row[];
  players: number;
  mine: (Row & { place: number }) | { none: true } | null;
  champion: { week: string; player: string; name: string; plan: string; score: number; pickFor: string; pickUntil: number; canPick: boolean; isMe: boolean } | null;
  hall: Hall[];
  months: { month: string; player: string | null; points: number }[];
};

const SCAN = "https://robinhoodchain.blockscout.com";
const MARKET: Record<string, string> = { all: "Every market", tokens: "Tokens only", stocks: "Stock tokens only" };
const TIER: Record<string, string> = { core: "Core", full: "Full", plus: "Plus", light: "Light" };
const pct = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(Math.abs(v) < 0.001 && v !== 0 ? 2 : 1)}%`;
const left = (t: number) => {
  const m = Math.max(0, Math.round((t - Date.now()) / 60_000));
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export function PaperLeague({ onUse }: { onUse: (name: string, plan: string) => void }) {
  const [l, setL] = useState<L | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      fetch("/api/paperleague", { cache: "no-store" })
        .then((r) => r.json() as Promise<L>)
        .then(setL)
        .catch(() => setErr("The league is not answering.")),
    [],
  );
  useEffect(() => {
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  async function pick(universe: string) {
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/paperleague", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ universe }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { error?: string } | null;
    if (!r?.ok) setErr(j?.error ?? "The pick did not go through.");
    setBusy(false);
    void load();
  }

  if (!l)
    return (
      <Instrument code="AG-CT5" title="Paper league" busy>
        <p className="px-4 py-6 text-[13px] text-muted">{err ?? "Reading the league"}</p>
      </Instrument>
    );
  const mine = l.mine && !("none" in l.mine) ? l.mine : null;
  return (
    <Instrument code="AG-CT5" title={`Paper league · ${l.week}`} status={<Led tone="on" live label={`ends in ${left(l.ends)}`} />}>
      <div className="grid gap-px bg-line xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="bg-[#141414]">
          {l.week < l.firstWeek && (
            <p className="border-b border-line bg-[#1c1a12] px-4 py-2.5 text-[13px] text-[#f2c86b]">
              {`A practice week: prizes start with ${l.firstWeek}, from Monday ${new Date(l.firstStarts).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}, 00:00 UTC.`}
            </p>
          )}
          <p className="flex flex-wrap items-baseline gap-x-3 border-b border-line px-4 py-2.5 text-[13px]">
            <span className="text-text">{`Market this week: ${MARKET[l.rule.universe] ?? l.rule.universe}`}</span>
            {l.rule.by && <span className="text-muted">{`set by the ${l.rule.by} champion`}</span>}
            <span className="ml-auto font-mono text-[12px] text-muted">{`${l.players} player${l.players === 1 ? "" : "s"}`}</span>
          </p>
          <table className="w-full table-fixed text-[12.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-muted">
                <th className="w-8 px-3 py-2 font-normal">#</th>
                <th className="px-2 py-2 font-normal">Player</th>
                <th className="w-14 px-2 py-2 text-right font-normal">Runs</th>
                <th className="hidden w-16 px-2 py-2 text-right font-normal sm:table-cell">Hours</th>
                <th className="w-20 px-3 py-2 text-right font-normal">Average</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {l.standings.map((r, i) => (
                <tr key={r.player} className={cx(!r.qualified && "opacity-70", mine?.player === r.player && "bg-[#1a1d1a]")}>
                  <td className="px-3 py-2 font-mono text-muted">{r.qualified ? i + 1 : "–"}</td>
                  <td className="px-2 py-2">
                    <span className="block truncate text-text" title={r.plan}>{r.name}</span>
                    <span className="block font-mono text-[11px] text-muted">{`${r.player}${r.why ? ` · ${r.why}` : " · can win"}`}</span>
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-text">{r.runs}</td>
                  <td className="hidden px-2 py-2 text-right font-mono text-muted sm:table-cell">{r.hours}</td>
                  <td className={cx("px-3 py-2 text-right font-mono", r.score >= 0 ? "text-leaf" : "text-flesh")}>{pct(r.score)}</td>
                </tr>
              ))}
              {l.standings.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[13px] text-muted">
                    No finished runs this week yet. Start one: every run that ends this week counts.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-text">
            {mine
              ? `You: ${mine.qualified ? `place ${mine.place}` : "not ranked yet"}, ${mine.runs} run${mine.runs === 1 ? "" : "s"}, ${mine.hours} paper hours, average ${pct(mine.score)}. ${mine.why ? `To win: ${mine.why}.` : "You can win this week."}`
              : l.mine
                ? `You have no finished run this week. ${l.rules.minRuns} runs and ${l.rules.minHours} paper hours put you in the ranking.`
                : "Sign in to see your place."}
          </p>
        </div>

        <div className="bg-[#141414]">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-muted">
                <th className="px-4 py-2 font-normal">Prize</th>
                {l.prizes.map((_, i) => (
                  <th key={i} className="px-2 py-2 text-right font-normal">{["1st", "2nd", "3rd"][i]}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {(
                [
                  ["Credits", (p: Prize) => usd(p.credits)],
                  [`Limits, ${l.rules.boostDays} days`, (p: Prize) => TIER[p.tier] ?? p.tier],
                  [`Free x402 calls, ${l.rules.callsDays} days`, (p: Prize) => p.calls.toLocaleString("en-US")],
                  ["On the holder card", (p: Prize) => p.badge],
                ] as [string, (p: Prize) => string][]
              ).map(([k, f]) => (
                <tr key={k}>
                  <td className="px-4 py-2 text-muted">{k}</td>
                  {l.prizes.map((p, i) => (
                    <td key={i} className={cx("px-2 py-2 text-right font-mono", i === 0 ? "text-[#f2c86b]" : "text-text")}>{f(p)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line px-4 py-2.5 text-[12px] leading-snug text-muted">
            {`Prizes are services, never coins. ${Math.round(l.rules.growShare * 100)}% of what Corbel earns on Credits this week is added to the Credits prizes${l.prizes[0]!.grow > 0 ? ` (so far ${usd(l.prizes.reduce((a, p) => a + p.grow, 0))})` : ""}. The month's best player by podiums gets ${usd(l.rules.monthCredits)} more. The champion's plan stays on top here for a week, and the champion picks the market of the week after next.`}
          </p>

          {l.champion && (
            <div className="border-t border-line px-4 py-3">
              <p className="text-[12px] text-muted">{`${l.champion.week} champion · ${l.champion.player} · average ${pct(l.champion.score)}`}</p>
              <p className="mt-1 text-[14px] font-medium text-text">{l.champion.name}</p>
              <p className="mt-1 line-clamp-3 text-[12.5px] leading-snug text-[#c9ccca]">{l.champion.plan}</p>
              <button type="button" onClick={() => onUse(l.champion!.name, l.champion!.plan)} className="mt-2 h-9 rounded-xl border border-[#f2c86b]/60 px-4 text-[13px] font-semibold text-[#f2c86b] hover:border-[#f2c86b]">
                Run this plan
              </button>
              {l.champion.isMe && l.champion.canPick && !l.next.rule?.by && (
                <div className="mt-3">
                  <p className="text-[12.5px] text-text">{`You won ${l.champion.week}. Pick the market for ${l.champion.pickFor}, ${left(l.champion.pickUntil)} left:`}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(MARKET).map(([id, label]) => (
                      <button key={id} type="button" disabled={busy} onClick={() => void pick(id)} className="h-8 rounded-lg border border-line px-3 text-[12.5px] text-text hover:border-leaf disabled:opacity-50">
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {l.next.rule?.by && l.next.week && <p className="mt-2 text-[12px] text-muted">{`${l.next.week} is set to ${MARKET[l.next.rule.universe] ?? l.next.rule.universe}.`}</p>}
            </div>
          )}
          {err && <p className="border-t border-line px-4 py-2 text-[12.5px] text-flesh">{err}</p>}
        </div>
      </div>

      {l.hall.length > 0 && (
        <div className="border-t border-line">
          <p className="px-4 pt-3 text-[13px] font-semibold text-text">Hall of fame</p>
          <ul className="divide-y divide-line/60">
            {l.hall.map((h) => (
              <li key={h.week} className="grid gap-1 px-4 py-2.5 text-[12.5px] sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:items-center sm:gap-3">
                <span className="font-mono text-muted">{h.week}</span>
                <span className="min-w-0 text-text">
                  {h.podium.length ? h.podium.map((p) => `${p.place}. ${p.name} (${pct(p.score)})`).join(" · ") : "No player could win this week."}
                </span>
                {h.tx ? (
                  <a href={`${SCAN}/tx/${h.tx}`} target="_blank" rel="noreferrer noopener" className="font-mono text-[11.5px] text-muted hover:text-text">
                    Sealed on chain ↗
                  </a>
                ) : (
                  <span className="font-mono text-[11.5px] text-muted">Sealing</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="border-t border-line px-4 py-2.5 text-[12px] leading-snug text-muted">
        {`How it counts: every Agent Run that ends this week (UTC, Monday to Sunday) counts. Your score is the average result of your runs, with at least ${l.rules.minRuns} runs and ${l.rules.minHours} paper hours. Wallets that belong to one person play as one. Prizes go to players who hold at least Light (100,000 $CORBEL through the last 7 days) when the week closes. Paper money on live prices: a result here is not a forecast. Prizes are not offered where the law does not allow such contests.`}
      </p>
    </Instrument>
  );
}
