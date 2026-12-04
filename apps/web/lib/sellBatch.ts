/**
 * Sell many tokens for ETH in ONE transaction on Robinhood Chain, from the person's own wallet.
 *
 * For each token: the best route the swap can sign (lib/rhSwap.ts: Uniswap v4 through the Universal Router, or a V2
 * path), then every token run on its own as if signed from the wallet (eth_simulateV1, the wallet's real balances), so a
 * token that cannot be sold (no route, a refusal, a sell tax that keeps most of it, a network fee bigger than what it
 * pays) is left out with the reason instead of breaking the rest. The tokens that pass go into one Universal Router call:
 * one V4_SWAP, or one V2_SWAP_EXACT_IN + UNWRAP_WETH, per token, each with its own minimum.
 *
 * Approvals: a token needs (once) an approval of Permit2; then ONE signature (Permit2 PermitBatch, put in front of the
 * same call) lets the router take all of them, for 30 minutes and exactly the amounts sold. The run as if signed uses
 * Permit2's on-chain approve in place of that signature (same effect on the router).
 */
import { encodeAbiParameters, encodeFunctionData, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { NATIVE, RH, balanceSlot } from "@corbel/data/chain";
import { C, PERMIT2, RH_UR, UR_ABI, hex, signable, v4Input, type QBody, type QRoute } from "./rhSwap";

const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)"]);
const P2 = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)", "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)"]);
/** Universal Router placeholders: the caller, and the router itself */
const MSG_SENDER = "0x0000000000000000000000000000000000000001" as Address;
const ADDRESS_THIS = "0x0000000000000000000000000000000000000002" as Address;
const BAL_HELPER = "0x00000000000000000000000000000000c0be1002" as Address;
const BAL_CODE = "0x6000353160005260206000f3" as Hex;
const low = (a: string) => a.toLowerCase();
/** Revert reasons people meet when selling through the router, by their 4-byte selector. */
const WHY: Record<string, string> = {
  "0x8b063d73": "pays less than the minimum (price moved)",
  "0xd81b2f2e": "Permit2 allowance expired",
  "0xf96fb071": "Permit2 allowance too small",
  "0x7939f424": "the token refused the transfer",
  "0x5d1d0f9f": "the router's deadline passed",
  "0x08c379a0": "the token reverted with a message",
  "0x4e487b71": "a token contract panicked",
};
const why = (x: { error?: { message?: string; data?: string }; returnData?: Hex }) => {
  const d = (x.error?.data ?? x.returnData ?? "0x").slice(0, 10);
  return WHY[d] ?? `${(x.error?.message ?? "reverted").slice(0, 60)}${d.length === 10 ? ` (${d})` : ""}`;
};

export type SellRow = {
  token: string;
  symbol: string;
  decimals: number;
  amountIn: string;
  via: "Uniswap v4" | "V2" | null;
  quoted: string | null;
  /** ETH that arrived when this token was sold on its own, as if signed */
  out: string | null;
  gas: number | null;
  keep: boolean;
  reason: string | null;
  /** the share of the quote that did not arrive (a sell tax or a hook's cut), when over 1% */
  kept: number | null;
};
export type SellBatch = {
  rows: SellRow[];
  approvals: { token: string; label: string; to: string; data: Hex }[];
  /** what the wallet signs (eth_signTypedData_v4) to let the router take every token, or null when Permit2 already may */
  permit: { domain: { name: "Permit2"; chainId: number; verifyingContract: string }; details: { token: string; amount: string; expiration: number; nonce: number }[]; spender: string; sigDeadline: string } | null;
  /** the router call without the permit: the client puts PERMIT2_PERMIT_BATCH in front once it has the signature */
  commands: Hex;
  inputs: Hex[];
  deadline: string;
  minOut: string;
  simulated: { ok: boolean; out: string | null; gas: number | null; reason: string | null };
  gasPriceWei: string | null;
};

type Part = { commands: number[]; inputs: Hex[] };

