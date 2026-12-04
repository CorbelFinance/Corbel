/**
 * Swaps on Robinhood Chain from the person's own wallet, exactly on the route the quote shows as best.
 *
 *  - every hop a Uniswap v4 pool: one call to Uniswap's Universal Router on this chain (found on chain 2026-11-28: the
 *    contract sending the most swaps into the v4 PoolManager, poolManager() = that manager; a simulated buy of CORBEL
 *    through it returned the quoted amount to the unit). Two v4 hops chain through the router's open delta.
 *  - every hop a V2 pair: the Uniswap V2 router with the pair path.
 *  - a route that mixes V2 and v4, or starts by unwrapping WETH: not signable from here; the next best signable route
 *    is offered instead, and the answer says so.
 *
 * Corbel builds the calls and runs them all first as if signed (eth_simulateV1, from the wallet, with its ETH and, for a
 * sell, its tokens set), and reads what the wallet would receive. The wallet signs plain calls to the token, Permit2 and
 * the router. No Corbel contract is involved.
 */
import {
  encodeAbiParameters,
  encodeFunctionData,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { NATIVE, RH, balanceSlot } from "@corbel/data/chain";

export const RH_UR = "0x8876789976decbfcbbbe364623c63652db8c0904";
export const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";

export const C = { V4_SWAP: 0x10, V2_SWAP_EXACT_IN: 0x08, UNWRAP_WETH: 0x0c, PERMIT2_PERMIT_BATCH: 0x03 };
const A = { SWAP_EXACT_IN_SINGLE: 0x06, SETTLE_ALL: 0x0c, TAKE_ALL: 0x0f };
export const UR_ABI = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
]);
const V2_ABI = parseAbi([
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[])",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[])",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[])",
]);
const ERC20 = parseAbi([
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);
const P2 = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);
const KEY = {
  type: "tuple",
  components: [
    { type: "address", name: "currency0" },
    { type: "address", name: "currency1" },
    { type: "uint24", name: "fee" },
    { type: "int24", name: "tickSpacing" },
    { type: "address", name: "hooks" },
  ],
} as const;
const EXACT_IN_SINGLE = [
  {
    type: "tuple",
    components: [
      { ...KEY, name: "poolKey" },
      { type: "bool", name: "zeroForOne" },
      { type: "uint128", name: "amountIn" },
      { type: "uint128", name: "amountOutMinimum" },
      { type: "bytes", name: "hookData" },
    ],
  },
] as const;
const AMT = [{ type: "address" }, { type: "uint256" }] as const;
export const hex = (b: number[]) => `0x${b.map((x) => x.toString(16).padStart(2, "0")).join("")}` as Hex;
const low = (a: string) => a.toLowerCase();

export type QHop = {
  venue: "v2" | "v4" | "unwrap";
  pool: string;
  from: string;
  to: string;
  fee: number | null;
  hooked: boolean;
  key?: { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string };
};
export type QRoute = {
  hops: QHop[];
  amountOut: string | null;
  ok: boolean;
  parts?: { share: number; amountIn: string; amountOut: string; hop: QHop }[];
};
export type QBody = {
  from: { address: string; symbol: string; decimals: number };
  to: { address: string; symbol: string; decimals: number };
  amountIn: string;
  block: string;
  routes: QRoute[];
  best: number | null;
  gasPriceWei?: string;
};
export type Step = {
  kind: "approve" | "permit2" | "swap";
  label: string;
  to: string;
  data: Hex;
  value: string;
};
export type Plan = {
  route: number;
  /** the route signed is not the quote's best: why */
  note: string | null;
  via: "Uniswap Universal Router" | "Uniswap V2 router";
  router: string;
  amountIn: string;
  quoted: string;
  minOut: string;
  steps: Step[];
  /** the whole sequence run as if signed: ok, what arrives, gas of the swap, or where it stops */
  simulated: { ok: boolean; out: string | null; gas: number | null; reason: string | null };
};

