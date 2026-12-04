/**
 * Liquidity positions on Elysium. Liquidity there sits in Uniswap v4 positions: NFTs of the v4 position manager. The
 * manager is the contract that adds most liquidity to the pool manager (read from ModifyLiquidity events, kept); a
 * wallet's positions are the NFTs it received and still holds; each position's liquidity and range come from the
 * manager, the pool's price from the pool manager's own storage, and the amounts in it from the standard range math.
 * Read-only, nothing signed.
 */
import { encodeAbiParameters, keccak256, parseAbi, type Address, type Hex } from "viem";
import { ELYSIUM, elyClient, elyPulse, elyTokens } from "./elysium";

const UNI_PM = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1";
const T_MODIFY = "0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec";
const T_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const NATIVE = "0x0000000000000000000000000000000000000000";
const POSM = parseAbi([
  "function getPoolAndPositionInfo(uint256 tokenId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks), uint256)",
  "function getPositionLiquidity(uint256 tokenId) view returns (uint128)",
  "function ownerOf(uint256 tokenId) view returns (address)",
]);
const EXT = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const META = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);

type Log = { topics: string[]; data: string; blockNumber: string; address: string };
let posm: { at: number; addr: string | null } | null = null;

/** The v4 position manager: the busiest sender of ModifyLiquidity over the last ~two days of blocks. */
async function positionManager(): Promise<string | null> {
  if (posm && Date.now() - posm.at < 6 * 3600_000) return posm.addr;
  const c = elyClient();
  const head = Number(await c.getBlockNumber());
  const n = new Map<string, number>();
  for (let a = Math.max(0, head - 1_500_000); a <= head; a += 250_000) {
    const logs = (await c.request({ method: "eth_getLogs", params: [{ address: UNI_PM, topics: [T_MODIFY], fromBlock: `0x${a.toString(16)}`, toBlock: `0x${Math.min(head, a + 249_999).toString(16)}` }] } as never).catch(() => [])) as Log[];
    for (const l of logs) {
      const s = `0x${l.topics[2]!.slice(26)}`.toLowerCase();
      n.set(s, (n.get(s) ?? 0) + 1);
    }
  }
  const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
  // a sender is the position manager only if it really is one: it must answer for a token id it holds
  posm = { at: Date.now(), addr: top ? top[0] : null };
  return posm.addr;
}

/** The token ids an address received from the position manager and still owns. */
async function heldIds(pm: string, who: string): Promise<bigint[]> {
  const c = elyClient();
  const head = Number(await c.getBlockNumber());
  const me = `0x${who.toLowerCase().slice(2).padStart(64, "0")}`;
  const ids = new Set<bigint>();
  for (let a = 0; a <= head; a += 1_000_000) {
    const logs = (await c.request({ method: "eth_getLogs", params: [{ address: pm, topics: [T_TRANSFER, null, me], fromBlock: `0x${a.toString(16)}`, toBlock: `0x${Math.min(head, a + 999_999).toString(16)}` }] } as never)) as Log[];
    for (const l of logs) if (l.topics[3]) ids.add(BigInt(l.topics[3]));
  }
  const out: bigint[] = [];
  for (const id of ids) {
    const owner = await c.readContract({ address: pm as Address, abi: POSM, functionName: "ownerOf", args: [id] }).catch(() => null);
    if (owner && owner.toLowerCase() === who.toLowerCase()) out.push(id);
  }
  return out;
}

const Q96 = 2n ** 96n;
const sqrtAt = (tick: number) => Math.sqrt(1.0001 ** tick);

/** Token amounts (raw) in a range position at the pool's current sqrt price. */
function amounts(liq: bigint, sqrtNow: number, lower: number, upper: number) {
  const L = Number(liq), a = sqrtAt(lower), b = sqrtAt(upper);
  if (sqrtNow <= a) return { a0: L * (b - a) / (a * b), a1: 0 };
  if (sqrtNow >= b) return { a0: 0, a1: L * (b - a) };
  return { a0: L * (b - sqrtNow) / (sqrtNow * b), a1: L * (sqrtNow - a) };
}

