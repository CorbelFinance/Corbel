/**
 * Keeps the week of candles behind the little week lines in the Stocks tables full, whether or not anyone opened the
 * token. Without it a token's candles exist only for the hours someone had its chart open, so its line shows flat
 * steps across the gaps, or nothing at all.
 *
 * The tokens come from the tables asking for week lines (at most 60 kept in the line). One server loop, one token at a
 * time, in the background slot, with a pause between reads, so visitors never cause chain reads of their own:
 * - every 30 minutes a token's newest span is read again;
 * - once a day its last seven days are read span by span (about 21 hours each), filling whatever was missing.
 * Every candle comes from a real swap; nothing is drawn in between.
 *
 * The week lines read their own series in dollars ("usd:<token>"). The shared candle store keeps each read in the
 * base of the pool it came from, and a token's deepest pool can switch between WETH and USDG, which would mix prices
 * near 0.2 and near 350 in one line. A WETH-based swap is turned into dollars at the ETH price of its own five
 * minutes; a swap with no ETH price that close is left out rather than guessed.
 *
 * The ETH price is sampled here every five minutes with one cheap read and kept on disk ("ethusd"), plus any WETH
 * candles the store already has. WETH's own history is never read: it trades in thousands of pools, and reading it
 * took the server past 3 GB in seconds (2 Dec 2026, live killed for memory three minutes after start).
 */
import { getClient, readMarket, readEthUsd, asBackground, RH } from "@corbel/data/chain";
import { store } from "./store";
import { follows, runsJobs } from "./role";
import { v4PoolsFor } from "./v4extra";
import { candlesOf, keepCandles } from "./candleStore";
import { wantHistory } from "./candleBackfill";

const WINDOW = 25_000; // blocks per log window, as the market reader uses
const SPAN = 28; // windows per read: about 21 hours (350k blocks took 10.6 h on 2 Dec 2026)
const FRESH = 30 * 60_000;
const WEEK_EVERY = 24 * 3_600_000;
const PAUSE = 2_500;
const MAX = 60;
const WETH = RH.WETH.toLowerCase();
const B = 300;

/** The series key the week lines read: dollars per token. */
export const usdKey = (token: string) => `usd:${token.toLowerCase()}`;

type Mk = NonNullable<Awaited<ReturnType<typeof readMarket>>>;
/** Keeps a read's swaps in dollars; returns how many swaps had no WETH price near enough to convert. */
function keepUsd(k: string, m: Mk, skipNewest: boolean): number {
  if (m.base.symbol === "USDG") {
    keepCandles(usdKey(k), m.trades, m.since, { skipNewest });
    return 0;
  }
  const now = Math.floor(Date.now() / 1000);
  const eth = new Map(candlesOf(WETH, B, now + B, Math.ceil((now - m.since) / 86_400) + 1).map((b) => [b.t, b.c]));
  for (const r of ethDb()?.prepare("SELECT t, p FROM eth WHERE t >= ?").all(m.since - 3600) as { t: number; p: number }[] ?? []) eth.set(r.t, r.p);
  let missed = 0;
  const trades = m.trades.flatMap((x) => {
    // the WETH price of the swap's own five minutes, or the nearest earlier one within the hour
    for (let t = Math.floor(x.t / B) * B, i = 0; i < 12; i++, t -= B) {
      const p = eth.get(t);
      if (p && p > 0) return [{ ...x, price: x.price * p, base: x.base * p }];
    }
    missed++;
    return [];
  });
  keepCandles(usdKey(k), trades, m.since, { skipNewest });
  return missed;
}

/** ETH in dollars per five minutes, sampled by this server (one read each), kept 14 days. */
const ethDb = () => store("ethusd", "CREATE TABLE IF NOT EXISTS eth (t INTEGER PRIMARY KEY, p REAL NOT NULL);");
const ethSt = (globalThis as unknown as { __corbelEthUsd?: { timer: ReturnType<typeof setInterval> | null } }).__corbelEthUsd ??= { timer: null };
function sampleEth() {
  if (ethSt.timer) return;
  const take = async () => {
    const client = getClient(process.env.RPC_URL);
    if (!client) return;
    const p = await asBackground(() => readEthUsd(client)).catch(() => 0);
    if (!(p > 0)) return;
    const t = Math.floor(Date.now() / 1000 / B) * B;
    ethDb()?.prepare("INSERT OR REPLACE INTO eth (t, p) VALUES (?, ?)").run(t, p);
    ethDb()?.prepare("DELETE FROM eth WHERE t < ?").run(t - 14 * 86_400);
  };
  ethSt.timer = setInterval(() => void take(), B * 1000);
  ethSt.timer.unref?.();
  void take();
}