/** The V4_SWAP input of the Universal Router for one route: a split pays each pool its share; two hops chain through the
 * router's open delta; the input is settled once and the output taken once (with the minimum on the last hop). */
export function v4Input(route: QRoute, amountIn: bigint, minOut: bigint, inCur: string, outCur: string): Hex {
  const actions: number[] = [],
    params: Hex[] = [];
  if (route.parts) {
    // a split: each pool takes its share of the input, the router settles the whole input once and pays out the sum
    for (const part of route.parts) {
      const k = part.hop.key!;
      const key = {
        currency0: k.currency0 as Address,
        currency1: k.currency1 as Address,
        fee: k.fee,
        tickSpacing: k.tickSpacing,
        hooks: k.hooks as Address,
      };
      actions.push(A.SWAP_EXACT_IN_SINGLE);
      params.push(
        encodeAbiParameters(EXACT_IN_SINGLE, [
          {
            poolKey: key,
            zeroForOne: low(part.hop.from) === low(k.currency0),
            amountIn: BigInt(part.amountIn),
            amountOutMinimum: 0n,
            hookData: "0x",
          },
        ]),
      );
    }
  } else
    route.hops.forEach((h, i) => {
      const k = h.key!;
      const key = {
        currency0: k.currency0 as Address,
        currency1: k.currency1 as Address,
        fee: k.fee,
        tickSpacing: k.tickSpacing,
        hooks: k.hooks as Address,
      };
      const zeroForOne = low(h.from) === low(k.currency0);
      // the second hop spends what the first one paid into the router (open delta = 0)
      actions.push(A.SWAP_EXACT_IN_SINGLE);
      params.push(
        encodeAbiParameters(EXACT_IN_SINGLE, [
          {
            poolKey: key,
            zeroForOne,
            amountIn: i === 0 ? amountIn : 0n,
            amountOutMinimum: i === route.hops.length - 1 ? minOut : 0n,
            hookData: "0x",
          },
        ]),
      );
    });
  actions.push(A.SETTLE_ALL, A.TAKE_ALL);
  params.push(
    encodeAbiParameters(AMT, [inCur as Address, amountIn]),
    encodeAbiParameters(AMT, [outCur as Address, minOut]),
  );
  return encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [hex(actions), params]);
}

/** Which routes can be signed from here, and how. */
export function signable(r: QRoute): "ur" | "v2" | null {
  if (!r.ok || !r.amountOut || !r.hops.length) return null;
  if (r.parts) return r.parts.every((p) => p.hop.venue === "v4" && p.hop.key) ? "ur" : null;
  if (r.hops.every((h) => h.venue === "v4" && h.key)) return r.hops.length <= 2 ? "ur" : null;
  if (r.hops.every((h) => h.venue === "v2")) return "v2";
  return null;
}

/** An allowance this large is treated as unlimited: anything smaller is an exact approval a swap may have spent. */
const BIG = 2n ** 128n;

/** Gas every transaction pays before execution: the base 21,000 and its calldata. */
function intrinsic(data: string) {
  let g = 21_000;
  for (let i = 2; i + 1 < data.length; i += 2) g += data.slice(i, i + 2) === "00" ? 4 : 16;
  return g;
}

export async function rhSwapPlan(
  client: PublicClient,
  q: QBody,
  slippage: number,
  wallet: string,
): Promise<Plan> {
  if (q.best === null) throw new Error("No route fills this trade.");
  // the best route if it can be signed and passes the run as if signed; else the next one that does (up to three)
  const order = q.routes
    .map((r, i) => ({ r, i }))
    .filter((x) => signable(x.r))
    .sort((a, b) => (BigInt(b.r.amountOut!) > BigInt(a.r.amountOut!) ? 1 : -1));
  if (!order.length)
    throw new Error(
      "No route of this trade can be signed from Corbel yet (they mix pool kinds). Use the quote to trade it elsewhere.",
    );
  let first: Plan | null = null;
  for (const pick of order.slice(0, 3)) {
    const plan = await planRoute(client, q, pick, slippage, wallet);
    if (plan.simulated.ok) {
      if (plan.route !== q.best)
        plan.note = signable(q.routes[q.best]!)
          ? "The best route fails when run as if signed (the token or a pool refuses it): this is the next best that goes through."
          : "The best route mixes pool kinds and cannot be signed from here yet: this is the best one that can.";
      return plan;
    }
    first ??= plan;
  }
  return first!;
}

