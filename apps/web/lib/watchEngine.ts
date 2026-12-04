/**
 * Watchlist re-checks and alerts. Every SWEEP_MS the tokens on anyone's watchlist are checked again with the same
 * report the token check runs, and compared with the last snapshot. What changed for the worse becomes an event:
 *   check     a check got worse (pass → caution or fail, caution → fail), with the new finding
 *   liquidity the pool's depth fell by half or more since the last look
 *   ticker    another contract started using the same ticker (a lookalike)
 *   drain     a watched wallet lost half or more of its ETH, WETH or USDG since the last look (the drain alarm)
 * Events are kept on disk (the last EVENTS_KEPT); a wallet's feed is the events of the tokens it watches. Nothing about
 * the wallet is sent anywhere; Telegram delivery, when configured, goes through lib/telegram.
 */
import { holderOk } from "./holderGate";
import { runsJobs } from "@/lib/role";
import { asBackground, getClient, readMid, readWallet, redact } from "@corbel/data/chain";
import { buildReport } from "@/lib/reportSlots";
import { creatorRecord, launchCreator, launchTx, launcherHistory, poolLauncher, sameTicker, v4PoolsFor } from "@corbel/indexer";
import { store } from "./store";
import { walletsWatchedBy, watchedAddresses, watchedBy, watchedTokens } from "./watchlist";
import { HELD, drainFor } from "@corbel/config";
import { tierOf } from "./tiers";
import { readMarket } from "@corbel/data/chain";

export const SWEEP_MS = 15 * 60_000;
const MAX_TOKENS = 40;
const EVENTS_KEPT = 2000;
const RANK: Record<string, number> = { pass: 0, unknown: 1, warn: 1, fail: 2 };

/**
 * Event kinds. The slow sweep (every SWEEP_MS, the full report) makes check, liquidity, ticker and drain; the fast feed
 * sweep (every FEED_MS, the pool's own swaps) makes creator (the token's creator bought or sold), whale (a single swap
 * of $1,000 or more), pool (liquidity taken out of the pool) and curve (a launch curve close to moving to a pool).
 */
export type WatchEvent = { id: number; token: string; symbol: string; kind: "check" | "liquidity" | "ticker" | "drain" | "creator" | "whale" | "pool" | "curve" | "loan"; text: string; at: number };
type Snap = { symbol: string; checks: Record<string, { result: string; name: string }>; liquidity: number | null; twins: number | null };

const db = () =>
  store(
    "watchengine",
    `CREATE TABLE IF NOT EXISTS snap (token TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL);
     CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL, symbol TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
     CREATE INDEX IF NOT EXISTS events_token ON events(token, at);`,
  );

const G = globalThis as unknown as { __corbelWatch?: { timer: ReturnType<typeof setInterval> | null; busy: boolean; last: number; listeners: ((e: WatchEvent) => void)[]; feedTimer?: ReturnType<typeof setInterval> | null; feedBusy?: boolean } };
const st = (G.__corbelWatch ??= { timer: null, busy: false, last: 0, listeners: [] });

/** Called with every new event (lib/telegram subscribes to send them). */
export function onWatchEvent(fn: (e: WatchEvent) => void) {
  st.listeners.push(fn);
}

/** What changed for the worse between two snapshots. Pure, for tests. */
export function diffSnaps(prev: Snap, next: Snap): { kind: WatchEvent["kind"]; text: string }[] {
  const out: { kind: WatchEvent["kind"]; text: string }[] = [];
  for (const [id, c] of Object.entries(next.checks)) {
    const was = prev.checks[id];
    if (was && (RANK[c.result] ?? 1) > (RANK[was.result] ?? 1)) out.push({ kind: "check", text: `${c.name} went from ${was.result === "warn" ? "caution" : was.result} to ${c.result === "warn" ? "caution" : c.result}.` });
  }
  if (prev.liquidity && next.liquidity !== null && next.liquidity <= prev.liquidity / 2)
    out.push({ kind: "liquidity", text: `Pool depth fell from $${Math.round(prev.liquidity).toLocaleString("en-US")} to $${Math.round(next.liquidity).toLocaleString("en-US")}.` });
  if (prev.twins !== null && next.twins !== null && next.twins > prev.twins) out.push({ kind: "ticker", text: `${next.twins - prev.twins} new contract${next.twins - prev.twins === 1 ? "" : "s"} now use${next.twins - prev.twins === 1 ? "s" : ""} the ticker ${next.symbol}.` });
  return out;
}

