/**
 * Earn · thirty days of every listed pool, day by day. A V2 pair from its own Swap and Sync events: base volume, swaps,
 * and the reserves at the day's last Sync. A v4 pool from the pool manager's Swap events for its id: base volume, the
 * fees each swap actually paid (the pool's own fee, dynamic or not), and the virtual reserves of the liquidity in range
 * after the day's last swap. Backfilled once in the background, then topped up to the head on every refresh. On disk.
 */
import type { PublicClient } from "viem";
import { RH, asBackground } from "@corbel/data/chain";
import { store } from "./store";

const SWAP = "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822";
const SYNC = "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1";
/** Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee) */
const V4_SWAP = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
/** V3: Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick) */
const V3_SWAP = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const WINDOW = 100_000n;
const DAYS = 30;

export type PoolKey = { pair: string; baseIs0: boolean; baseDec: number; tokenDec: number; v4?: boolean; v3?: boolean; feePips?: number };
/** fee: what the day's swaps paid in fees, in base units (v4 only; a V2 pair always charges 0.3%) */
export type Day = { day: number; vol: number; swaps: number; rb: number; rt: number; fee: number | null };

const db = () =>
  store(
    // v2: the first record used a fixed 4 blocks a second; the chain runs near 9.5, so days were misplaced
    "earnhist3",
    `CREATE TABLE IF NOT EXISTS days (pair TEXT NOT NULL, day INTEGER NOT NULL, vol REAL NOT NULL DEFAULT 0, swaps INTEGER NOT NULL DEFAULT 0, rb REAL, rt REAL, last INTEGER, PRIMARY KEY (pair, day));
     CREATE TABLE IF NOT EXISTS prog (pair TEXT PRIMARY KEY, low INTEGER NOT NULL, high INTEGER NOT NULL);`,
    (d) => {
      // v4 pools pay their own fee: kept per day (older files have no column yet)
      const cols = d.prepare("PRAGMA table_info(days)").all() as { name: string }[];
      if (!cols.some((c) => c.name === "fee")) d.exec("ALTER TABLE days ADD COLUMN fee REAL");
    },
  );

const G = globalThis as unknown as { __corbelEarnHist?: { busy: boolean } };
const G2 = G as unknown as { __corbelEarnHist: { busy: boolean; bps?: number; head?: number; headTs?: number } };
const hs = (G2.__corbelEarnHist ??= { busy: false });
/** Blocks a second, measured over the last million blocks on every sync (the chain's rate has changed before). */
const bps = () => hs.bps ?? 9.5;

const word = (data: string, i: number) => BigInt(`0x${data.slice(2 + i * 64, 2 + (i + 1) * 64)}`);
/** a signed 32-byte word (int128 amounts come sign-extended) */
const sword = (data: string, i: number) => BigInt.asIntN(256, word(data, i));

type Log = { topics: string[]; data: string; blockNumber: string; logIndex: string };
const TOO_BIG = /spans|range|exceeds limit|too many (results|logs)|limit exceeded|response size|query returned more|took too long|timed? ?out/i;
/** One window of a pair's events; a busy pool returns more logs than a node gives at once, so the window is halved. */
async function fetchLogs(client: PublicClient, k: PoolKey, from: bigint, to: bigint, depth = 0): Promise<Log[]> {
  try {
    return (await client.request({
      method: "eth_getLogs",
      params: [
        k.v4
          ? { address: RH.V4_POOL_MANAGER, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [V4_SWAP, k.pair] }
          : k.v3
            ? { address: k.pair, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [V3_SWAP] }
            : { address: k.pair, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [[SWAP, SYNC]] },
      ],
    } as never)) as Log[];
  } catch (e) {
    const msg = e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : String(e);
    if (!TOO_BIG.test(msg) || to - from < 200n || depth > 12) throw e;
    const mid = from + (to - from) / 2n;
    const left = await fetchLogs(client, k, from, mid, depth + 1);
    return [...left, ...(await fetchLogs(client, k, mid + 1n, to, depth + 1))];
  }
}