async function planRoute(
  client: PublicClient,
  q: QBody,
  pick: { r: QRoute; i: number },
  slippage: number,
  wallet: string,
): Promise<Plan> {
  const note: string | null = null;
  const w = low(wallet) as Address;
  const route = pick.r;
  const amountIn = BigInt(q.amountIn);
  const quoted = BigInt(route.amountOut!);
  const minOut = (quoted * BigInt(Math.round((1 - slippage) * 10_000))) / 10_000n;
  const inAddr = low(q.from.address),
    outAddr = low(q.to.address);
  const fromNative = inAddr === NATIVE,
    toNative = outAddr === NATIVE;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
  const kind = signable(route)!;
  const steps: Step[] = [];
  let router: string;

  if (kind === "ur") {
    router = RH_UR;
    const input = v4Input(route, amountIn, minOut, fromNative ? NATIVE : inAddr, toNative ? NATIVE : outAddr);
    if (!fromNative) {
      const [allow, p2] = await Promise.all([
        client.readContract({
          address: inAddr as Address,
          abi: ERC20,
          functionName: "allowance",
          args: [w, PERMIT2 as Address],
        }),
        client.readContract({
          address: PERMIT2 as Address,
          abi: P2,
          functionName: "allowance",
          args: [w, inAddr as Address, RH_UR as Address],
        }),
      ]);
      // our approvals are exact, so a swap spends them to zero; a node a block behind still shows the old one. Unless
      // the allowance is effectively unlimited, the plan carries its own approval (2026-11-30: a basket's second part
      // was planned without one and reverted)
      if ((allow as bigint) < amountIn || (allow as bigint) < BIG)
        steps.push({
          kind: "approve",
          label: `Let Permit2 move your ${q.from.symbol}`,
          to: inAddr,
          data: encodeFunctionData({
            abi: ERC20,
            functionName: "approve",
            args: [PERMIT2 as Address, amountIn],
          }),
          value: "0",
        });
      const [amt, exp] = p2 as readonly [bigint, number, number];
      if (amt < amountIn || amt < BIG || exp < Math.floor(Date.now() / 1000) + 300)
        steps.push({
          kind: "permit2",
          label: "Let the router take it, for 30 minutes",
          to: PERMIT2,
          data: encodeFunctionData({
            abi: P2,
            functionName: "approve",
            args: [inAddr as Address, RH_UR as Address, amountIn, Math.floor(Date.now() / 1000) + 1800],
          }),
          value: "0",
        });
    }
    steps.push({
      kind: "swap",
      label: `Swap ${q.from.symbol} for ${q.to.symbol}`,
      to: RH_UR,
      data: encodeFunctionData({
        abi: UR_ABI,
        functionName: "execute",
        args: [hex([C.V4_SWAP]), [input], deadline],
      }),
      value: fromNative ? amountIn.toString() : "0",
    });
  } else {
    router = RH.V2_ROUTER;
    const path = [
      fromNative ? RH.WETH : inAddr,
      ...route.hops.map((h) => (low(h.to) === NATIVE ? RH.WETH : low(h.to))),
    ] as Address[];
    if (!fromNative) {
      const allow = await client.readContract({
        address: inAddr as Address,
        abi: ERC20,
        functionName: "allowance",
        args: [w, router as Address],
      });
      if ((allow as bigint) < amountIn || (allow as bigint) < BIG)
        steps.push({
          kind: "approve",
          label: `Let the V2 router move your ${q.from.symbol}`,
          to: inAddr,
          data: encodeFunctionData({
            abi: ERC20,
            functionName: "approve",
            args: [router as Address, amountIn],
          }),
          value: "0",
        });
    }
    const data = fromNative
      ? encodeFunctionData({
          abi: V2_ABI,
          functionName: "swapExactETHForTokens",
          args: [minOut, path, w, deadline],
        })
      : toNative
        ? encodeFunctionData({
            abi: V2_ABI,
            functionName: "swapExactTokensForETH",
            args: [amountIn, minOut, path, w, deadline],
          })
        : encodeFunctionData({
            abi: V2_ABI,
            functionName: "swapExactTokensForTokens",
            args: [amountIn, minOut, path, w, deadline],
          });
    steps.push({
      kind: "swap",
      label: `Swap ${q.from.symbol} for ${q.to.symbol}`,
      to: router,
      data,
      value: fromNative ? amountIn.toString() : "0",
    });
  }

  // every step in order as if signed, from the wallet; then what the wallet holds of the token out
  let simulated: Plan["simulated"];
  try {
    const over: Record<string, { balance?: Hex; stateDiff?: Record<string, Hex> }> = {
      [w]: { balance: `0x${((fromNative ? amountIn : 0n) + 10n ** 18n).toString(16)}` as Hex },
    };
    if (!fromNative) {
      const slot = await balanceSlot(client, inAddr as Address, w);
      if (slot)
        over[low(slot.address)] = {
          ...(over[low(slot.address)] ?? {}),
          stateDiff: { [slot.slot]: `0x${(amountIn * 2n).toString(16).padStart(64, "0")}` as Hex },
        };
    }
    const bal = (data: Hex) => ({ from: w, to: (toNative ? w : outAddr) as Address, data });
    const balData = encodeFunctionData({ abi: ERC20, functionName: "balanceOf", args: [w] });
    const calls = [
      ...(toNative ? [] : [bal(balData)]),
      ...steps.map((x) => ({ from: w, to: x.to, data: x.data, value: `0x${BigInt(x.value).toString(16)}` })),
      ...(toNative ? [] : [bal(balData)]),
    ];
    const res = (await client.request({
      method: "eth_simulateV1",
      params: [{ blockStateCalls: [{ stateOverrides: over, calls }] }, "latest"],
    } as never)) as {
      calls: { status: string; gasUsed?: string; returnData?: Hex; error?: { message?: string } }[];
    }[];
    const out = res[0]?.calls ?? [];
    const first = toNative ? 0 : 1;
    const stepCalls = out.slice(first, first + steps.length);
    const bad = stepCalls.findIndex((x) => x.status !== "0x1");
    const swapCall = stepCalls[steps.length - 1];
    let got: string | null = null;
    if (!toNative && out.length === steps.length + 2 && bad < 0)
      got = (
        BigInt(out[out.length - 1]!.returnData ?? "0x0") - BigInt(out[0]!.returnData ?? "0x0")
      ).toString();
    simulated =
      bad < 0 && stepCalls.length === steps.length
        ? {
            ok: true,
            out: got ?? quoted.toString(),
            // the simulation reports execution gas only: add what every transaction pays on top (21,000 plus its
            // calldata, 16 per non-zero byte and 4 per zero byte), which made the estimate 35% low (2026-11-30)
            gas: swapCall?.gasUsed ? parseInt(swapCall.gasUsed, 16) + intrinsic(steps[steps.length - 1]?.data ?? "0x") : null,
            reason: null,
          }
        : {
            ok: false,
            out: null,
            gas: null,
            reason: `${steps[bad < 0 ? steps.length - 1 : bad]!.label}: ${(stepCalls[bad]?.error?.message ?? "reverted").slice(0, 140)}`,
          };
  } catch (e) {
    simulated = {
      ok: false,
      out: null,
      gas: null,
      reason: ((e as { shortMessage?: string }).shortMessage ?? "the simulation did not run").slice(0, 160),
    };
  }
  return {
    route: pick.i,
    note,
    via: kind === "ur" ? "Uniswap Universal Router" : "Uniswap V2 router",
    router,
    amountIn: amountIn.toString(),
    quoted: quoted.toString(),
    minOut: minOut.toString(),
    steps,
    simulated,
  };
}
