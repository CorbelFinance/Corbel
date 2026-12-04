/**
 * The paper league (PAPER_LEAGUE). Every finished Agent Run counts for the ISO week (UTC) it ended in. A player is one
 * person: wallets the linker joined into one group play as one. The week score is the average result of the player's
 * runs that week, with at least PAPER_LEAGUE.minRuns runs and PAPER_LEAGUE.minHours paper hours. When a week a
 * champion set a market for (tokens or stock tokens), only runs on that market count.
 *
 * After a week closes (Monday 00:00 UTC) the worker settles it once: the best three players who hold at least the
 * Light tier by their own coins (a prize tier never counts) and are not Corbel's own wallets get their prizes, all
 * services: Credits, a tier's limits for a week, free x402 calls through a Corbel key and a badge on the holder card.
 * PAPER_LEAGUE.growShare of our net Credits markup that week is added to the Credits prizes. The podium is sealed on
 * chain through the ledger wallet (a hash of the week's podium in the calldata), so it can never be changed later.
 * The champion picks the market of the week after next. Once a month is over, its best player by podium points gets
 * PAPER_LEAGUE.monthCredits in Credits.
 */
import { createHash } from "node:crypto";
import { keccak256, toHex, type Hex } from "viem";
import { PAPER_LEAGUE } from "@corbel/config";
import { store } from "./store";
import { finishedRuns, type Universe } from "./crashTest";
import { baseTier, grantBoost } from "./tiers";
import { grantCredits, markupEarned } from "./credits";
import { grantFreeCalls } from "./freeCalls";
import { limitKey } from "./sybil";
import { isOurs } from "./x402";
import { weekOf } from "./points";
import { weekEnd } from "./payout";
import { postAnchor } from "./anchorPost";

const WEEK = 7 * 86_400_000;
/** The first league week: nothing before it is settled or paid. */
export const FIRST_WEEK = () => process.env.PAPER_LEAGUE_FROM || "2026-W50";

const db = () =>
  store(
    "paperleague",
    `CREATE TABLE IF NOT EXISTS weeks (week TEXT PRIMARY KEY, at INTEGER NOT NULL, json TEXT NOT NULL, hash TEXT NOT NULL, tx TEXT);
     CREATE TABLE IF NOT EXISTS picks (week TEXT PRIMARY KEY, universe TEXT NOT NULL, by_week TEXT NOT NULL, at INTEGER NOT NULL);
     CREATE TABLE IF NOT EXISTS months (month TEXT PRIMARY KEY, wallet TEXT, player TEXT, points INTEGER, at INTEGER NOT NULL);`,
  );

