import { isAddress, parseAbi, parseAbiItem, formatUnits, type Hex } from "viem";
import { getClient, redact } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Orders for real wallets (CorbelOrders). GET → the contract and the tip a keeper takes; GET ?owner=0x… → that wallet's
 * orders read from the chain: what is left, the floor, when the next slice is due. Placing and cancelling are signed
 * by the wallet itself in the browser. Off until ORDERS_CONTRACT is set; ORDERS_FROM_BLOCK is the deploy block.
 */
const PLACED = parseAbiItem("event Placed(uint256 indexed id, address indexed owner, address tokenIn, address tokenOut, uint256 fills, uint256 amountPerFill, uint256 minOutPerFill, uint256 interval)");
const ABI = [{ type: "function", name: "orders", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "uint96" }, { type: "uint128" }, { type: "uint128" }, { type: "uint32" }, { type: "uint32" }, { type: "uint32" }, { type: "uint16" }] }] as const;
const TOKENS: Record<string, { symbol: string; decimals: number }> = {
  "0x0bd7d308f8e1639fab988df18a8011f41eacad73": { symbol: "WETH", decimals: 18 },
  "0x5fc5360d0400a0fd4f2af552add042d716f1d168": { symbol: "USDG", decimals: 6 },
};
const TIP_BPS = 30;
/** Orders for any token (roadmap, 2026-12-02): a token outside the two known ones has its symbol and decimals read once from the chain. */
const ERC20_META = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);
const metaCache = new Map<string, { symbol: string; decimals: number }>();
async function tokenMeta(c: NonNullable<ReturnType<typeof getClient>>, a: string) {
  const k = a.toLowerCase();
  const known = TOKENS[k] ?? metaCache.get(k);
  if (known) return known;
  const [symbol, decimals] = await Promise.all([
    c.readContract({ address: k as Hex, abi: ERC20_META, functionName: "symbol" }).catch(() => `${k.slice(0, 6)}…${k.slice(-4)}`),
    c.readContract({ address: k as Hex, abi: ERC20_META, functionName: "decimals" }).catch(() => 18),
  ]);
  const m = { symbol: String(symbol).slice(0, 16), decimals: Number(decimals) };
  metaCache.set(k, m);
  return m;
}

/** Elysium: CorbelOrdersV4, its own deploy block, any Elysium token (symbol and decimals read from the chain). */
async function elysium(req: Request) {
  const contract = process.env.ORDERS_CONTRACT_ELY as Hex | undefined;
  if (!contract) return Response.json({ mode: "off", error: "Orders on Elysium are not open yet." }, { status: 503 });
  const owner = (new URL(req.url).searchParams.get("owner") ?? "").toLowerCase();
  if (!owner) return Response.json({ mode: "live", chain: "elysium", contract, tipBps: TIP_BPS });
  if (!isAddress(owner)) return Response.json({ error: "Pass a 0x address." }, { status: 400 });
  const { elyClient } = await import("@/lib/elysium");
  const { elyAsset } = await import("@/lib/elyAdapt");
  const c = elyClient();
  const head = await c.getBlockNumber();
  const from = BigInt(process.env.ORDERS_FROM_BLOCK_ELY ?? "0");
  const logs = [];
  for (let a = from; a <= head; a += 500_000n) {
    const b = a + 499_999n < head ? a + 499_999n : head;
    logs.push(...(await c.getLogs({ address: contract, event: PLACED, args: { owner: owner as Hex }, fromBlock: a, toBlock: b })));
  }
  const rows = await Promise.all(
    logs.slice(-50).map(async (l) => {
      const o = await c.readContract({ address: contract, abi: ABI, functionName: "orders", args: [l.args.id!] });
      const [tin, tout] = await Promise.all([elyAsset(o[1]), elyAsset(o[2])]);
      return { id: Number(l.args.id), tokenIn: tin.symbol, tokenOut: tout.symbol, fillsLeft: Number(o[3]), fills: Number(l.args.fills), perFill: formatUnits(o[4], tin.decimals), floor: formatUnits(o[5], tout.decimals), interval: Number(o[6]), nextAt: Number(o[7]), tx: l.transactionHash };
    }),
  );
  return Response.json({ mode: "live", chain: "elysium", contract, tipBps: TIP_BPS, orders: rows.reverse() }, { headers: { "cache-control": "no-store" } });
}

export async function GET(req: Request) {
  if ((await import("@/lib/net")).netOf(req) === "elysium") {
    try {
      return await elysium(req);
    } catch (e) {
      console.error("[api/orders/mine] elysium", redact(e));
      return Response.json({ error: "Elysium did not answer. Try again in a minute." }, { status: 502 });
    }
  }
  const contract = process.env.ORDERS_CONTRACT as Hex | undefined;
  if (!contract) return Response.json({ mode: "off", error: "Orders on the chain are not open yet." }, { status: 503 });
  const owner = (new URL(req.url).searchParams.get("owner") ?? "").toLowerCase();
  if (!owner) return Response.json({ mode: "live", contract, tipBps: TIP_BPS, tokens: TOKENS });
  if (!isAddress(owner)) return Response.json({ error: "Pass a 0x address." }, { status: 400 });
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    const c = getClient(process.env.RPC_URL);
    if (!c) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
    // a few blocks behind the head: the official node can lag the endpoint that told the head, and a range past its own
    // head is refused, which sent the query around every endpoint (90 s, 2026-11-30)
    const head = (await c.getBlockNumber()) - 5n;
    const from = BigInt(process.env.ORDERS_FROM_BLOCK ?? "0");
    const logs = [];
    // one contract's logs: the official node answers millions of blocks per query (the limiter routes it there);
    // 20k-block windows one after another took minutes (2026-11-30)
    for (let a = from; a <= head; a += 5_000_000n) {
      const b = a + 4_999_999n < head ? a + 4_999_999n : head;
      logs.push(...(await c.getLogs({ address: contract, event: PLACED, args: { owner: owner as Hex }, fromBlock: a, toBlock: b })));
    }
    const rows = await Promise.all(
      logs.slice(-50).map(async (l) => {
        const o = await c.readContract({ address: contract, abi: ABI, functionName: "orders", args: [l.args.id!] });
        const [tin, tout] = await Promise.all([tokenMeta(c, o[1]), tokenMeta(c, o[2])]);
        return {
          id: Number(l.args.id),
          tokenIn: tin.symbol,
          tokenOut: tout.symbol,
          fillsLeft: Number(o[3]),
          fills: Number(l.args.fills),
          perFill: formatUnits(o[4], tin.decimals),
          floor: formatUnits(o[5], tout.decimals),
          interval: Number(o[6]),
          nextAt: Number(o[7]),
          tx: l.transactionHash,
        };
      }),
    );
    return Response.json({ mode: "live", contract, tipBps: TIP_BPS, orders: rows.reverse() }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[api/orders/mine]", redact(e));
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
