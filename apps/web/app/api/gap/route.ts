import { ISSUERS, RH, getClient, quote, readEthUsd, readMid, redact } from "@corbel/data/chain";
import { keccak256 } from "viem";
import { stockCandidates, v4PoolsBetween } from "@corbel/indexer";
import { guardWait } from "@/lib/guard";
import { store } from "@/lib/store";
import { followSnap, keepSnap, loadSnap } from "@/lib/snapshot";
import { follows } from "@/lib/role";
import { gapHistory, gapNote, recordWeekend, settle, storeRebuilt, waitingForOpen, weeksOf } from "@/lib/gapHistory";
import { rebuildToken, type Bar } from "@/lib/gapBackfill";
import { asBackground } from "@corbel/data/chain";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/gap → the weekend gap for issuer stock tokens: the pool's mid price on Robinhood Chain against
 * the stock's last regular-session close. Closes come from public chart data (delayed). One shared snapshot, refreshed every 10 minutes. Each refresh over a weekend also records the
 * chain price for the gap history (lib/gapHistory); GET /api/gap?history=1 returns that history.
 */
const TTL = 600_000;
const TOKENS = 80;
/**
 * `chain` is the price of ONE SHARE: Robinhood stock tokens pass dividends on by raising a multiplier in the token
 * (ERC-8056 `uiMultiplier`, 1e18 = 1), so one token stands for `mult` shares and its pool price is divided by it before
 * it meets the share's close (3 Dec 2026: MCD read +2.0% where the share gap was +1.5%; one token stands for 8 shares).
 * `perToken` keeps the pool's own price. `deep`: a $1,000 sale keeps 97% of its value (v4, where reserves are not read).
 */