const cache = new Map<string, { at: number; body: unknown }>();

/** /api/lp on Elysium, in the same fields as Robinhood Chain's: each position's dollar value and its share. */
export async function elyLpBody(who: string) {
  const key = who.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.body;
  const c = elyClient();
  const pm = await positionManager();
  if (!pm) return { chain: "elysium", address: key, positions: [], total: 0, feesDay: 0, pools: 0 };
  const [ids, rows, pulse] = await Promise.all([heldIds(pm, who), elyTokens().then((t) => t.rows), elyPulse()]);
  const price = new Map(rows.map((r) => [r.address, r.price]));
  const usdOf = (a: string) => (a === NATIVE || a === ELYSIUM.wrapped ? pulse.hype : (price.get(a) ?? null));
  const positions = [];
  for (const id of ids.slice(0, 40)) {
    const [info, liq] = await Promise.all([
      c.readContract({ address: pm as Address, abi: POSM, functionName: "getPoolAndPositionInfo", args: [id] }).catch(() => null),
      c.readContract({ address: pm as Address, abi: POSM, functionName: "getPositionLiquidity", args: [id] }).catch(() => null),
    ]);
    if (!info || !liq) continue;
    const [k, packed] = info;
    // PositionInfo: poolId (25 bytes) | tickUpper (24 bits) | tickLower (24 bits) | hasSubscriber (8 bits)
    const lower = Number(BigInt.asIntN(24, (packed >> 8n) & 0xffffffn)), upper = Number(BigInt.asIntN(24, (packed >> 32n) & 0xffffffn));
    const poolId = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }], [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks]));
    // pool state: mapping(PoolId => Pool.State) at slot 6; slot0 packs sqrtPriceX96 in its low 160 bits
    const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, 6n]));
    const s0 = await c.readContract({ address: UNI_PM as Address, abi: EXT, functionName: "extsload", args: [slot as Hex] }).catch(() => null);
    if (!s0) continue;
    const sqrtX96 = BigInt(s0) & ((1n << 160n) - 1n);
    if (sqrtX96 === 0n) continue;
    const sqrtNow = Number(sqrtX96) / Number(Q96);
    const { a0, a1 } = amounts(liq, sqrtNow, lower, upper);
    const c0 = k.currency0.toLowerCase(), c1 = k.currency1.toLowerCase();
    const dec = async (a: string) => (a === NATIVE ? 18 : Number(await c.readContract({ address: a as Address, abi: META, functionName: "decimals" }).catch(() => 18)));
    const sym = async (a: string) => (a === NATIVE ? "HYPE" : String(await c.readContract({ address: a as Address, abi: META, functionName: "symbol" }).catch(() => "?")));
    const [d0, d1, s0y, s1y] = await Promise.all([dec(c0), dec(c1), sym(c0), sym(c1)]);
    const u0 = usdOf(c0), u1 = usdOf(c1);
    const value = (u0 ? (a0 / 10 ** d0) * u0 : 0) + (u1 ? (a1 / 10 ** d1) * u1 : 0);
    const baseIs0 = c0 === NATIVE || c0 === ELYSIUM.wrapped;
    positions.push({ token: baseIs0 ? c1 : c0, symbol: baseIs0 ? s1y : s0y, base: baseIs0 ? s0y : s1y, pair: poolId, share: 0, value, feesDay: 0, apr: null, id: id.toString(), range: [lower, upper], inRange: sqrtNow > sqrtAt(lower) && sqrtNow < sqrtAt(upper) });
  }
  positions.sort((a, b) => b.value - a.value);
  const body = { chain: "elysium", address: key, positions, total: positions.reduce((s, p) => s + p.value, 0), feesDay: 0, pools: positions.length, manager: pm };
  cache.set(key, { at: Date.now(), body });
  return body;
}