async function look(token: string, label: string): Promise<Snap | null> {
  const client = getClient(process.env.RPC_URL);
  if (!client) return null;
  const r = await buildReport(client, token as `0x${string}`, token, { v4PoolsFor, launcherHistory, sameTicker, poolLauncher, launchCreator, creatorRecord, launchTx });
  const mid = await readMid(client, token as `0x${string}`).catch(() => null);
  const symbol = r.meta?.symbol ?? label ?? token.slice(0, 8);
  return {
    symbol,
    checks: Object.fromEntries(r.checks.map((c) => [c.id, { result: c.result, name: c.name }])),
    liquidity: mid?.liquidity ?? null,
    twins: r.meta?.symbol ? sameTicker(r.meta.symbol, token) : null,
  };
}

/** Funds that left a wallet: each of ETH, WETH and USDG that fell by half or more. Pure, for tests. */
export function diffWallet(prev: Record<string, number>, next: Record<string, number>): string[] {
  return Object.entries(prev)
    .filter(([k, v]) => v > 0 && (next[k] ?? 0) <= v / 2)
    .map(([k, v]) => `Funds left: ${k} ${v.toLocaleString("en-US", { maximumFractionDigits: 4 })} → ${(next[k] ?? 0).toLocaleString("en-US", { maximumFractionDigits: 4 })}.`);
}

function emit(token: string, symbol: string, kind: WatchEvent["kind"], text: string): number {
  const d = db()!;
  const now = Date.now();
  const res = d.prepare("INSERT INTO events (token, symbol, kind, text, at) VALUES (?, ?, ?, ?, ?)").run(token, symbol, kind, text, now);
  const ev: WatchEvent = { id: Number(res.lastInsertRowid), token, symbol, kind, text, at: now };
  for (const fn of st.listeners) {
    try {
      fn(ev);
    } catch {
      /* a listener never stops the sweep */
    }
  }
  return 1;
}

/** One pass over the watched tokens. Never runs twice at once. */
export async function sweepWatch(): Promise<number> {
  if (st.busy) return 0;
  const d = db();
  if (!d) return 0;
  st.busy = true;
  let made = 0;
  try {
    for (const w of watchedTokens(MAX_TOKENS)) {
      const token = w.token.toLowerCase();
      const next = await look(token, w.label).catch((e) => (console.error("[watch]", redact(e)), null));
      if (!next) continue;
      const row = d.prepare("SELECT data FROM snap WHERE token = ?").get(token) as { data: string } | undefined;
      const now = Date.now();
      if (row) {
        for (const e of diffSnaps(JSON.parse(row.data) as Snap, next)) made += emit(token, next.symbol, e.kind, e.text);
      }
      d.prepare("INSERT INTO snap (token, at, data) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET at = excluded.at, data = excluded.data").run(token, now, JSON.stringify(next));
    }
    // watched wallets: the drain alarm compares the base balances with the last look
    const client = getClient(process.env.RPC_URL);
    for (const w of client && !HELD.drain ? watchedAddresses(MAX_TOKENS, (owner) => (holderOk(owner, "drain") ? drainFor(tierOf(owner)) : false)) : []) {
      const r = await readWallet(client!, w as `0x${string}`).catch(() => null);
      if (!r) continue;
      const next = Object.fromEntries(r.balances.map((b) => [b.symbol, Number(b.value)]));
      const row = d.prepare("SELECT data FROM snap WHERE token = ?").get(`w:${w}`) as { data: string } | undefined;
      if (row) for (const text of diffWallet(JSON.parse(row.data) as Record<string, number>, next)) made += emit(w, `${w.slice(0, 6)}…${w.slice(-4)}`, "drain", text);
      d.prepare("INSERT INTO snap (token, at, data) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET at = excluded.at, data = excluded.data").run(`w:${w}`, Date.now(), JSON.stringify(next));
    }
    d.exec(`DELETE FROM events WHERE id <= (SELECT MAX(id) - ${EVENTS_KEPT} FROM events)`);
    st.last = Date.now();
  } finally {
    st.busy = false;
  }
  return made;
}

/** Starts the sweep timer once per process; the first pass runs in the background right away. */
/* ---------------------------------------------------------------------------------------------------------------
 * The fast feed sweep (My feed, 2026-11-30): every FEED_MS, for every watched token, the pool's latest swaps and
 * liquidity moves. It takes the terminal's shared read when it is fresh (no chain call), otherwise reads the last four
 * hours of the pool. The first look at a token only sets the mark; events start from the next look.
 */
