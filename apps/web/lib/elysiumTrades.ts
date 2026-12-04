/**
 * Elysium trades, swap by swap, for the terminal's chart and tape: every Swap event of a token's deepest pools (V2
 * pairs, V3 pools and their forks, and the three v4 pool managers), priced in dollars through each pool's other side.
 * Block times come from the chain's own rate (measured over the last 100,000 blocks), not one call per block.
 */
import { parseAbi, type Address } from "viem";
import { redact } from "@corbel/data/chain";
import { elyClient, elyPairsOf } from "./elysium";
import { elyPoolKey } from "./elysiumDeep";
import type { DsPair } from "./pairs";

const V2 = "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822";
const V3 = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const V4 = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const NATIVE = "0x0000000000000000000000000000000000000000";
const ABI = parseAbi(["function token0() view returns (address)", "function decimals() view returns (uint8)"]);
const TOO_BIG = /spans|range|exceeds limit|too many (results|logs)|limit exceeded|response size|query returned more/i;

export type ElyTrade = { t: number; price: number; usd: number; amount: number; side: "buy" | "sell"; tx: string; venue: string; pool: string; /** v4: the fee this swap paid, in millionths (a hook may set it per swap) */ fee?: number };
type Log = { data: string; blockNumber: string; transactionHash: string; logIndex: string };

const word = (d: string, i: number) => BigInt(`0x${d.slice(2 + i * 64, 2 + (i + 1) * 64)}`);
const sword = (d: string, i: number) => BigInt.asIntN(256, word(d, i));
const abs = (x: bigint) => (x < 0n ? -x : x);

async function logs(q: Record<string, unknown>, from: number, to: number, depth = 0): Promise<Log[]> {
  try {
    return (await elyClient().request({ method: "eth_getLogs", params: [{ ...q, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }] } as never)) as Log[];
  } catch (e) {
    const m = e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : String(e);
    if (!TOO_BIG.test(m) || to - from < 100 || depth > 12) throw e;
    const mid = Math.floor((from + to) / 2);
    return [...(await logs(q, from, mid, depth + 1)), ...(await logs(q, mid + 1, to, depth + 1))];
  }
}

const decCache = new Map<string, number>();
async function decimalsOf(a: string): Promise<number> {
  const k = a.toLowerCase();
  if (k === NATIVE) return 18;
  if (!decCache.has(k)) decCache.set(k, Number(await elyClient().readContract({ address: k as Address, abi: ABI, functionName: "decimals" }).catch(() => 18)));
  return decCache.get(k)!;
}

let clock: { at: number; head: number; ts: number; bps: number } | null = null;
async function chainClock() {
  if (clock && Date.now() - clock.at < 60_000) return clock;
  const c = elyClient();
  const head = await c.getBlock();
  const back = await c.getBlock({ blockNumber: head.number - 100_000n });
  const bps = 100_000 / Math.max(1, Number(head.timestamp - back.timestamp));
  clock = { at: Date.now(), head: Number(head.number), ts: Number(head.timestamp), bps };
  return clock;
}

