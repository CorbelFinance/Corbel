/**
 * Swaps on Elysium from the person's own wallet, through Uniswap's Universal Router on Elysium (its poolManager() is the
 * chain's Uniswap v4 pool manager, checked on chain 2026-11-27). Corbel builds the calls and runs them first as an
 * eth_call from that wallet; the wallet signs plain calls to the router, the token and Permit2. No Corbel contract.
 * Buy: HYPE in (wrapped first when the pool holds WHYPE). Sell: the token in through Permit2, HYPE out (unwrapped).
 */
import { encodeAbiParameters, encodeFunctionData, parseAbi, parseEther, type Address, type Hex } from "viem";
import { balanceSlot } from "@corbel/data/chain";
import { elyClient, elyPairsOf } from "./elysium";
import { elyPoolKey, elyQuotes } from "./elysiumDeep";

export const ELY_UR = "0xa13f7611115752deb2b13813bdde16a5073e4b45";
export const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
const UNI_V4 = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1";
const WHYPE = "0xba876237b0f021a6c6d852d6c26e107997cc5e81";
const NATIVE = "0x0000000000000000000000000000000000000000";
const MSG_SENDER = "0x0000000000000000000000000000000000000001";
const ADDRESS_THIS = "0x0000000000000000000000000000000000000002";
// Universal Router commands and v4 router actions
const C = { WRAP_ETH: 0x0b, UNWRAP_WETH: 0x0c, V4_SWAP: 0x10 };
const A = { SWAP_EXACT_IN_SINGLE: 0x06, SETTLE: 0x0b, SETTLE_ALL: 0x0c, TAKE: 0x0e, TAKE_ALL: 0x0f };

const UR_ABI = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"]);
const P2 = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)", "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)"]);
const KEY = { type: "tuple", components: [{ type: "address", name: "currency0" }, { type: "address", name: "currency1" }, { type: "uint24", name: "fee" }, { type: "int24", name: "tickSpacing" }, { type: "address", name: "hooks" }] } as const;
const EXACT_IN_SINGLE = [{ type: "tuple", components: [{ ...KEY, name: "poolKey" }, { type: "bool", name: "zeroForOne" }, { type: "uint128", name: "amountIn" }, { type: "uint128", name: "amountOutMinimum" }, { type: "bytes", name: "hookData" }] }] as const;