export const FEED_MS = 3 * 60_000;
const BIG_USD = 1_000;
type Trade = { t: number; side: "buy" | "sell"; base: number; token: number; who: string; from?: string; tx: string };
type Lp = { t: number; kind: "add" | "remove"; base: number | null; tx: string };
type Mkt = { trades?: Trade[]; lp?: Lp[]; dev?: { address: string } | null; base?: { usd: number; symbol?: string }; token?: { symbol?: string }; pool?: { id: string } };
const fmtUsd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const qty = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : v.toFixed(2));
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

async function marketOf(token: string): Promise<Mkt | null> {
  // the terminal's own read, when someone opened the token in the last few minutes
  const cache = (globalThis as unknown as { __corbelMarketCache?: Map<string, { at: number; body: unknown }> }).__corbelMarketCache;
  for (const w of [4, 24, 36, 12, 1]) {
    const c = cache?.get(`${token}:${w}`);
    if (c && Date.now() - c.at < FEED_MS && !(c.body as { none?: boolean }).none) return c.body as Mkt;
  }
  const client = getClient(process.env.RPC_URL);
  if (!client) return null;
  const m = (await readMarket(client, token as `0x${string}`, v4PoolsFor(token) ?? [], 4)) as unknown as Mkt | null;
  if (!m) return null;
  const creator = launchCreator(token);
  const who = m.pool ? poolLauncher(m.pool.id) : null;
  const hist = who ? launcherHistory(who) : null;
  m.dev = creator ? { address: creator } : who && hist && hist.launches <= 3 ? { address: who.toLowerCase() } : null;
  return m;
}

/** Curves on launchpads from the shared brief (/api/pads/brief): share of the curve sold, by token. */
function curves(): Map<string, number> {
  const b = (globalThis as unknown as { __corbelBrief?: { body?: { near?: { token: string; sold: number }[] } } }).__corbelBrief?.body;
  return new Map((b?.near ?? []).map((n) => [n.token.toLowerCase(), n.sold]));
}

export async function sweepFeed(): Promise<number> {
  const d = db();
  if (!d || st.feedBusy) return 0;
  st.feedBusy = true;
  let made = 0;
  try {
    const near = curves();
    for (const w of watchedTokens(60)) {
      const token = w.token.toLowerCase();
      const m = await marketOf(token).catch(() => null);
      const key = `m:${token}`;
      const row = d.prepare("SELECT data FROM snap WHERE token = ?").get(key) as { data: string } | undefined;
      const prev = row ? (JSON.parse(row.data) as { t: number; lp: number; curve: number }) : null;
      const sym = m?.token?.symbol || w.label || short(token);
      const rate = m?.base?.usd || 0;
      const trades = (m?.trades ?? []).filter((x) => x.t > (prev?.t ?? Infinity));
      const lps = (m?.lp ?? []).filter((x) => x.t > (prev?.lp ?? Infinity));
      const dev = m?.dev?.address?.toLowerCase();
      if (prev) {
        // the creator: every trade, the last three
        for (const x of trades.filter((x) => dev && (x.from ?? x.who)?.toLowerCase() === dev).slice(-3))
          made += emit(token, sym, "creator", `The creator ${x.side === "sell" ? "sold" : "bought"} ${qty(x.token)} ${sym}${rate ? ` for about ${fmtUsd(x.base * rate)}` : ""}.`);
        // single swaps of $1,000 or more: the three largest, and how many more
        const big = trades.filter((x) => rate && x.base * rate >= BIG_USD && (x.from ?? x.who)?.toLowerCase() !== dev).sort((a, b) => b.base - a.base);
        for (const x of big.slice(0, 3)) made += emit(token, sym, "whale", `A ${fmtUsd(x.base * rate)} ${x.side} by ${short(x.from ?? x.who)}.`);
        if (big.length > 3) made += emit(token, sym, "whale", `${big.length - 3} more swaps of ${fmtUsd(BIG_USD)} or more in the last few minutes.`);
        // liquidity taken out of the pool
        for (const x of lps.filter((x) => x.kind === "remove").slice(-3))
          made += emit(token, sym, "pool", `Liquidity taken out of the pool${x.base && rate ? `: about ${fmtUsd(2 * x.base * rate)}` : ""}.`);
      }
      // a launch curve passing 80%, said once
      const sold = near.get(token) ?? 0;
      if (prev && sold >= 0.8 && (prev.curve ?? 0) < 0.8) made += emit(token, sym, "curve", `${Math.round(sold * 100)}% of its launch curve is sold: it moves to a pool soon.`);
      const t = (m?.trades ?? []).reduce((a, x) => (x.t > a ? x.t : a), prev?.t ?? 0);
      const lp = (m?.lp ?? []).reduce((a, x) => (x.t > a ? x.t : a), prev?.lp ?? 0);
      d.prepare("INSERT INTO snap (token, at, data) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET at = excluded.at, data = excluded.data").run(key, Date.now(), JSON.stringify({ t, lp, curve: Math.max(sold, prev?.curve ?? 0) }));
    }
  } finally {
    st.feedBusy = false;
  }
  return made;
}

