/**
 * Concentrated (v3) liquidity positions on Robinhood Chain. A v3 position is an NFT of the position manager (the
 * contract every Mint in the listed v3 pools came from, checked 3 Dec 2026); a wallet's positions are the NFTs it
 * holds. Each position's range and liquidity come from the manager, the pool's price and active liquidity from the
 * pool, the amounts in it from the standard range math. Dollar prices come from the pool itself: its two balances and
 * its dollar depth on Earn fix both token prices, so no outside price is needed. Read-only, nothing signed.
 */
import { parseAbi, type PublicClient } from "viem";

const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3" as const;
// the node is shared: an address is read for its newest positions only, pools are remembered
const MAX = 12;
const poolOf = new Map<string, string>();
const poolState = new Map<string, { at: number; p: Promise<unknown> }>();

const NPM_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function tokenOfOwnerByIndex(address, uint256) view returns (uint256)",
  "function factory() view returns (address)",
  "function positions(uint256) view returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128)",
]);
const FACTORY = parseAbi(["function getPool(address, address, uint24) view returns (address)"]);
const POOL = parseAbi([
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"]);

export type LpRow = { token: string; symbol: string; base: string; pair: string; kind?: string; liquidity: number; fees: number; hours: number; apr: number | null };
export type V3Pos = { token: string; symbol: string; base: string; pair: string; kind: "v3"; id: string; share: number; value: number; feesDay: number; apr: number | null; inRange: boolean };

let factory: `0x${string}` | null = null;
const dec = new Map<string, number>();

async function decimals(c: PublicClient, t: `0x${string}`) {
  const k = t.toLowerCase();
  if (!dec.has(k)) dec.set(k, Number(await c.readContract({ address: t, abi: ERC20, functionName: "decimals" })));
  return dec.get(k)!;
}

/** The address's v3 positions in the pools listed on Earn, with liquidity in them. */
export async function v3Positions(c: PublicClient, owner: `0x${string}`, rows: LpRow[]): Promise<V3Pos[] & { more?: number }> {
  const listed = new Map(rows.filter((r) => r.kind === "v3").map((r) => [r.pair.toLowerCase(), r]));
  if (!listed.size) return [];
  const n = Number(await c.readContract({ address: NPM, abi: NPM_ABI, functionName: "balanceOf", args: [owner] }));
  if (!n) return [];
  factory ??= (await c.readContract({ address: NPM, abi: NPM_ABI, functionName: "factory" })) as `0x${string}`;
  const ids = await Promise.all(Array.from({ length: Math.min(n, MAX) }, (_, i) => c.readContract({ address: NPM, abi: NPM_ABI, functionName: "tokenOfOwnerByIndex", args: [owner, BigInt(n - 1 - i)] })));
  const out: V3Pos[] = [];
  const pools = new Map<string, Promise<{ sp: number; tick: number; L: number; p0: number; p1: number } | null>>();
  await Promise.all(
    ids.map(async (id) => {
      const q = await c.readContract({ address: NPM, abi: NPM_ABI, functionName: "positions", args: [id] });
      const [, , t0, t1, fee, tl, tu, liq] = q;
      if (liq === 0n) return;
      const pk = `${t0}-${t1}-${fee}`.toLowerCase();
      if (!poolOf.has(pk)) poolOf.set(pk, ((await c.readContract({ address: factory!, abi: FACTORY, functionName: "getPool", args: [t0, t1, fee] })) as string).toLowerCase());
      const pool = poolOf.get(pk)!;
      const r = listed.get(pool);
      if (!r) return;
      const keep = poolState.get(pool);
      if (!pools.has(pool) && keep && Date.now() - keep.at < 60_000) pools.set(pool, keep.p as never);
      if (!pools.has(pool)) {
        pools.set(
          pool,
          (async () => {
            const [s0, L, d0, d1, b0, b1] = await Promise.all([
              c.readContract({ address: pool as `0x${string}`, abi: POOL, functionName: "slot0" }),
              c.readContract({ address: pool as `0x${string}`, abi: POOL, functionName: "liquidity" }),
              decimals(c, t0),
              decimals(c, t1),
              c.readContract({ address: t0, abi: ERC20, functionName: "balanceOf", args: [pool as `0x${string}`] }),
              c.readContract({ address: t1, abi: ERC20, functionName: "balanceOf", args: [pool as `0x${string}`] }),
            ]);
            const sp = Number(s0[0]) / 2 ** 96;
            const px = sp * sp * 10 ** (d0 - d1); // token1 per token0, whole units
            const h0 = Number(b0) / 10 ** d0, h1 = Number(b1) / 10 ** d1;
            const denom = h0 * px + h1;
            if (!(denom > 0) || !(r.liquidity > 0)) return null;
            const p1 = r.liquidity / denom; // dollars per whole token1
            return { sp, tick: Number(s0[1]), L: Number(L), p0: px * p1, p1, d0, d1 } as never;
          })(),
        );
        poolState.set(pool, { at: Date.now(), p: pools.get(pool)! });
        if (poolState.size > 200) poolState.delete(poolState.keys().next().value!);
      }
      const P = (await pools.get(pool)) as { sp: number; tick: number; L: number; p0: number; p1: number; d0: number; d1: number } | null;
      if (!P) return;
      const L = Number(liq);
      const sa = Math.sqrt(1.0001 ** tl), sb = Math.sqrt(1.0001 ** tu), s = P.sp;
      let a0 = 0, a1 = 0;
      if (s <= sa) a0 = (L * (sb - sa)) / (sa * sb);
      else if (s >= sb) a1 = L * (sb - sa);
      else {
        a0 = (L * (sb - s)) / (s * sb);
        a1 = L * (s - sa);
      }
      const value = (a0 / 10 ** P.d0) * P.p0 + (a1 / 10 ** P.d1) * P.p1;
      const inRange = P.tick >= tl && P.tick < tu;
      const share = inRange && P.L > 0 ? L / P.L : 0;
      out.push({ token: r.token, symbol: r.symbol, base: r.base, pair: r.pair, kind: "v3", id: id.toString(), share, value, feesDay: share * r.fees * (24 / Math.max(1, r.hours)), apr: r.apr, inRange });
    }),
  );
  return Object.assign(out, { more: Math.max(0, n - MAX) });
}