const hex = (bytes: number[]) => `0x${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;

export type ElyStep = { kind: "approve" | "permit2" | "swap"; label: string; to: string; data: Hex; value: string };
export type ElySwapPlan = { pool: string; venue: string; side: "buy" | "sell"; amountIn: string; quoteOut: number; minOut: number; outSymbol: string; steps: ElyStep[]; simulated: { ok: boolean; reason: string | null } };

/** The plan for one swap: the deepest Uniswap v4 pool of the token against HYPE or WHYPE, quoted at the latest block. */
export async function elySwapPlan(token: string, side: "buy" | "sell", human: number, slippage: number, wallet: string): Promise<ElySwapPlan> {
  // a pool whose hook does not take the router's swaps fails the run: try the next Uniswap v4 pool of the token
  let last: ElySwapPlan | null = null;
  for (let pick = 0; pick < 3; pick++) {
    let plan: ElySwapPlan | null = null;
    try {
      plan = await planOn(token, side, human, slippage, wallet, pick);
    } catch (e) {
      if (pick === 0) throw e;
      break;
    }
    if (plan.simulated.ok) return plan;
    last = plan;
  }
  return { ...last!, simulated: { ok: false, reason: `No Uniswap v4 pool of this token takes a router swap right now (${last!.simulated.reason ?? "reverted"}). Trade it on its own venue: see the quote.` } };
}

async function planOn(token: string, side: "buy" | "sell", human: number, slippage: number, wallet: string, pick: number): Promise<ElySwapPlan> {
  const t = token.toLowerCase(), w = wallet.toLowerCase() as Address, c = elyClient();
  const pairs = (await elyPairsOf(t)).filter((p) => p.pairAddress.length === 66 && /^W?HYPE$/i.test((p.baseToken.address.toLowerCase() === t ? p.quoteToken.symbol : p.baseToken.symbol) ?? ""));
  const keyed = [];
  for (const p of pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))) {
    const pk = await elyPoolKey(p.pairAddress);
    if (pk && pk.manager === UNI_V4) keyed.push({ p, pk });
  }
  const best = keyed[pick];
  if (!best) throw new Error("No Uniswap v4 pool against HYPE for this token: swap it on its own venue (quote below).");
  const { p, pk } = best;
  const tokDec = Number(await c.readContract({ address: t as Address, abi: ERC20, functionName: "decimals" }));
  const base = (pk.key.currency0.toLowerCase() === t ? pk.key.currency1 : pk.key.currency0).toLowerCase();
  const native = base === NATIVE;
  const amountIn = side === "buy" ? parseEther(String(human)) : (BigInt(Math.round(human * 1e6)) * 10n ** BigInt(tokDec)) / 1_000_000n;
  const q = (await elyQuotes(t, [p], side, human))[0];
  if (!q || q.out === null) throw new Error("The pool did not quote this amount.");
  const outDec = side === "buy" ? tokDec : 18;
  const minOut = BigInt(Math.floor(q.out * (1 - slippage) * 10 ** Math.min(outDec, 15))) * 10n ** BigInt(Math.max(0, outDec - 15));
  const zeroForOne = (side === "buy" ? base : t) === pk.key.currency0.toLowerCase();
  const key = { currency0: pk.key.currency0, currency1: pk.key.currency1, fee: pk.key.fee, tickSpacing: pk.key.tickSpacing, hooks: pk.key.hooks };
  const swapParam = encodeAbiParameters(EXACT_IN_SINGLE, [{ poolKey: key, zeroForOne, amountIn, amountOutMinimum: minOut, hookData: "0x" }]);
  const commands: number[] = [], inputs: Hex[] = [];
  if (side === "buy") {
    let actions: number[], params: Hex[];
    if (native) {
      actions = [A.SWAP_EXACT_IN_SINGLE, A.SETTLE_ALL, A.TAKE_ALL];
      params = [swapParam, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [NATIVE, amountIn]), encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [t as Address, minOut])];
    } else {
      commands.push(C.WRAP_ETH);
      inputs.push(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [ADDRESS_THIS, amountIn]));
      actions = [A.SWAP_EXACT_IN_SINGLE, A.SETTLE, A.TAKE_ALL];
      params = [swapParam, encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bool" }], [WHYPE, amountIn, false]), encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [t as Address, minOut])];
    }
    commands.push(C.V4_SWAP);
    inputs.push(encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [hex(actions), params]));
  } else {
    const settle = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [t as Address, amountIn]);
    if (native) {
      commands.push(C.V4_SWAP);
      inputs.push(encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [hex([A.SWAP_EXACT_IN_SINGLE, A.SETTLE_ALL, A.TAKE_ALL]), [swapParam, settle, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [NATIVE, minOut])]]));
    } else {
      commands.push(C.V4_SWAP, C.UNWRAP_WETH);
      inputs.push(encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [hex([A.SWAP_EXACT_IN_SINGLE, A.SETTLE_ALL, A.TAKE]), [swapParam, settle, encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [WHYPE, ADDRESS_THIS, 0n])]]));
      inputs.push(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [MSG_SENDER, minOut]));
    }
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
  const swap: ElyStep = { kind: "swap", label: side === "buy" ? `Buy with ${human} HYPE` : `Sell ${human}`, to: ELY_UR, data: encodeFunctionData({ abi: UR_ABI, functionName: "execute", args: [hex(commands), inputs, deadline] }), value: side === "buy" ? amountIn.toString() : "0" };
  const steps: ElyStep[] = [];
  if (side === "sell") {
    const [allow, p2] = await Promise.all([
      c.readContract({ address: t as Address, abi: ERC20, functionName: "allowance", args: [w, PERMIT2 as Address] }),
      c.readContract({ address: PERMIT2 as Address, abi: P2, functionName: "allowance", args: [w, t as Address, ELY_UR as Address] }),
    ]);
    if ((allow as bigint) < amountIn) steps.push({ kind: "approve", label: "Let Permit2 move this token", to: t, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [PERMIT2 as Address, amountIn] }), value: "0" });
    const [amt, exp] = p2 as readonly [bigint, number, number];
    if (amt < amountIn || exp < Math.floor(Date.now() / 1000) + 300) steps.push({ kind: "permit2", label: "Let the router take it through Permit2 (30 minutes)", to: PERMIT2, data: encodeFunctionData({ abi: P2, functionName: "approve", args: [t as Address, ELY_UR as Address, amountIn, Math.floor(Date.now() / 1000) + 1800] }), value: "0" });
  }
  steps.push(swap);
  // run every step in order as if signed (eth_simulateV1), from the wallet, with enough HYPE and, for a sell, the token
  let simulated: ElySwapPlan["simulated"];
  try {
    const over: Record<string, { balance?: Hex; stateDiff?: Record<string, Hex> }> = { [w]: { balance: `0x${(amountIn + parseEther("2")).toString(16)}` as Hex } };
    if (side === "sell") {
      const slot = await balanceSlot(c, t as Address, w);
      if (slot) over[slot.address.toLowerCase()] = { ...(over[slot.address.toLowerCase()] ?? {}), stateDiff: { [slot.slot]: `0x${(amountIn * 2n).toString(16).padStart(64, "0")}` as Hex } };
    }
    const res = (await c.request({ method: "eth_simulateV1", params: [{ blockStateCalls: [{ stateOverrides: over, calls: steps.map((x) => ({ from: w, to: x.to, data: x.data, value: `0x${BigInt(x.value).toString(16)}` })) }] }, "latest"] } as never)) as { calls: { status: string; error?: { message?: string } }[] }[];
    const calls = res[0]?.calls ?? [];
    const bad = calls.findIndex((x) => x.status !== "0x1");
    simulated = bad < 0 && calls.length === steps.length ? { ok: true, reason: null } : { ok: false, reason: `${steps[bad < 0 ? steps.length - 1 : bad]!.label}: ${(calls[bad]?.error?.message ?? "reverted").slice(0, 120)}` };
  } catch (e) {
    simulated = { ok: false, reason: ((e as { shortMessage?: string }).shortMessage ?? "the simulation did not run").slice(0, 160) };
  }
  return { pool: p.pairAddress, venue: "Uniswap v4", side, amountIn: amountIn.toString(), quoteOut: q.out, minOut: Number(minOut) / 10 ** outDec, outSymbol: side === "buy" ? "token" : "HYPE", steps, simulated };
}