/**
 * Loans against stock tokens held by watched wallets (lib/loanWatch), every FEED_MS: an event when a loan falls
 * through health 1.10 and again through 1.03; back above 1.15 it is armed again. The step said last is kept per
 * wallet and market in the snapshot table ("l:<wallet>:<market>").
 */
const loanSt = (globalThis as unknown as { __corbelLoans?: { busy: boolean; timer: ReturnType<typeof setInterval> | null } }).__corbelLoans ??= { busy: false, timer: null };
export async function sweepLoans(): Promise<number> {
  if (loanSt.busy) return 0;
  const d = db();
  const client = getClient(process.env.RPC_URL);
  if (!d || !client) return 0;
  loanSt.busy = true;
  let made = 0;
  try {
    const { loansOf, loanAlert } = await import("./loanWatch");
    for (const w of watchedAddresses(MAX_TOKENS)) {
      const loans = await loansOf(client as never, w as `0x${string}`).catch((e) => (console.error("[loans]", redact(e)), null));
      for (const l of loans ?? []) {
        const key = `l:${w}:${l.market}`;
        const row = d.prepare("SELECT data FROM snap WHERE token = ?").get(key) as { data: string } | undefined;
        const was = row ? (JSON.parse(row.data) as { said: number }).said : 0;
        const a = loanAlert(l, was);
        if (!a) continue;
        if (a.text) made += emit(w, `${w.slice(0, 6)}…${w.slice(-4)}`, "loan", a.text);
        d.prepare("INSERT INTO snap (token, at, data) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET at = excluded.at, data = excluded.data").run(key, Date.now(), JSON.stringify({ said: a.said, health: l.health }));
      }
    }
  } finally {
    loanSt.busy = false;
  }
  return made;
}

export function startWatchSweep() {
  if (!runsJobs()) return; // a web process leaves this to the worker (lib/role)
  if (!loanSt.timer && process.env.CHAIN_READS) {
    loanSt.timer = setInterval(() => void asBackground(sweepLoans), FEED_MS);
    loanSt.timer.unref?.();
  }
  if (!st.feedTimer && process.env.CHAIN_READS) {
    st.feedTimer = setInterval(() => void asBackground(sweepFeed), FEED_MS);
    st.feedTimer.unref?.();
  }
  if (st.timer || !process.env.CHAIN_READS) return;
  st.timer = setInterval(() => void asBackground(sweepWatch), SWEEP_MS);
  st.timer.unref?.();
  void asBackground(sweepWatch);
}

/** A wallet's alert feed: events of the tokens it watches, newest first, and when the tokens were last checked. */
export function feedOf(owner: string, limit = 50): { events: WatchEvent[]; checkedAt: number | null; watching: number } {
  const d = db();
  const tokens = [...watchedBy(owner), ...walletsWatchedBy(owner)];
  if (!d || !tokens.length) return { events: [], checkedAt: null, watching: tokens.length };
  const q = tokens.map(() => "?").join(",");
  const events = d.prepare(`SELECT id, token, symbol, kind, text, at FROM events WHERE token IN (${q}) ORDER BY at DESC LIMIT ?`).all(...tokens, limit) as WatchEvent[];
  const c = d.prepare(`SELECT MAX(at) AS at FROM snap WHERE token IN (${q}) OR token IN (${q.split(",").map(() => "?").join(",")})`).get(...tokens, ...tokens.map((t) => `w:${t}`)) as { at: number | null };
  return { events, checkedAt: c.at, watching: tokens.length };
}