export type GapRow = { token: string; symbol: string; name: string; chain: number; perToken: number; mult: number; liquidity: number | null; deep: boolean | null; pool: "v2" | "v4"; base: string; close: number | null; closeAt: number | null; last: number | null; gap: number | null };
const MULT_ABI = [{ type: "function", name: "uiMultiplier", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const;
/** The token's dividend multiplier, 1 when the token has none. */
async function multOf(client: NonNullable<ReturnType<typeof getClient>>, token: string): Promise<number> {
  const m = await client.readContract({ address: token as `0x${string}`, abi: MULT_ABI, functionName: "uiMultiplier" }).catch(() => null);
  const v = m === null ? 1 : Number(m) / 1e18;
  return v > 0 && Number.isFinite(v) ? v : 1;
}
type Snap = { at: number; rows: GapRow[]; source: string; ms: number };
const G = globalThis as unknown as { __corbelGap?: { snap: Snap | null; running: Promise<void> | null; err: string | null; timer: ReturnType<typeof setInterval> | null } };
const state = (G.__corbelGap ??= { snap: loadSnap<Snap>("gap"), running: null, err: null, timer: null });

/**
 * Closes already read, kept on disk: a close changes once a day, so one good read a day is enough and a restart must not forget it.
 */
const db = () => store("closes", "CREATE TABLE IF NOT EXISTS closes (symbol TEXT PRIMARY KEY, close REAL NOT NULL, at INTEGER NOT NULL, last REAL NOT NULL, read_at INTEGER NOT NULL);");
const closes = {
  get(symbol: string): { close: number; at: number; last: number } | undefined {
    const r = db()?.prepare("SELECT close, at, last FROM closes WHERE symbol = ?").get(symbol) as { close: number; at: number; last: number } | undefined;
    return r ?? undefined;
  },
  set(symbol: string, v: { close: number; at: number; last: number }) {
    db()?.prepare("INSERT INTO closes(symbol, close, at, last, read_at) VALUES(?,?,?,?,?) ON CONFLICT(symbol) DO UPDATE SET close = excluded.close, at = excluded.at, last = excluded.last, read_at = excluded.read_at").run(symbol, v.close, v.at, v.last, Date.now());
  },
  fresh(symbol: string) {
    const r = db()?.prepare("SELECT read_at FROM closes WHERE symbol = ?").get(symbol) as { read_at: number } | undefined;
    return !!r && Date.now() - r.read_at < 3 * 3600_000;
  },
};

async function lastClose(symbol: string) {
  if (!closes.fresh(symbol)) wantClose(symbol);
  return closes.get(symbol) ?? null;
}

const closeQ = (globalThis as unknown as { __corbelCloseQ?: { q: string[]; running: boolean } }).__corbelCloseQ ??= { q: [], running: false };
/** Reads stale closes in the background, one symbol at a time, at most two tries each; a refresh never waits on it. */
function wantClose(symbol: string) {
  if (!closeQ.q.includes(symbol)) closeQ.q.push(symbol);
  if (closeQ.running) return;
  closeQ.running = true;
  void (async () => {
    try {
      while (closeQ.q.length) {
        const sym = closeQ.q.shift()!;
        if (closes.fresh(sym)) continue;
        for (let i = 0; i < 2; i++) {
          const r = await readClose(sym).catch(() => null);
          if (r) {
            closes.set(sym, r);
            break;
          }
          await new Promise((res) => setTimeout(res, 3000));
        }
        await new Promise((res) => setTimeout(res, 800));
      }
    } finally {
      closeQ.running = false;
    }
  })();
}

/** Daily bars (day, open, close) for about half a year, oldest first. */
async function readBars(symbol: string): Promise<Bar[]> {
  const r = await fetch(`${process.env.CLOSES_API_URL ?? ""}/v8/finance/chart/${encodeURIComponent(symbol)}?range=6mo&interval=1d`, { headers: { "user-agent": "Mozilla/5.0", accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r?.ok) return [];
  const j = (await r.json().catch(() => null)) as { chart?: { result?: { timestamp: number[]; indicators: { quote: { open: (number | null)[]; close: (number | null)[] }[] } }[] } } | null;
  const res = j?.chart?.result?.[0];
  if (!res) return [];
  const q = res.indicators.quote[0];
  return res.timestamp.map((t, i) => ({ day: new Date(t * 1000).toISOString().slice(0, 10), open: q?.open[i] ?? null, close: q?.close[i] ?? null }));
}

/** Settles past weekends with the open of the first trading day after Friday (a Monday holiday moves it), a few per refresh. */
async function settleWeekends() {
  for (const w of waitingForOpen(Date.now()).slice(0, 8)) {
    const bars = await readBars(w.symbol).catch(() => []);
    const next = bars.filter((b) => b.day > w.week && b.open && b.open > 0).sort((a, b) => a.day.localeCompare(b.day))[0];
    if (next?.open) settle(w.week, w.symbol, next.open);
  }
}

/**
 * Once per symbol: rebuild its past weekends from the chain (lib/gapBackfill), in the background and one symbol at a
 * time so visitors' reads go first. A symbol is marked done only when its rebuild finished.
 */
const B = globalThis as unknown as { __corbelGapRebuild?: boolean };
async function rebuildPast(client: NonNullable<ReturnType<typeof getClient>>, stocks: { address: string; symbol: string; decimals: number | null }[]) {
  if (B.__corbelGapRebuild) return;
  B.__corbelGapRebuild = true;
  try {
    const head = await client.getBlockNumber();
    // up to this week's Friday: the live sweep owns the current weekend
    const before = Date.now() - 3 * 86_400_000;
    for (const s of stocks) {
      if (gapNote.get(`done:${s.symbol}`)) continue;
      const bars = await readBars(s.symbol).catch(() => []);
      if (!bars.length) continue;
      const mult = await multOf(client, s.address);
      const rows = await asBackground(() => rebuildToken(client, { ...s, mult }, bars, weeksOf(s.symbol), before, head)).catch((e: unknown) => (console.error("[gap rebuild]", s.symbol, redact(e)), null));
      if (rows === null) continue;
      storeRebuilt(rows);
      gapNote.set(`done:${s.symbol}`, String(Date.now()));
    }
  } finally {
    B.__corbelGapRebuild = false;
  }
}

/** Last completed regular-session close for a US ticker, from the public chart endpoint. */
async function readClose(symbol: string): Promise<{ close: number; at: number; last: number } | null> {
  const r = await fetch(`${process.env.CLOSES_API_URL ?? ""}/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`, { headers: { "user-agent": "Mozilla/5.0", accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) return null;
  const j = (await r.json()) as { chart?: { result?: { meta: { regularMarketPrice: number; regularMarketTime: number }; timestamp: number[]; indicators: { quote: { close: (number | null)[] }[] } }[] } };
  const res = j.chart?.result?.[0];
  if (!res) return null;
  const closes = res.indicators.quote[0]?.close ?? [];
  let i = closes.length - 1;
  while (i >= 0 && closes[i] == null) i--;
  if (i < 0) return null;
  return { close: closes[i]!, at: res.timestamp[i]!, last: res.meta.regularMarketPrice };
}

function refresh() {
  // a web process never scans: it takes what the worker last wrote (lib/role)
  if (follows()) {
    const s = followSnap<Snap>("gap");
    if (s) state.snap = s;
    return Promise.resolve();
  }
  if (state.running) return state.running;
  const client = getClient(process.env.RPC_URL);
  const stocks = stockCandidates(TOKENS);
  if (!client || !stocks) {
    state.err = !client ? "Chain reads are paused. Try again later." : "The index is not available yet.";
    return Promise.resolve();
  }
  const t0 = Date.now();
  let step = "eth";
  // a refresh that hangs on one read must not hold the table forever (2 Dec 2026: 202 for two hours on live)
  const cap = new Promise<never>((_, no) => setTimeout(() => no(new Error(`gap refresh over 15 min at ${step}`)), 900_000).unref?.());
  state.running = Promise.race([cap, (async () => {
    const usd = await readEthUsd(client).catch(() => 0);
    step = "code";
    // only tokens that run the issuer's code: a lookalike copies the name, never the code
    const issued = (
      await Promise.all(
        stocks.map(async (s) => {
          const code = await client.getCode({ address: s.address as `0x${string}` }).catch(() => undefined);
          return code && code !== "0x" && ISSUERS[keccak256(code as `0x${string}`)] ? s : null;
        }),
      )
    ).filter((s): s is NonNullable<typeof s> => !!s);
    // past weekends, rebuilt once per symbol in the background (never blocks this refresh)
    void rebuildPast(client, issued.map((s) => ({ address: s.address, symbol: s.symbol, decimals: s.decimals ?? null })));
    step = "multipliers";
    const mults = new Map<string, number>();
    for (let i = 0; i < issued.length; i += 8) {
      const got = await Promise.all(issued.slice(i, i + 8).map(async (s) => [s.address.toLowerCase(), await multOf(client, s.address)] as const));
      for (const [a, m] of got) mults.set(a, m);
    }
    const rows: GapRow[] = [];
    step = `prices (${issued.length})`;
    for (let i = 0; i < issued.length; i += 4) {
      const got = await Promise.all(
        issued.slice(i, i + 4).map(async (s) => {
          const [mid, ref] = await Promise.all([readMid(client, s.address as `0x${string}`, usd).catch(() => null), lastClose(s.symbol).catch(() => null)]);
          let price = mid?.price ?? null;
          let pool: "v2" | "v4" = "v2";
          let liquidity: number | null = mid?.liquidity ?? null;
          let deep: boolean | null = liquidity !== null ? liquidity >= 1000 : null;
          let base = mid?.base ?? "USDG";
          if (!mid) {
            // no V2 pair: sell a hundredth of a token to USDG through every route (v4 included); tiny, so the price is near mid
            const amt = 10n ** BigInt(Math.max(0, (s.decimals ?? 18) - 2));
            const q = await quote(client, s.address as `0x${string}`, RH.USDG as `0x${string}`, amt, { v4PoolsBetween }).catch(() => null);
            const best = q && q.best !== null && q.best >= 0 ? q.routes[q.best] : null;
            if (!best?.ok || best.amountOut === null) return null;
            price = Number(best.amountOut) / 1e6 / 0.01;
            pool = "v4";
            liquidity = null;
            base = "USDG";
            // depth: sell $1,000 worth through the same routes; a pool that keeps 97% of it carries a trade
            if (price > 0) {
              const big = BigInt(Math.floor((1000 / price) * 1e6)) * 10n ** BigInt(Math.max(0, (s.decimals ?? 18) - 6));
              const qb = await quote(client, s.address as `0x${string}`, RH.USDG as `0x${string}`, big, { v4PoolsBetween }).catch(() => null);
              const bb = qb && qb.best !== null && qb.best >= 0 ? qb.routes[qb.best] : null;
              deep = bb?.ok && bb.amountOut !== null ? Number(bb.amountOut) / 1e6 >= 970 : false;
            }
          }
          if (price === null) return null;
          const mult = mults.get(s.address.toLowerCase()) ?? 1;
          const share = price / mult;
          return { token: s.address, symbol: s.symbol, name: s.name, chain: share, perToken: price, mult, liquidity, deep, pool, base, close: ref?.close ?? null, closeAt: ref?.at ?? null, last: ref?.last ?? null, gap: ref ? share / ref.close - 1 : null };
        }),
      );
      for (const r of got) if (r) rows.push(r);
    }
    rows.sort((a, b) => (b.liquidity ?? -1) - (a.liquidity ?? -1));
    state.snap = { at: Date.now(), rows, source: "public chart data (delayed)", ms: Date.now() - t0 };
    keepSnap("gap", state.snap);
    console.log(`[api/gap] ${rows.length} rows in ${Date.now() - t0} ms`);
    step = "history";
    try {
      // only pools that can carry a trade: a thin pool's price is a signal, not a gap (the same rule as the desk)
      recordWeekend(Date.now(), rows.filter((r) => r.deep === true));
      await settleWeekends();
    } catch (e) {
      console.error("[api/gap] history", redact(e));
    }
    state.err = null;
  })()])
    .catch((e) => {
      console.error("[api/gap]", redact(e));
      state.err = "The chain did not answer. Try again in a minute.";
    })
    .finally(() => {
      state.running = null;
    });
  return state.running;
}

async function handle() {
  if (!state.timer) {
    state.timer = setInterval(() => void refresh(), TTL);
    state.timer.unref?.();
  }
  const fresh = state.snap && Date.now() - state.snap.at < TTL;
  if (!fresh) {
    const p = refresh();
    if (!state.snap) await Promise.race([p, new Promise((r) => setTimeout(r, 20_000))]);
  }
  if (state.snap) return Response.json({ ...state.snap, stale: !fresh });
  if (state.err) return Response.json({ error: state.err }, { status: 503 });
  return Response.json({ warming: true }, { status: 202 });
}

export async function GET(req: Request) {
  if ((await import("@/lib/net")).netOf(req) === "elysium") return Response.json({ chain: "elysium", rows: [] });
  const g = await guardWait(req, "stocks");
  if ("blocked" in g) return g.blocked;
  try {
    if (new URL(req.url).searchParams.get("history") === "1") return Response.json(gapHistory(), { headers: { "cache-control": "public, max-age=300" } });
    return await handle();
  } finally {
    g.release();
  }
}
