/**
 * Earn · what a pool actually paid its providers, measured from the pool's own state rather than from volume times
 * the fee. Once an hour each listed pool gets a mark:
 *  - V2 pair: the square root of its reserves' product over the LP token supply. Only fees grow it (a deposit or
 *    withdrawal moves both sides and the supply together; a swap without a fee keeps the product), so its growth
 *    between two marks is exactly the fee yield one LP token earned.
 *  - V3 pool and v4 pool: the pool's fee growth per unit of liquidity in each coin (feeGrowthGlobal0/1), with the price.
 *    Turned into the yield of a full-range position: fees per unit of liquidity over its value at the price now. A
 *    narrower range in range earns more; one out of range earns nothing.
 * Marks are kept 35 days on disk; the received rate needs two marks at least six hours apart, so it starts filling
 * the day this runs and reaches a full week a week later.
 */
import type { PublicClient } from "viem";
import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { RH, asBackground } from "@corbel/data/chain";
import { store } from "./store";
import { runsJobs } from "./role";

const HOUR = 3_600_000;
const KEEP = 35 * 86_400_000;
const MIN_SPAN = 6 * HOUR;
const Q128 = 2n ** 128n;
const M256 = 2n ** 256n;

export type MarkPool = { pair: string; kind: "v2" | "v3" | "v4" };
type Mark = { at: number; g: number | null; f0: string | null; f1: string | null; sp: number | null };

const db = () =>
  store(
    "feemarks",
    `CREATE TABLE IF NOT EXISTS marks (pair TEXT NOT NULL, at INTEGER NOT NULL, g REAL, f0 TEXT, f1 TEXT, sp REAL, PRIMARY KEY (pair, at));
     CREATE INDEX IF NOT EXISTS marks_p ON marks (pair, at);`,
  );

