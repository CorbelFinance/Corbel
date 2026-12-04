/**
 * Liquidation alert (roadmap "Liquidation alert", 2026-12-02): loans against stock tokens on the lending markets that
 * /api/lend reads. For each wallet on a watchlist, every 3 minutes: its positions in those markets (one multicall),
 * the debt from the market's borrow shares, the collateral at the market's own oracle price, and the health
 * (collateral x liquidation LTV / debt; liquidation at 1.00). An event when health falls through 1.10 and again
 * through 1.03, said once per fall: back above 1.15 arms it again. Events go to My feed and Telegram (lib/watchEngine).
 */
import { parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { loadSnap } from "./snapshot";

const LENDER = "0x9d53d5e3bd5e8d4cbfa6db1ca238aea02e651010" as Address;
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;
const ABI = parseAbi([
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
  "function market(bytes32) view returns (uint128,uint128,uint128,uint128,uint128,uint128)",
]);
export const WARN = 1.1, DANGER = 1.03, REARM = 1.15;

/** as /api/lend keeps it: lltv in percent (62.5), the oracle price in dollars per token */
type Market = { id: string; symbol: string; lltv: number; oraclePrice: number | null; token: string; decimals?: number };
export type Loan = { market: string; symbol: string; collateral: number; debt: number; price: number; lltv: number; health: number; liqPrice: number };

/** Health of one position: collateral value times the liquidation LTV over the debt. Pure, for tests. */
export function health(collateral: number, price: number, lltv: number, debt: number): { health: number; liqPrice: number } {
  if (!(debt > 0)) return { health: Infinity, liqPrice: 0 };
  return { health: (collateral * price * lltv) / debt, liqPrice: collateral > 0 && lltv > 0 ? debt / (collateral * lltv) : Infinity };
}

/** The alert step a health is in: 0 fine, 1 warn, 2 danger. */
export const level = (h: number) => (h < DANGER ? 2 : h < WARN ? 1 : 0);

/**
 * What to say when a loan moves between steps. `was` is the step said last (0 when none or re-armed). Pure, for tests.
 * Returns the text and the new step to remember, or null when nothing new is to be said.
 */
export function loanAlert(l: Loan, was: number): { text: string; said: number } | null {
  const now = level(l.health);
  if (now === 0) return l.health >= REARM && was !== 0 ? { text: "", said: 0 } : null;
  if (now <= was) return null;
  const pct = Math.max(0, (1 - 1 / l.health) * 100);
  const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 4 : 2 })}`;
  const head = now === 2 ? "Close to liquidation" : "Getting close to liquidation";
  return {
    text: `${head}: your ${l.symbol} loan has health ${l.health.toFixed(2)}. ${l.symbol} is ${usd(l.price)}, liquidation at ${usd(l.liqPrice)} (${pct.toFixed(1)}% away). Debt ${usd(l.debt)}. Repay or add collateral.`,
    said: now,
  };
}

const mcAbi = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])"]);

/** The stock-token markets from the shared /api/lend snapshot (memory first, then disk). */
function markets(): Market[] {
  const live = (globalThis as unknown as { __corbelLend?: { snap: { markets: Market[] } | null } }).__corbelLend?.snap;
  return (live ?? loadSnap<{ at: number; markets: Market[] }>("lend"))?.markets ?? [];
}

/** Every open loan a wallet has in those markets. One multicall for the positions, one for the markets it uses. */
export async function loansOf(client: PublicClient, wallet: Address): Promise<Loan[]> {
  const ms = markets();
  if (!ms.length) return [];
  const { encodeFunctionData, decodeFunctionResult } = await import("viem");
  const call = async (calls: { fn: "position" | "market"; args: unknown[] }[]) => {
    const r = (await client.readContract({
      address: MULTICALL3,
      abi: mcAbi,
      functionName: "aggregate3",
      args: [calls.map((c) => ({ target: LENDER, allowFailure: true, callData: encodeFunctionData({ abi: ABI, functionName: c.fn, args: c.args as never }) }))],
    })) as readonly { success: boolean; returnData: Hex }[];
    return r.map((x, i) => (x.success ? decodeFunctionResult({ abi: ABI, functionName: calls[i]!.fn, data: x.returnData }) : null));
  };
  const pos = (await call(ms.map((m) => ({ fn: "position", args: [m.id, wallet] })))) as (readonly [bigint, bigint, bigint] | null)[];
  const open = ms.map((m, i) => ({ m, p: pos[i] })).filter((x) => x.p && x.p[1] > 0n);
  if (!open.length) return [];
  const mk = (await call(open.map((x) => ({ fn: "market", args: [x.m.id] })))) as (readonly bigint[] | null)[];
  const out: Loan[] = [];
  open.forEach(({ m, p }, i) => {
    const k = mk[i];
    if (!k || !p || !m.oraclePrice) return;
    const [, , tba, tbs] = k;
    // debt in USDG (6 decimals), rounded up like the market does; collateral in the token's own units
    const debt = tbs! > 0n ? Number((p[1] * tba! + tbs! - 1n) / tbs!) / 1e6 : 0;
    const collateral = Number(p[2]) / 10 ** (m.decimals ?? 18);
    const lltv = m.lltv / 100;
    const h = health(collateral, m.oraclePrice, lltv, debt);
    out.push({ market: m.id, symbol: m.symbol, collateral, debt, price: m.oraclePrice, lltv, ...h });
  });
  return out;
}
