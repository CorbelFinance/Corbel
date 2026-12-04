/**
 * Sell in parts, the honest lower bound. The quote of one part times the number of parts assumes the pool comes back
 * between parts, which only happens when other people trade it back. This runs the other case: every part sold one
 * after another in the same block, nobody in between, from a stand-in wallet holding the whole amount (eth_simulateV1).
 * The truth for a real sell over time sits between the two numbers.
 *
 * The calls are the ones the swap would sign (lib/rhSwap.ts) on the best signable route for one part; approvals are set
 * once for the whole amount; the part's minimum out is dropped so a later, worse part shows its real price instead of a
 * revert. What arrives is read as a balance before and after (a small helper contract code reads ETH balances).
 */
import { encodeFunctionData, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { NATIVE, balanceSlot } from "@corbel/data/chain";
import { PERMIT2, RH_UR, rhSwapPlan, type QBody } from "./rhSwap";

/** A wallet that exists nowhere: only its balances are set, inside the simulation. */
const STAND_IN = "0x00000000000000000000000000000000c0be1001" as Address;
/** Code put at a free address for the run: returns BALANCE(address in calldata). */
const BAL_HELPER = "0x00000000000000000000000000000000c0be1002" as Address;
const BAL_CODE = "0x6000353160005260206000f3" as Hex;
const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const P2 = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)"]);
const MAX = (1n << 256n) - 1n;
const MAX160 = (1n << 160n) - 1n;
const low = (a: string) => a.toLowerCase();

export type PartsRun = { parts: number; ok: boolean; out: string | null; per: string | null; gasEach: number | null; via: string | null; reason: string | null };

/** q: the quote of ONE part (amountIn = whole / parts). */
export async function runParts(client: PublicClient, q: QBody, parts: number): Promise<PartsRun> {
  let plan;
  try {
    plan = await rhSwapPlan(client, q, 0.99, STAND_IN);
  } catch (e) {
    return { parts, ok: false, out: null, per: null, gasEach: null, via: null, reason: (e as Error).message.slice(0, 160) };
  }
  const inAddr = low(q.from.address), outAddr = low(q.to.address);
  const fromNative = inAddr === NATIVE, toNative = outAddr === NATIVE;
  const part = BigInt(q.amountIn);
  const whole = part * BigInt(parts);
  const swap = plan.steps.find((s) => s.kind === "swap")!;
  // approvals once, for everything
  const pre: { to: string; data: Hex; value: string }[] = [];
  if (!fromNative) {
    if (plan.router === RH_UR) {
      pre.push({ to: inAddr, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [PERMIT2 as Address, MAX] }), value: "0" });
      pre.push({ to: PERMIT2, data: encodeFunctionData({ abi: P2, functionName: "approve", args: [inAddr as Address, RH_UR as Address, MAX160, Math.floor(Date.now() / 1000) + 3600] }), value: "0" });
    } else pre.push({ to: inAddr, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [plan.router as Address, MAX] }), value: "0" });
  }
  const over: Record<string, { balance?: Hex; code?: Hex; stateDiff?: Record<string, Hex> }> = {
    [low(STAND_IN)]: { balance: `0x${((fromNative ? whole : 0n) + 10n ** 18n).toString(16)}` as Hex },
    [low(BAL_HELPER)]: { code: BAL_CODE },
  };
  if (!fromNative) {
    const slot = await balanceSlot(client, inAddr as Address, STAND_IN).catch(() => null);
    if (!slot) return { parts, ok: false, out: null, per: null, gasEach: null, via: plan.via, reason: "The token's balance could not be set for the run." };
    over[low(slot.address)] = { ...(over[low(slot.address)] ?? {}), stateDiff: { [slot.slot]: `0x${whole.toString(16).padStart(64, "0")}` as Hex } };
  }
  const read = toNative
    ? { from: STAND_IN, to: BAL_HELPER, data: `0x${low(STAND_IN).slice(2).padStart(64, "0")}` as Hex }
    : { from: STAND_IN, to: outAddr as Address, data: encodeFunctionData({ abi: ERC20, functionName: "balanceOf", args: [STAND_IN] }) };
  const hexv = (v: string) => `0x${BigInt(v).toString(16)}` as Hex;
  const calls = [
    read,
    ...pre.map((s) => ({ from: STAND_IN, to: s.to as Address, data: s.data, value: hexv(s.value) })),
    // a balance read after the first part gives what one part pays on its own
    ...Array.from({ length: parts }, (_, i) => [{ from: STAND_IN, to: swap.to as Address, data: swap.data, value: hexv(swap.value) }, ...(i === 0 ? [read] : [])]).flat(),
    ...(parts > 1 ? [read] : []),
  ];
  try {
    // the stand-in pays no gas price: only gas used matters here
    const res = (await client.request({ method: "eth_simulateV1", params: [{ blockStateCalls: [{ stateOverrides: over, calls }] }, "latest"] } as never)) as { calls: { status: string; gasUsed?: string; returnData?: Hex; error?: { message?: string } }[] }[];
    const out = res[0]?.calls ?? [];
    const swaps = out.slice(1 + pre.length).filter((_, i) => i !== 1).slice(0, parts);
    const bad = swaps.findIndex((c) => c.status !== "0x1");
    if (bad >= 0 || swaps.length !== parts) return { parts, ok: false, out: null, per: null, gasEach: null, via: plan.via, reason: `Part ${bad + 1} of ${parts} fails: ${(swaps[bad]?.error?.message ?? "reverted").slice(0, 120)}` };
    const before = BigInt(out[0]!.returnData ?? "0x0"), first = BigInt(out[2 + pre.length]!.returnData ?? "0x0"), after = BigInt(out[out.length - 1]!.returnData ?? "0x0");
    // selling into ETH: the stand-in's ETH also paid each swap's value (zero for a sell) and no gas, so the difference is what arrived
    const got = after - before + (fromNative && toNative ? whole : 0n);
    const gas = swaps.reduce((s, c) => s + (c.gasUsed ? parseInt(c.gasUsed, 16) : 0), 0);
    const one = first - before + (fromNative && toNative ? part : 0n);
    return { parts, ok: true, out: got.toString(), per: one.toString(), gasEach: Math.round(gas / parts), via: plan.via, reason: null };
  } catch (e) {
    return { parts, ok: false, out: null, per: null, gasEach: null, via: plan.via, reason: ((e as { shortMessage?: string }).shortMessage ?? "the simulation did not run").slice(0, 160) };
  }
}