/** Monday 00:00 UTC that starts an ISO week, in ms. */
export const weekStart = (week: string) => weekEnd(week) * 1000 - WEEK;
const weekAfter = (week: string, n = 1) => weekOf(weekStart(week) + n * WEEK + 3_600_000);
/** A player's public name: a short hash of the person, never the wallet. */
const playerId = (key: string) => createHash("sha256").update(`corbel-league:${key}`).digest("hex").slice(0, 8);
const listed = (v: string | undefined) => (v ?? "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
const ours = (w: string) => isOurs(w) || listed(process.env.NO_POINTS_WALLETS).includes(w.toLowerCase()) || listed(process.env.TEAM_WALLETS).includes(w.toLowerCase());

export type Standing = { player: string; key: string; wallet: string; name: string; plan: string; runs: number; hours: number; score: number; best: number; qualified: boolean; eligible: boolean; why: string | null };

/** The market a week is played on: set by a champion two weeks before, else every market. */
export function ruleOf(week: string): { universe: Universe; by: string | null } {
  const p = db()?.prepare("SELECT universe, by_week FROM picks WHERE week = ?").get(week) as { universe: Universe; by_week: string } | undefined;
  return p ? { universe: p.universe, by: p.by_week } : { universe: "all", by: null };
}

/** Every player of a week, best first. `eligible` is checked against the coins held now. */
export function standings(week: string): Standing[] {
  const from = weekStart(week), to = from + WEEK;
  const rule = ruleOf(week);
  const runs = finishedRuns(from, to).filter((r) => rule.universe === "all" || r.universe === rule.universe);
  const by = new Map<string, { key: string; wallets: Map<string, number>; rets: number[]; hours: number; names: Map<string, { n: number; plan: string; best: number }> }>();
  for (const r of runs) {
    const key = limitKey(r.wallet).key;
    const p = by.get(key) ?? { key, wallets: new Map<string, number>(), rets: [] as number[], hours: 0, names: new Map<string, { n: number; plan: string; best: number }>() };
    p.wallets.set(r.wallet, (p.wallets.get(r.wallet) ?? 0) + 1);
    p.rets.push(r.ret);
    p.hours += (r.ended - r.created) / 3_600_000;
    const n = p.names.get(r.name) ?? { n: 0, plan: r.plan, best: -Infinity };
    n.n++;
    if (r.ret > n.best) Object.assign(n, { best: r.ret, plan: r.plan });
    p.names.set(r.name, n);
    by.set(key, p);
  }
  const out: Standing[] = [];
  for (const p of by.values()) {
    const wallet = [...p.wallets.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const [name, top] = [...p.names.entries()].sort((a, b) => b[1].n - a[1].n || b[1].best - a[1].best)[0]!;
    const qualified = p.rets.length >= PAPER_LEAGUE.minRuns && p.hours >= PAPER_LEAGUE.minHours - 1e-9;
    const isOursW = [...p.wallets.keys()].some(ours);
    const held = baseTier(wallet);
    const why = !qualified ? `needs ${PAPER_LEAGUE.minRuns} runs and ${PAPER_LEAGUE.minHours} paper hours` : isOursW ? "Corbel's own wallet" : !held ? "holds no tier: prizes need Light (100k for 7 days)" : null;
    out.push({
      player: playerId(p.key),
      key: p.key,
      wallet,
      name,
      plan: top.plan,
      runs: p.rets.length,
      hours: Math.round(p.hours * 10) / 10,
      score: p.rets.reduce((a, b) => a + b, 0) / p.rets.length,
      best: Math.max(...p.rets),
      qualified,
      eligible: why === null,
      why,
    });
  }
  return out.sort((a, b) => Number(b.qualified) - Number(a.qualified) || b.score - a.score || b.runs - a.runs);
}

export type Podium = { place: number; player: string; wallet: string; name: string; plan: string; score: number; runs: number; credits: number; tier: string; calls: number; badge: string }[];
type WeekRow = { week: string; at: number; json: string; hash: string; tx: string | null };

/** The Credits added to this week's prizes from our markup, split 50/30/20. */
export function growOf(week: string): number[] {
  const from = weekStart(week);
  const extra = markupEarned(from, from + WEEK, PAPER_LEAGUE.markupFloor, ours) * PAPER_LEAGUE.growShare;
  return PAPER_LEAGUE.split.map((s) => Math.floor(extra * s * 100) / 100);
}

/** Settles one closed week once: picks the podium, gives the prizes, seals the podium on chain. */
export async function settle(week: string, now = Date.now()): Promise<Podium | null> {
  const d = db();
  if (!d || weekStart(week) + WEEK > now) return null;
  if (d.prepare("SELECT 1 FROM weeks WHERE week = ?").get(week)) return null;
  const grow = growOf(week);
  const top = standings(week).filter((s) => s.eligible).slice(0, 3);
  const podium: Podium = top.map((s, i) => {
    const p = PAPER_LEAGUE.prizes[i]!;
    return { place: i + 1, player: s.player, wallet: s.wallet, name: s.name, plan: s.plan, score: s.score, runs: s.runs, credits: Math.round((p.credits + (grow[i] ?? 0)) * 100) / 100, tier: p.tier, calls: p.calls, badge: p.badge };
  });
  const pub = podium.map(({ wallet: _w, ...x }) => x);
  const hash = keccak256(toHex(JSON.stringify({ week, podium: pub })));
  // the row goes in first: a week is settled once, even if a prize grant below fails and is given again by hand
  d.prepare("INSERT INTO weeks (week, at, json, hash, tx) VALUES (?, ?, ?, ?, NULL)").run(week, now, JSON.stringify(podium), hash);
  for (const p of podium) {
    const ref = `league:${week}:${p.place}`;
    grantCredits(p.wallet, p.credits, ref);
    grantBoost(p.wallet, p.tier as "core" | "full" | "plus", PAPER_LEAGUE.boostDays, ref);
    grantFreeCalls(p.wallet, p.calls, PAPER_LEAGUE.callsDays, ref);
  }
  // sealed on chain: "corbel-league", the week as a number, the hash of the public podium
  const n = Number(week.replace("-W", ""));
  postAnchor(`${toHex("corbel-league")}${n.toString(16).padStart(16, "0")}${hash.slice(2)}` as Hex)
    .then((tx) => tx && d.prepare("UPDATE weeks SET tx = ? WHERE week = ?").run(tx, week))
    .catch(() => undefined);
  return podium;
}

/** Settled weeks, newest first, without wallets. */
export function hallOfFame(limit = 12) {
  const rows = (db()?.prepare("SELECT * FROM weeks ORDER BY week DESC LIMIT ?").all(limit) ?? []) as WeekRow[];
  return rows.map((r) => ({ week: r.week, at: r.at, hash: r.hash, tx: r.tx, podium: (JSON.parse(r.json) as Podium).map(({ wallet: _w, ...x }) => x) }));
}

/** The podium places a wallet has won, for the badges on its holder card. */
export function badgesOf(wallet: string): { week: string; place: number; badge: string }[] {
  const w = wallet.toLowerCase();
  const rows = (db()?.prepare("SELECT week, json FROM weeks ORDER BY week DESC").all() ?? []) as { week: string; json: string }[];
  return rows.flatMap((r) => (JSON.parse(r.json) as Podium).filter((p) => p.wallet.toLowerCase() === w).map((p) => ({ week: r.week, place: p.place, badge: p.badge })));
}

/** True for a wallet on a podium in the last four weeks: the early look at new tools. */
export const earlyAccess = (wallet: string) => badgesOf(wallet).some((b) => weekStart(b.week) > Date.now() - 5 * WEEK);

/** The last settled week's champion: their plan and the week they may pick a market for. */
export function champion(now = Date.now()) {
  const r = db()?.prepare("SELECT * FROM weeks ORDER BY week DESC LIMIT 1").get() as WeekRow | undefined;
  const first = r ? (JSON.parse(r.json) as Podium)[0] : undefined;
  if (!r || !first) return null;
  const pickFor = weekAfter(r.week, 2);
  const pickUntil = weekStart(weekAfter(r.week, 2));
  return { week: r.week, player: first.player, wallet: first.wallet, name: first.name, plan: first.plan, score: first.score, pickFor, pickUntil, canPick: now < pickUntil };
}

/** The champion sets the market of the week after next, once. */
export function pick(wallet: string, universe: Universe, now = Date.now()): string | null {
  const c = champion(now);
  if (!c || c.wallet.toLowerCase() !== wallet.toLowerCase()) return "Only the last week's champion picks the market.";
  if (!c.canPick) return "The time to pick has passed.";
  if (!["all", "tokens", "stocks"].includes(universe)) return "Pick all, tokens or stocks.";
  const r = db()?.prepare("INSERT OR IGNORE INTO picks (week, universe, by_week, at) VALUES (?, ?, ?, ?)").run(c.pickFor, universe, c.week, now);
  return r && Number(r.changes) > 0 ? null : "The market for that week is already set.";
}

/** Settles every closed league week, and every closed month's best player. */
export async function settleDue(now = Date.now()) {
  const done: string[] = [];
  for (let w = FIRST_WEEK(); weekStart(w) + WEEK <= now; w = weekAfter(w)) {
    if (await settle(w, now)) done.push(w);
  }
  settleMonths(now);
  return done;
}

/** A month's best player by podium points (3/2/1), once the month is over; a week belongs to the month of its Thursday. */
export function settleMonths(now = Date.now()) {
  const d = db();
  if (!d) return;
  const rows = d.prepare("SELECT week, json FROM weeks").all() as { week: string; json: string }[];
  const byMonth = new Map<string, Map<string, { wallet: string; player: string; points: number }>>();
  for (const r of rows) {
    const month = new Date(weekStart(r.week) + 3 * 86_400_000).toISOString().slice(0, 7);
    const m = byMonth.get(month) ?? new Map();
    for (const p of JSON.parse(r.json) as Podium) {
      const k = p.player;
      const x = m.get(k) ?? { wallet: p.wallet, player: p.player, points: 0 };
      x.points += PAPER_LEAGUE.monthPoints[p.place - 1] ?? 0;
      m.set(k, x);
    }
    byMonth.set(month, m);
  }
  for (const [month, m] of byMonth) {
    // a month's last week ends at most four days into the next month: wait five, so every week of it is in
    const [y, mo] = month.split("-").map(Number) as [number, number];
    if (now < Date.UTC(y, mo, 1) + 5 * 86_400_000 || d.prepare("SELECT 1 FROM months WHERE month = ?").get(month)) continue;
    const best = [...m.values()].sort((a, b) => b.points - a.points)[0];
    d.prepare("INSERT INTO months (month, wallet, player, points, at) VALUES (?, ?, ?, ?, ?)").run(month, best?.wallet ?? null, best?.player ?? null, best?.points ?? 0, now);
    if (best && baseTier(best.wallet)) grantCredits(best.wallet, PAPER_LEAGUE.monthCredits, `league-month:${month}`);
  }
}

/** Months settled, newest first, without wallets. */
export const monthChampions = () => ((db()?.prepare("SELECT month, player, points FROM months ORDER BY month DESC LIMIT 12").all() ?? []) as { month: string; player: string | null; points: number }[]);

const G = globalThis as unknown as { __paperLeague?: ReturnType<typeof setInterval> };
/** The worker settles closed weeks every 30 minutes. */
export function startPaperLeague() {
  if (G.__paperLeague) return;
  const tick = () => void settleDue().then((w) => w.length && console.log("[league] settled", w.join(", "))).catch((e) => console.error("[league]", String(e).slice(0, 160)));
  G.__paperLeague = setInterval(tick, 30 * 60_000);
  G.__paperLeague.unref?.();
  setTimeout(tick, 90_000).unref?.();
}