/** Tokens a web process asked for (lib/role); the worker reads them every minute. Kept two hours. */
const wantDb = () => store("stockwant", "CREATE TABLE IF NOT EXISTS want (token TEXT PRIMARY KEY, at INTEGER NOT NULL);");
const wantSt = (globalThis as unknown as { __corbelWant?: { timer: ReturnType<typeof setInterval> | null } }).__corbelWant ??= { timer: null };
function takeWanted() {
  if (wantSt.timer) return;
  const pull = () => {
    const d = wantDb();
    if (!d) return;
    const cut = Math.floor(Date.now() / 1000) - 7200;
    d.prepare("DELETE FROM want WHERE at < ?").run(cut);
    const rows = d.prepare("SELECT token FROM want ORDER BY at DESC LIMIT ?").all(MAX) as { token: string }[];
    if (rows.length) keepWeek(rows.map((r) => r.token));
  };
  wantSt.timer = setInterval(pull, 60_000);
  wantSt.timer.unref?.();
}

type Kept = { fresh: number; week: number };
const G = globalThis as unknown as { __corbelStockCandles?: { kept: Map<string, Kept>; queue: string[]; running: boolean } };
const st = (G.__corbelStockCandles ??= { kept: new Map<string, Kept>(), queue: [] as string[], running: false });

/** Whether this server has read the token's whole last week from the chain (so a flat stretch means no swaps, not a hole). */
export function weekRead(token: string): boolean {
  return (st.kept.get(token.toLowerCase())?.week ?? 0) > 0;
}

/** Tokens whose week lines are on screen. Cheap to call on every request: due tokens join the line, once. */
export function keepWeek(tokens: string[]) {
  if (follows()) {
    const d = wantDb();
    const at = Math.floor(Date.now() / 1000);
    if (d) for (const t of tokens.slice(0, MAX)) d.prepare("INSERT OR REPLACE INTO want (token, at) VALUES (?, ?)").run(t.toLowerCase(), at);
    return;
  }
  if (runsJobs()) takeWanted();
  const now = Date.now();
  for (const t of tokens) {
    const k = t.toLowerCase();
    const s = st.kept.get(k);
    const due = !s || now - s.fresh > FRESH || now - s.week > WEEK_EVERY;
    if (k !== WETH && due && !st.queue.includes(k)) st.queue.push(k);
  }
  if (st.queue.length > MAX) st.queue.splice(0, st.queue.length - MAX);
  sampleEth();
  void run();
}

async function run() {
  if (st.running) return;
  st.running = true;
  try {
    const client = getClient(process.env.RPC_URL);
    if (!client) return;
    while (st.queue.length) {
      // a busy server waits: the reads below hold a token's raw logs for 28 windows at once
      if (process.memoryUsage().heapUsed > 1.2e9) {
        await new Promise((r) => setTimeout(r, 60_000));
        continue;
      }
      const k = st.queue.shift()! as `0x${string}`;
      if (k === WETH) continue;
      const s = st.kept.get(k) ?? { fresh: 0, week: 0 };
      const now = Date.now();
      const week = now - s.week > WEEK_EVERY;
      try {
        // the newest span, then (once a day) back span by span until the week is covered
        let head: number | undefined;
        let missed = 0;
        for (let i = 0; i < (week ? 10 : 1); i++) {
          const m = await asBackground(() => readMarket(client, k, v4PoolsFor(k), SPAN, { head, maxTrades: 50_000, signers: false }));
          if (!m) break;
          keepCandles(k, m.trades, m.since, { skipNewest: i > 0 });
          if (k !== WETH) missed += keepUsd(k, m, i > 0);
          if (i === 0) wantHistory(k, m.head);
          if (m.since * 1000 < now - 7 * 86_400_000) break;
          // the next span ends one window into this one, so no candle falls between two spans
          head = m.from + WINDOW - 1;
          await new Promise((r) => setTimeout(r, PAUSE));
        }
        // a week counts as read only when every swap in it could be put in dollars
        st.kept.set(k, { fresh: now, week: week && missed === 0 ? now : s.week });
      } catch {
        // the node said no: the token comes back on a later request
      }
      if (st.kept.size > 2000) st.kept.delete(st.kept.keys().next().value!);
      await new Promise((r) => setTimeout(r, PAUSE));
    }
  } finally {
    st.running = false;
  }
}
