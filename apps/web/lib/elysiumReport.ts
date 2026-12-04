/**
 * The wallet report on Elysium. Same reading as on Robinhood Chain (packages/data walletReport), with Elysium's coins:
 * WHYPE for WETH, USDC for USDG, HYPE as the native coin, the three v4 pool managers. HYPE turns into dollars at a block
 * by the last swap before it in the deepest USDC/WHYPE V3 pool (its sqrt price), never by a guess: a block with no swap
 * in the twelve hours before it is left without a price.
 */
import { parseAbi, type Address, type PublicClient } from "viem";
import type { ReportChain } from "@corbel/data/chain";
import { ELYSIUM, elyClient, elyPairs } from "./elysium";
import { ELY_MANAGERS } from "./elysiumDeep";

const USDC = "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65";
const V3_SWAP = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const T0 = parseAbi(["function token0() view returns (address)"]);

let pool: { at: number; addr: string; usdcIs0: boolean } | null = null;

/** The deepest USDC/WHYPE pool that is a V3 pool (has slot0) and its token order. */
async function hypePool(c: PublicClient) {
  if (pool && Date.now() - pool.at < 6 * 3600_000) return pool;
  const pairs = (await elyPairs())
    .filter((p) => p.pairAddress.length === 42)
    .filter((p) => {
      const s = new Set([p.baseToken.address.toLowerCase(), p.quoteToken.address.toLowerCase()]);
      return s.has(USDC) && s.has(ELYSIUM.wrapped);
    })
    .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  for (const p of pairs) {
    // a V3 pool or a fork of one answers slot0() (forks differ in what follows the sqrt price, so only its length counts)
    const ok = await c.call({ to: p.pairAddress as Address, data: "0x3850c7bd" }).then((r) => !!r.data && r.data.length >= 130).catch(() => false);
    if (!ok) continue;
    const t0 = String(await c.readContract({ address: p.pairAddress as Address, abi: T0, functionName: "token0" })).toLowerCase();
    pool = { at: Date.now(), addr: p.pairAddress.toLowerCase(), usdcIs0: t0 === USDC };
    return pool;
  }
  return null;
}

/** Dollars per HYPE at a block: the pool's sqrt price after its last swap at or before it, twelve hours back at most. */
function priceAt(c: PublicClient) {
  const cache = new Map<string, Promise<number | null>>();
  const STEP = 30_000n; // about an hour of Elysium blocks
  return (block: bigint): Promise<number | null> => {
    const slot = block / STEP;
    const key = slot.toString();
    let p = cache.get(key);
    if (!p) {
      p = (async () => {
        const hp = await hypePool(c);
        if (!hp) return null;
        for (let back = 0n; back < 12n; back++) {
          const from = (slot - back) * STEP, to = back === 0n ? block : (slot - back + 1n) * STEP - 1n;
          if (to < 0n) break;
          const logs = (await c.request({ method: "eth_getLogs", params: [{ address: hp.addr, topics: [V3_SWAP], fromBlock: `0x${(from < 0n ? 0n : from).toString(16)}`, toBlock: `0x${to.toString(16)}` }] } as never).catch(() => [])) as { data: string }[];
          const last = logs.at(-1);
          if (!last) continue;
          const sqrt = BigInt(`0x${last.data.slice(2 + 2 * 64, 2 + 3 * 64)}`);
          const r = (Number(sqrt) / 2 ** 96) ** 2; // token1 per token0, in raw units
          // USDC has 6 decimals, WHYPE 18
          const v = hp.usdcIs0 ? 1 / (r / 1e12) : r * 1e12;
          if (Number.isFinite(v) && v > 0) return v;
        }
        return null;
      })().catch(() => null);
      cache.set(key, p);
    }
    return p;
  };
}

export function elyReportChain(): ReportChain {
  return { weth: ELYSIUM.wrapped, usd: USDC, usdSymbol: "USDC", wethSymbol: "WHYPE", native: "HYPE", v4: Object.keys(ELY_MANAGERS), priceAt: priceAt(elyClient()) };
}