function partOf(route: QRoute, token: string, amountIn: bigint, minOut: bigint): Part | null {
  const kind = signable(route);
  if (kind === "ur") return { commands: [C.V4_SWAP], inputs: [v4Input(route, amountIn, minOut, token, NATIVE)] };
  if (kind === "v2") {
    const path = [token, ...route.hops.map((h) => (low(h.to) === NATIVE ? RH.WETH : h.to))] as Address[];
    if (low(path[path.length - 1]!) !== low(RH.WETH)) return null;
    return {
      commands: [C.V2_SWAP_EXACT_IN, C.UNWRAP_WETH],
      inputs: [
        encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "bool" }], [ADDRESS_THIS, amountIn, minOut, path, true]),
        encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [MSG_SENDER, minOut]),
      ],
    };
  }
  return null;
}

const exec = (parts: Part[], deadline: bigint) =>
  encodeFunctionData({ abi: UR_ABI, functionName: "execute", args: [hex(parts.flatMap((p) => p.commands)), parts.flatMap((p) => p.inputs), deadline] });

/** demo: the wallet is a stand-in with no code and no history; it is given the amounts sold inside the run only */
export async function planSellBatch(client: PublicClient, quotes: (QBody & { error?: string })[], wallet: string, slippage: number, chainId: number, opts?: { demo?: boolean }): Promise<SellBatch> {
  const w = low(wallet) as Address;
  const now = Math.floor(Date.now() / 1000);
  const deadline = BigInt(now + 20 * 60);
  const expiration = now + 30 * 60;
  const gasPrice = await client.getGasPrice().catch(() => null);

  // 1. each token: up to three signable routes, best first, each with its router part; the first that passes is used
  type Cand = { part: Part; quoted: bigint; via: SellRow["via"] };
  const rows: SellRow[] = [];
  const cands: Cand[][] = [];
  const parts: (Part | null)[] = [];
  for (const q of quotes) {
    const token = low(q.from.address);
    const amountIn = BigInt(q.amountIn || "0");
    const row: SellRow = { token, symbol: q.from.symbol, decimals: q.from.decimals, amountIn: amountIn.toString(), via: null, quoted: null, out: null, gas: null, keep: false, reason: null, kept: null };
    rows.push(row);
    if (q.error || q.best === null) {
      row.reason = q.error ?? "No route sells it right now.";
      cands.push([]);
      parts.push(null);
      continue;
    }
    const picks = q.routes.filter((r) => signable(r)).sort((a, b) => (BigInt(b.amountOut!) > BigInt(a.amountOut!) ? 1 : -1));
    const list: Cand[] = [];
    for (const pick of picks) {
      const quoted = BigInt(pick.amountOut!);
      // a route paying under a tenth of the best is not worth a try
      if (list.length && quoted * 10n < list[0]!.quoted) break;
      const part = partOf(pick, token, amountIn, (quoted * BigInt(Math.round((1 - slippage) * 10_000))) / 10_000n);
      if (part) list.push({ part, quoted, via: signable(pick) === "ur" ? "Uniswap v4" : "V2" });
      if (list.length === 3) break;
    }
    if (!list.length) row.reason = picks.length ? "Its routes do not end in ETH: sell it in Swap." : "Its routes mix pool kinds: sell it in Swap.";
    else {
      row.quoted = list[0]!.quoted.toString();
      row.via = list[0]!.via;
    }
    cands.push(list);
    parts.push(list[0]?.part ?? null);
  }

  // 2. what each token still needs: an approval of Permit2, and Permit2's allowance for the router
  const live = rows.map((r, i) => ({ r, i })).filter((x) => parts[x.i]);
  const allow = await Promise.all(
    live.map(async ({ r }) => {
      const [a, p] = await Promise.all([
        client.readContract({ address: r.token as Address, abi: ERC20, functionName: "allowance", args: [w, PERMIT2 as Address] }) as Promise<bigint>,
        client.readContract({ address: PERMIT2 as Address, abi: P2, functionName: "allowance", args: [w, r.token as Address, RH_UR as Address] }) as Promise<readonly [bigint, number, number]>,
      ]);
      return { erc20: a, p2: p };
    }),
  );
  const needApprove = new Set<string>(), needPermit = new Map<string, number>();
  live.forEach(({ r }, k) => {
    const a = allow[k]!;
    if (a.erc20 < BigInt(r.amountIn)) needApprove.add(r.token);
    if (a.p2[0] < BigInt(r.amountIn) || a.p2[1] < now + 300) needPermit.set(r.token, a.p2[2]);
  });
  const approveCall = (t: string, amt: string) => encodeFunctionData({ abi: ERC20, functionName: "approve", args: [PERMIT2 as Address, BigInt(amt)] });
  const permitCall = (t: string, amt: string) => encodeFunctionData({ abi: P2, functionName: "approve", args: [t as Address, RH_UR as Address, BigInt(amt), expiration] });

  // 3. every token on its own, in one simulated block from the wallet, with the ETH balance read between them
  const read = { from: w, to: BAL_HELPER, data: `0x${w.slice(2).padStart(64, "0")}` as Hex };
  const pre = live.flatMap(({ r }) => [
    ...(needApprove.has(r.token) ? [{ from: w, to: r.token as Address, data: approveCall(r.token, r.amountIn) }] : []),
    ...(needPermit.has(r.token) ? [{ from: w, to: PERMIT2 as Address, data: permitCall(r.token, r.amountIn) }] : []),
  ]);
  type Sim = { calls: { status: string; gasUsed?: string; returnData?: Hex; error?: { message?: string; data?: string } }[] }[];
  // a demo wallet holds nothing: each token's balance is set for the run, in the token's own storage
  const over: Record<string, { code?: Hex; stateDiff?: Record<string, Hex> }> = { [low(BAL_HELPER)]: { code: BAL_CODE } };
  const unset = new Set<string>();
  if (opts?.demo)
    for (const { r } of live) {
      const slot = await balanceSlot(client, r.token as Address, w).catch(() => null);
      if (slot) over[low(slot.address)] = { ...(over[low(slot.address)] ?? {}), stateDiff: { ...(over[low(slot.address)]?.stateDiff ?? {}), [slot.slot]: `0x${BigInt(r.amountIn).toString(16).padStart(64, "0")}` as Hex } };
      else {
        r.reason = "Its balance could not be set for the demo.";
        unset.add(r.token);
      }
    }
  const sim = (calls: { from: Address; to: Address; data: Hex }[]) => client.request({ method: "eth_simulateV1", params: [{ blockStateCalls: [{ stateOverrides: over, calls }] }, "latest"] } as never) as Promise<Sim>;
  const tried = new Map<number, number>();
  for (let round = 0; round < 3; round++) {
    const todo = live.filter(({ r, i }) => (round === 0 || (r.reason?.startsWith("Uniswap's router refuses") && (tried.get(i) ?? 0) < cands[i]!.length)) && !r.keep && !unset.has(r.token));
    if (!todo.length) break;
    for (const { r, i } of todo) {
      const c = cands[i]![tried.get(i) ?? 0]!;
      parts[i] = c.part;
      r.quoted = c.quoted.toString();
      r.via = c.via;
      r.reason = null;
      tried.set(i, (tried.get(i) ?? 0) + 1);
    }
    const solo = todo.flatMap(({ i }) => [{ from: w, to: RH_UR as Address, data: exec([parts[i]!], deadline) }, read]);
    try {
      const res = (await sim([read, ...pre, ...solo]))[0]!.calls;
      let bal = BigInt(res[0]!.returnData ?? "0x0");
      const pc = res.slice(1, 1 + pre.length);
      const badPre = pc.findIndex((c) => c.status !== "0x1");
      todo.forEach(({ r, i }, k) => {
        const x = res[1 + pre.length + k * 2]!, after = BigInt(res[1 + pre.length + k * 2 + 1]!.returnData ?? "0x0");
        const got = after - bal;
        bal = after;
        if (badPre >= 0) return void (r.reason = "An approval fails when run as if signed.");
        if (x.status !== "0x1") return void (r.reason = `Uniswap's router refuses its pool${(tried.get(i) ?? 1) > 1 ? ` on all ${tried.get(i)} routes tried` : ""} when run as if signed (${why(x)}): left out.`);
        r.out = got.toString();
        // execution gas plus the base 21,000 every transaction pays (the shown figure was ~10% low, 2026-11-30)
        r.gas = x.gasUsed ? parseInt(x.gasUsed, 16) + 21_000 : null;
        const q = BigInt(r.quoted ?? "0");
        if (q > 0n && got < q) {
          const lost = Number(q - got) / Number(q);
          if (lost > 0.01) r.kept = lost;
        }
        const fee = gasPrice && r.gas ? gasPrice * BigInt(r.gas) : 0n;
        if (got <= 0n) r.reason = "Pays nothing.";
        else if (r.kept !== null && r.kept > 0.5) r.reason = `Keeps ${(r.kept * 100).toFixed(0)}% of the sale (a sell tax or a hook): left out.`;
        else if (fee > got) r.reason = "The network fee is more than it pays: left out.";
        else r.keep = true;
      });
    } catch (e) {
      for (const { r } of todo) r.reason ??= ((e as { shortMessage?: string }).shortMessage ?? "The run as if signed did not answer.").slice(0, 120);
      break;
    }
  }

  // 4. the kept tokens together in one call, run once more as a whole
  const kept = live.filter(({ r }) => r.keep);
  const keptParts = kept.map(({ i }) => parts[i]!);
  const approvals = kept.filter(({ r }) => needApprove.has(r.token)).map(({ r }) => ({ token: r.token, label: `Let Permit2 move your ${r.symbol}`, to: r.token, data: approveCall(r.token, r.amountIn) }));
  const permitTokens = kept.filter(({ r }) => needPermit.has(r.token));
  const permit = permitTokens.length
    ? { domain: { name: "Permit2" as const, chainId, verifyingContract: PERMIT2 }, details: permitTokens.map(({ r }) => ({ token: r.token, amount: r.amountIn, expiration, nonce: needPermit.get(r.token)! })), spender: RH_UR, sigDeadline: String(now + 30 * 60) }
    : null;
  const minOut = kept.reduce((s, { r }) => s + (BigInt(r.quoted!) * BigInt(Math.round((1 - slippage) * 10_000))) / 10_000n, 0n);
  let simulated: SellBatch["simulated"] = { ok: false, out: null, gas: null, reason: kept.length ? null : "Nothing left to sell." };
  if (kept.length) {
    try {
      const calls = [read, ...approvals.map((a) => ({ from: w, to: a.to as Address, data: a.data })), ...permitTokens.map(({ r }) => ({ from: w, to: PERMIT2 as Address, data: permitCall(r.token, r.amountIn) })), { from: w, to: RH_UR as Address, data: exec(keptParts, deadline) }, read];
      const res = (await sim(calls))[0]!.calls;
      const x = res[res.length - 2]!;
      simulated = x.status === "0x1"
        ? { ok: true, out: (BigInt(res[res.length - 1]!.returnData ?? "0x0") - BigInt(res[0]!.returnData ?? "0x0")).toString(), gas: x.gasUsed ? parseInt(x.gasUsed, 16) + 21_000 : null, reason: null }
        : { ok: false, out: null, gas: null, reason: `The sale of all of them fails as if signed: ${why(x)}` };
    } catch (e) {
      simulated = { ok: false, out: null, gas: null, reason: ((e as { shortMessage?: string }).shortMessage ?? "The run as if signed did not answer.").slice(0, 120) };
    }
  }
  return {
    rows,
    approvals,
    permit,
    commands: hex(keptParts.flatMap((p) => p.commands)),
    inputs: keptParts.flatMap((p) => p.inputs),
    deadline: deadline.toString(),
    minOut: minOut.toString(),
    simulated,
    gasPriceWei: gasPrice?.toString() ?? null,
  };
}