const V2_ABI = [
  { type: "function", name: "getReserves", stateMutability: "view", inputs: [], outputs: [{ type: "uint112" }, { type: "uint112" }, { type: "uint32" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
] as const;
const V3_ABI = [
  { type: "function", name: "feeGrowthGlobal0X128", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "feeGrowthGlobal1X128", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "slot0", stateMutability: "view", inputs: [], outputs: [{ type: "uint160" }, { type: "int24" }, { type: "uint16" }, { type: "uint16" }, { type: "uint16" }, { type: "uint8" }, { type: "bool" }] },
] as const;
const EXTSLOAD = [{ type: "function", name: "extsload", stateMutability: "view", inputs: [{ type: "bytes32" }, { type: "uint256" }], outputs: [{ type: "bytes32[]" }] }] as const;

async function readMark(client: PublicClient, p: MarkPool): Promise<Omit<Mark, "at"> | null> {
  if (p.kind === "v2") {
    const a = p.pair as Address;
    const [[r0, r1], s] = await Promise.all([client.readContract({ address: a, abi: V2_ABI, functionName: "getReserves" }), client.readContract({ address: a, abi: V2_ABI, functionName: "totalSupply" })]);
    if (!(s > 0n) || !(r0 > 0n) || !(r1 > 0n)) return null;
    return { g: Math.sqrt(Number(r0) * Number(r1)) / Number(s), f0: null, f1: null, sp: null };
  }
  if (p.kind === "v3") {
    const a = p.pair as Address;
    const [f0, f1, s0] = await Promise.all([
      client.readContract({ address: a, abi: V3_ABI, functionName: "feeGrowthGlobal0X128" }),
      client.readContract({ address: a, abi: V3_ABI, functionName: "feeGrowthGlobal1X128" }),
      client.readContract({ address: a, abi: V3_ABI, functionName: "slot0" }),
    ]);
    return { g: null, f0: f0.toString(), f1: f1.toString(), sp: Number(s0[0]) / 2 ** 96 };
  }
  // v4: pools[id] in the pool manager; slot0 at +0, feeGrowthGlobal0X128 at +1, feeGrowthGlobal1X128 at +2
  const base = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [p.pair as Hex, 6n]));
  const w = await client.readContract({ address: RH.V4_POOL_MANAGER as Address, abi: EXTSLOAD, functionName: "extsload", args: [base, 3n] });
  const [s0, g0, g1] = w;
  if (!s0 || !g0 || !g1) return null;
  const sp = Number(BigInt(s0) & ((1n << 160n) - 1n)) / 2 ** 96;
  if (!(sp > 0)) return null;
  return { g: null, f0: BigInt(g0).toString(), f1: BigInt(g1).toString(), sp };
}

const G = globalThis as unknown as { __corbelFeeMarks?: { busy: boolean; at: number } };
const st = (G.__corbelFeeMarks ??= { busy: false, at: 0 });

/** Takes a mark of every pool at most once an hour (background, never twice at once). */
export function markFees(client: PublicClient, pools: MarkPool[]) {
  const d = db();
  if (!d || !runsJobs() || st.busy || Date.now() - st.at < HOUR) return;
  st.busy = true;
  void asBackground(async () => {
    const put = d.prepare("INSERT OR REPLACE INTO marks (pair, at, g, f0, f1, sp) VALUES (?, ?, ?, ?, ?, ?)");
    for (const p of pools) {
      const m = await readMark(client, p).catch(() => null);
      if (m) put.run(p.pair.toLowerCase(), Date.now(), m.g, m.f0, m.f1, m.sp);
    }
    d.prepare("DELETE FROM marks WHERE at < ?").run(Date.now() - KEEP);
    st.at = Date.now();
  }).finally(() => {
    st.busy = false;
  });
}

/** Fee yield between two marks, as a share of the position's value (full range for V3 and v4). */
function yieldBetween(a: Mark, b: Mark): number | null {
  if (a.g != null && b.g != null) return a.g > 0 ? b.g / a.g - 1 : null;
  if (a.f0 == null || b.f0 == null || a.f1 == null || b.f1 == null || !b.sp) return null;
  // fee growth wraps around 2^256 by design: the difference is taken modulo
  const d0 = Number((((BigInt(b.f0) - BigInt(a.f0)) % M256) + M256) % M256) / Number(Q128);
  const d1 = Number((((BigInt(b.f1) - BigInt(a.f1)) % M256) + M256) % M256) / Number(Q128);
  // per unit of liquidity: fees in coin1 raw = d1 + d0 * P; a full-range unit holds 2 * sqrtP of coin1 raw
  return (d1 + d0 * b.sp * b.sp) / (2 * b.sp);
}

export type Received = { pair: string; from: number; to: number; days: number; yield: number; apr: number; daily: { at: number; apr: number }[]; fullRange: boolean };

/** What the pool paid over the last `days` (or as much of it as is on record), with a day-by-day rate. */
export function received(pair: string, days = 7): Received | null {
  const d = db();
  if (!d) return null;
  const rows = d.prepare("SELECT at, g, f0, f1, sp FROM marks WHERE pair = ? AND at >= ? ORDER BY at").all(pair.toLowerCase(), Date.now() - days * 86_400_000 - HOUR) as Mark[];
  const first = rows[0], last = rows[rows.length - 1];
  if (!first || !last || rows.length < 2) return null;
  const span = last.at - first.at;
  if (span < MIN_SPAN) return null;
  const y = yieldBetween(first, last);
  if (y == null || !Number.isFinite(y) || y < 0) return null;
  // day by day: the first mark of each day against the first of the next
  const daily: { at: number; apr: number }[] = [];
  let prev = first;
  for (const m of rows) {
    if (m.at - prev.at >= 86_400_000 - HOUR) {
      const dy = yieldBetween(prev, m);
      if (dy != null && dy >= 0) daily.push({ at: m.at, apr: (dy * 365 * 86_400_000) / (m.at - prev.at) });
      prev = m;
    }
  }
  return { pair: pair.toLowerCase(), from: first.at, to: last.at, days: span / 86_400_000, yield: y, apr: (y * 365 * 86_400_000) / span, daily, fullRange: first.g == null };
}