/** Reads one window of a pair's events and adds them to the day buckets. */
async function readWindow(client: PublicClient, k: PoolKey, from: bigint, to: bigint, headBlock: bigint, headTs: number) {
  const logs = await fetchLogs(client, k, from, to);
  const d = db();
  if (!d) return;
  const bucket = new Map<number, { vol: number; swaps: number; fee?: number; rb?: number; rt?: number; last?: number }>();
  const rate = bps();
  const dayOf = (b: number) => Math.floor((headTs - (Number(headBlock) - b) / rate) / 86_400);
  for (const l of logs) {
    const b = Number(l.blockNumber);
    const day = dayOf(b);
    const x = bucket.get(day) ?? { vol: 0, swaps: 0 };
    if (l.topics[0] === V4_SWAP || l.topics[0] === V3_SWAP) {
      // amount0, amount1, sqrtPriceX96, liquidity in range, tick, then (v4 only) the fee in pips; a V3 pool's fee is fixed
      const a0 = sword(l.data, 0), a1 = sword(l.data, 1);
      const base = Number(k.baseIs0 ? (a0 < 0n ? -a0 : a0) : a1 < 0n ? -a1 : a1) / 10 ** k.baseDec;
      const pips = l.topics[0] === V4_SWAP ? Number(word(l.data, 5)) : (k.feePips ?? 0);
      x.vol += base;
      x.fee = (x.fee ?? 0) + (base * pips) / 1e6;
      x.swaps++;
      const pos = b * 100_000 + Number(l.logIndex);
      if (x.last === undefined || pos > x.last) {
        const sq = Number(word(l.data, 2)) / 2 ** 96, L = Number(word(l.data, 3));
        // virtual reserves of the liquidity in range: currency0 = L / sqrtP, currency1 = L * sqrtP (raw units)
        const v0 = sq > 0 ? L / sq : 0, v1 = L * sq;
        x.rb = (k.baseIs0 ? v0 : v1) / 10 ** k.baseDec;
        x.rt = (k.baseIs0 ? v1 : v0) / 10 ** k.tokenDec;
        x.last = pos;
      }
    } else if (l.topics[0] === SWAP) {
      // amount0In, amount1In, amount0Out, amount1Out: the base side's in plus out is the trade's size in base
      const base = k.baseIs0 ? word(l.data, 0) + word(l.data, 2) : word(l.data, 1) + word(l.data, 3);
      x.vol += Number(base) / 10 ** k.baseDec;
      x.swaps++;
    } else {
      const pos = b * 100_000 + Number(l.logIndex);
      if (x.last === undefined || pos > x.last) {
        const r0 = word(l.data, 0), r1 = word(l.data, 1);
        x.rb = Number(k.baseIs0 ? r0 : r1) / 10 ** k.baseDec;
        x.rt = Number(k.baseIs0 ? r1 : r0) / 10 ** k.tokenDec;
        x.last = pos;
      }
    }
    bucket.set(day, x);
  }
  const up = d.prepare(
    `INSERT INTO days (pair, day, vol, swaps, rb, rt, last, fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(pair, day) DO UPDATE SET vol = vol + excluded.vol, swaps = swaps + excluded.swaps,
       fee = CASE WHEN excluded.fee IS NULL THEN fee ELSE COALESCE(fee, 0) + excluded.fee END,
       rb = CASE WHEN excluded.last IS NOT NULL AND (last IS NULL OR excluded.last > last) THEN excluded.rb ELSE rb END,
       rt = CASE WHEN excluded.last IS NOT NULL AND (last IS NULL OR excluded.last > last) THEN excluded.rt ELSE rt END,
       last = CASE WHEN excluded.last IS NOT NULL AND (last IS NULL OR excluded.last > last) THEN excluded.last ELSE last END`,
  );
  d.exec("BEGIN");
  for (const [day, x] of bucket) up.run(k.pair, day, x.vol, x.swaps, x.rb ?? null, x.rt ?? null, x.last ?? null, x.fee ?? null);
  d.exec("COMMIT");
}