/** The trades of one pool over the window, newest last. */
async function poolTrades(p: DsPair, token: string, from: number, to: number, ck: { head: number; ts: number; bps: number }): Promise<ElyTrade[]> {
  const t = token.toLowerCase();
  const other = (p.baseToken.address.toLowerCase() === t ? p.quoteToken : p.baseToken).address.toLowerCase();
  const pu = Number(p.priceUsd ?? 0), pn = Number((p as DsPair & { priceNative?: string }).priceNative ?? 0);
  // the market read prices the pair's BASE token: priceUsd in dollars, priceNative in quote units. Dollars per unit of
  // the other side: priceUsd / priceNative when our token is the base, priceUsd itself when our token is the quote.
  const tokenIsBase = p.baseToken.address.toLowerCase() === t;
  const usdPerOther = tokenIsBase ? (pu > 0 && pn > 0 ? pu / pn : 0) : pu;
  if (!usdPerOther) return [];
  const venue = /^0x[0-9a-f]{40}$/i.test(p.dexId) ? "other DEX" : p.dexId;
  const [dt, dOther] = await Promise.all([decimalsOf(t), decimalsOf(other)]);
  let q: Record<string, unknown>, tokenIs0: boolean, kind: "v2" | "v3" | "v4";
  if (p.pairAddress.length === 66) {
    const pk = await elyPoolKey(p.pairAddress);
    if (!pk) return [];
    q = { address: pk.manager, topics: [V4, p.pairAddress.toLowerCase()] };
    tokenIs0 = pk.key.currency0.toLowerCase() === t;
    kind = "v4";
  } else {
    const t0 = String(await elyClient().readContract({ address: p.pairAddress as Address, abi: ABI, functionName: "token0" }).catch(() => "")).toLowerCase();
    if (!t0) return [];
    tokenIs0 = t0 === t;
    const v3 = await elyClient().call({ to: p.pairAddress as Address, data: "0x3850c7bd" }).then((r) => !!r.data && r.data.length >= 130).catch(() => false);
    kind = v3 ? "v3" : "v2";
    q = { address: p.pairAddress, topics: [v3 ? V3 : V2] };
  }
  const out: ElyTrade[] = [];
  for (const l of await logs(q, from, to)) {
    let tok: bigint, oth: bigint, buy: boolean;
    // v4 Swap: amount0, amount1, sqrtPriceX96, liquidity, tick, fee
    const fee = kind === "v4" ? Number(word(l.data, 5)) : undefined;
    if (kind === "v2") {
      // amount0In, amount1In, amount0Out, amount1Out
      const [a0i, a1i, a0o, a1o] = [word(l.data, 0), word(l.data, 1), word(l.data, 2), word(l.data, 3)];
      const tokOut = tokenIs0 ? a0o : a1o, tokIn = tokenIs0 ? a0i : a1i;
      buy = tokOut > 0n;
      tok = buy ? tokOut : tokIn;
      oth = buy ? (tokenIs0 ? a1i : a0i) : tokenIs0 ? a1o : a0o;
    } else {
      // V3: amounts as the pool sees them (paid out < 0). v4: as the swapper sees them (received > 0).
      const a0 = kind === "v4" ? BigInt.asIntN(128, word(l.data, 0)) : sword(l.data, 0);
      const a1 = kind === "v4" ? BigInt.asIntN(128, word(l.data, 1)) : sword(l.data, 1);
      const at = tokenIs0 ? a0 : a1, ao = tokenIs0 ? a1 : a0;
      buy = kind === "v4" ? at > 0n : at < 0n;
      tok = abs(at);
      oth = abs(ao);
    }
    if (tok === 0n || oth === 0n) continue;
    const amount = Number(tok) / 10 ** dt, paid = Number(oth) / 10 ** dOther;
    const b = Number(l.blockNumber);
    out.push({ t: Math.round(ck.ts - (ck.head - b) / ck.bps), price: (paid / amount) * usdPerOther, usd: paid * usdPerOther, amount, side: buy ? "buy" : "sell", tx: l.transactionHash, venue, pool: p.pairAddress, ...(fee !== undefined ? { fee } : {}) });
  }
  return out;
}

const cache = new Map<string, { at: number; v: unknown }>();
void import("./memWatch").then(({ memSizer, memRelief }) => {
  memSizer("elyTrades", () => cache.size);
  memRelief("elyTrades", () => cache.clear());
});
/** The token's trades on its deepest pools over the last `hours`, newest first, with the window's totals. */
const inflight = new Map<string, Promise<unknown>>();
export async function elyTrades(token: string, hours = 24) {
  const k = `${token.toLowerCase()}:${hours}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  // the chart and the tape ask for the same token at once: one read serves both
  let run = inflight.get(k);
  if (!run) {
    run = tradesNow(token, hours, k).finally(() => inflight.delete(k));
    inflight.set(k, run);
  }
  // up to ten minutes old, the last read answers at once while the new one runs behind it
  if (hit && Date.now() - hit.at < 600_000) {
    run.catch(() => undefined);
    return hit.v;
  }
  return run;
}

async function tradesNow(token: string, hours: number, k: string) {
  const ck = await chainClock();
  const from = Math.max(0, ck.head - Math.round(hours * 3600 * ck.bps));
  const pairs = (await elyPairsOf(token)).filter((p) => (p.liquidity?.usd ?? 0) >= 50).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0)).slice(0, 6);
  const per = await Promise.all(
    pairs.map((p) =>
      poolTrades(p, token, from, ck.head, ck).catch((e) => {
        console.error("[elysium] trades", p.pairAddress, redact(e));
        return [] as ElyTrade[];
      }),
    ),
  );
  const trades = per.flat().sort((a, b) => b.t - a.t);
  const asc = [...trades].reverse();
  const v = {
    token: token.toLowerCase(), hours, at: Date.now(), block: ck.head,
    pools: pairs.map((p, i) => ({ pool: p.pairAddress, venue: /^0x[0-9a-f]{40}$/i.test(p.dexId) ? "other DEX" : p.dexId, liquidity: p.liquidity?.usd ?? 0, trades: per[i]!.length })),
    price: trades[0]?.price ?? null,
    change: asc.length > 1 ? asc[asc.length - 1]!.price / asc[0]!.price - 1 : null,
    volume: trades.reduce((s, x) => s + x.usd, 0),
    buys: trades.filter((x) => x.side === "buy").length,
    sells: trades.filter((x) => x.side === "sell").length,
    trades: trades.slice(0, 4000),
  };
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  cache.set(k, { at: Date.now(), v });
  return v;
}