/** Brings every pool up to the head and backfills toward thirty days, in the background. Never runs twice at once. */
export function syncHistory(client: PublicClient, pools: PoolKey[]) {
  if (hs.busy || !pools.length) return;
  const d = db();
  if (!d) return;
  hs.busy = true;
  void asBackground(async () => {
    const head = await client.getBlockNumber();
    // a slow node must not stop the whole record: the clock stands in for the head block's time
    const headTs = Number((await client.getBlock({ blockNumber: head }).catch(() => null))?.timestamp ?? Math.floor(Date.now() / 1000));
    const back = 1_000_000n;
    const then = await client.getBlock({ blockNumber: head - back }).catch(() => null);
    const dt = then ? headTs - Number(then.timestamp) : 0;
    if (dt > 0) hs.bps = Number(back) / dt;
    hs.head = Number(head);
    hs.headTs = headTs;
    const floor = head - BigInt(Math.round(DAYS * 86_400 * bps()));
    const getP = d.prepare(`SELECT low, high FROM prog WHERE pair = ?`);
    const setP = d.prepare(`INSERT INTO prog (pair, low, high) VALUES (?, ?, ?) ON CONFLICT(pair) DO UPDATE SET low = excluded.low, high = excluded.high`);
    // least covered first: a pool with no record gets its first days before a busy pool gets more
    const span = (k: PoolKey) => {
      const p = getP.get(k.pair) as { low: number; high: number } | undefined;
      return p ? p.high - p.low : -1;
    };
    for (const k of [...pools].sort((a, b) => span(a) - span(b))) {
      try {
      const p = getP.get(k.pair) as { low: number; high: number } | undefined;
      let low = BigInt(p?.low ?? Number(head)), high = BigInt(p?.high ?? Number(head));
      // forward to the head first (cheap: minutes of blocks), then backward toward the floor
      while (high < head) {
        const to = high + WINDOW > head ? head : high + WINDOW;
        await readWindow(client, k, high + 1n, to, head, headTs);
        high = to;
        setP.run(k.pair, Number(low), Number(high));
      }
      let windows = 0;
      // a slice per pass (about a day of blocks): the next pass, two minutes on, carries every pool further back
      while (low > floor && windows < 9) {
        const from = low - WINDOW < floor ? floor : low - WINDOW;
        await readWindow(client, k, from, low - 1n, head, headTs);
        low = from;
        windows++;
        setP.run(k.pair, Number(low), Number(high));
      }
      } catch (e) {
        console.error("[earn history]", k.pair, (e as Error).message);
      }
    }
  })
    .catch((e) => console.error("[earn history]", (e as Error).message))
    .finally(() => (hs.busy = false));
}

/** The pool's days, oldest first, the last thirty. */
export function history(pair: string): Day[] {
  const d = db();
  if (!d) return [];
  const today = Math.floor(Date.now() / 86_400_000);
  return d.prepare(`SELECT day, vol, swaps, rb, rt, fee FROM days WHERE pair = ? AND day > ? ORDER BY day ASC`).all(pair.toLowerCase(), today - DAYS) as Day[];
}

/** The last UTC day the record has fully read for a pool (null when not known in this process). */
export function readUntilDay(pair: string): number | null {
  const d = db();
  const p = d?.prepare(`SELECT high FROM prog WHERE pair = ?`).get(pair.toLowerCase()) as { high: number } | undefined;
  if (!p || hs.head === undefined || hs.headTs === undefined) return null;
  const ts = hs.headTs - (hs.head - p.high) / bps();
  // the day that block falls in is only partly read: the last full day is the one before it
  return Math.floor(ts / 86_400) - 1;
}

/** How far back the record goes for a pool, in days. */
export function covered(pair: string) {
  const d = db();
  const p = d?.prepare(`SELECT low, high FROM prog WHERE pair = ?`).get(pair.toLowerCase()) as { low: number; high: number } | undefined;
  return p ? Math.min(DAYS, Math.floor((p.high - p.low) / bps() / 86_400)) : 0;
}
