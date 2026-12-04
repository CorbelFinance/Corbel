import { formatUnits, parseAbiItem, type Hex } from "viem";
import { getClient, redact } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { keepSnap, loadSnap } from "@/lib/snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/orders/book: the public side of CorbelOrders on Robinhood Chain, for anyone who wants to fill.
 *  open:    the newest orders with slices left: pair, slice, floor, next slice time, and, for each, whether a slice may
 *           be filled now and what the pool pays for it (the contract's own due()), and the filler's tip for that slice;
 *  fills:   the latest Filled events (who filled, in, out, tip, block, transaction);
 *  fillers: every filler with its fills and tips.
 * Filled events are read once from the deploy block and then only from where the last read stopped (kept on disk).
 * Off until ORDERS_CONTRACT is set. Cached 30 s.
 */
const FILLED = parseAbiItem("event Filled(uint256 indexed id, address indexed filler, uint256 amountIn, uint256 amountOut, uint256 tip, uint256 fillsLeft)");
const ABI = [
  { type: "function", name: "nextId", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "orders", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "uint96" }, { type: "uint128" }, { type: "uint128" }, { type: "uint32" }, { type: "uint32" }, { type: "uint32" }, { type: "uint16" }] },
  { type: "function", name: "due", stateMutability: "view", inputs: [{ type: "uint256" }, { type: "address[]" }], outputs: [{ type: "bool" }, { type: "uint256" }] },
] as const;
const TOKENS: Record<string, { symbol: string; decimals: number }> = {
  "0x0bd7d308f8e1639fab988df18a8011f41eacad73": { symbol: "WETH", decimals: 18 },
  "0x5fc5360d0400a0fd4f2af552add042d716f1d168": { symbol: "USDG", decimals: 6 },
};
const tok = (a: string) => TOKENS[a.toLowerCase()] ?? { symbol: `${a.slice(0, 6)}…${a.slice(-4)}`, decimals: 18 };
type Fill = { id: number; filler: string; tokenIn: string; tokenOut: string; amountIn: string; amountOut: string; tip: string; block: number; tx: string };
type Scan = { at: number; to: number; fills: Fill[] };
const G = globalThis as unknown as { __corbelBook?: { at: number; body: unknown } | null; __corbelFills?: Scan; __corbelBookRun?: Promise<Response> | null };
/** blocks per log read: the filter is one contract's own events, so wide windows stay cheap */
const STEP = 200_000n;
/** time one answer may spend reading older fills; the rest is read on the next answers */
const SCAN_MS = 20_000;

export async function GET(req: Request) {
  const contract = process.env.ORDERS_CONTRACT as Hex | undefined;
  if (!contract) return Response.json({ mode: "off", error: "Orders on Robinhood Chain are not open on the site yet." });
  // the last book answers at once, whatever its age; a read older than 30 s starts the next one behind it
  if (G.__corbelBook) {
    if (Date.now() - G.__corbelBook.at > 30_000 && !G.__corbelBookRun) G.__corbelBookRun = build(contract).finally(() => (G.__corbelBookRun = null));
    return Response.json(G.__corbelBook.body);
  }
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    // one read at a time for everybody: the first scan of the fills walks the chain from the deploy block
    G.__corbelBookRun ??= build(contract).finally(() => (G.__corbelBookRun = null));
    // the first read after a start walks the fills from the deploy block: answer "being read" after 2.5 s, the page asks again
    const r = await Promise.race([G.__corbelBookRun, new Promise<null>((ok) => setTimeout(() => ok(null), 2_500))]);
    return r ? r.clone() : Response.json({ pending: true }, { status: 202 });
  } finally {
    g.release();
  }
}

async function build(contract: Hex): Promise<Response> {
  try {
    const c = getClient(process.env.RPC_URL);
    if (!c) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
    const [head, next, block] = await Promise.all([c.getBlockNumber(), c.readContract({ address: contract, abi: ABI, functionName: "nextId" }), c.getBlock()]);
    // the newest 40 orders; the ones with slices left are the book
    const ids = Array.from({ length: Math.min(40, Number(next) - 1) }, (_, i) => BigInt(Number(next) - 1 - i));
    const raw = await Promise.all(ids.map((id) => c.readContract({ address: contract, abi: ABI, functionName: "orders", args: [id] })));
    const open = await Promise.all(
      raw
        .map((o, k) => ({ id: Number(ids[k]), o }))
        .filter((x) => x.o[3] > 0n)
        .map(async ({ id, o }) => {
          const [owner, tin, tout, left, per, floor, interval, nextAt, expiry, tipBps] = o;
          const [ready, quote] = await c.readContract({ address: contract, abi: ABI, functionName: "due", args: [BigInt(id), [tin, tout]] }).catch(() => [false, 0n] as const);
          const ti = tok(tin), to = tok(tout);
          return {
            id,
            owner,
            tokenIn: ti.symbol,
            tokenOut: to.symbol,
            fillsLeft: Number(left),
            perFill: formatUnits(per, ti.decimals),
            floor: formatUnits(floor, to.decimals),
            interval,
            nextAt,
            expiry,
            due: ready,
            quote: quote ? formatUnits(quote, to.decimals) : null,
            tip: formatUnits((per * BigInt(tipBps)) / 10_000n, ti.decimals),
            tipBps,
          };
        }),
    );
    // fills: from the deploy block once, then onwards from where the last read stopped
    const scan: Scan = (G.__corbelFills ??= loadSnap<Scan>("orders-fills") ?? { at: Date.now(), to: Number(process.env.ORDERS_FROM_BLOCK ?? head) - 1, fills: [] });
    const pairOf = new Map(raw.map((o, k) => [Number(ids[k]), { tin: o[1], tout: o[2] }]));
    let changed = false,
      behind = false;
    const until = Date.now() + SCAN_MS;
    for (let a = BigInt(scan.to + 1); a <= head; a += STEP) {
      if (Date.now() > until) {
        behind = true;
        break;
      }
      const b = a + STEP - 1n < head ? a + STEP - 1n : head;
      // a chunk that does not answer stops this read; the book still answers, marked incomplete, and the next read goes on from here
      const logs = await c.getLogs({ address: contract, event: FILLED, fromBlock: a, toBlock: b }).catch(() => null);
      if (!logs) {
        behind = true;
        break;
      }
      for (const l of logs) {
        const id = Number(l.args.id);
        let pair = pairOf.get(id);
        if (!pair) {
          const o = await c.readContract({ address: contract, abi: ABI, functionName: "orders", args: [BigInt(id)] });
          pair = { tin: o[1], tout: o[2] };
          pairOf.set(id, pair);
        }
        const ti = tok(pair.tin), to = tok(pair.tout);
        scan.fills.push({ id, filler: l.args.filler!, tokenIn: ti.symbol, tokenOut: to.symbol, amountIn: formatUnits(l.args.amountIn!, ti.decimals), amountOut: formatUnits(l.args.amountOut!, to.decimals), tip: formatUnits(l.args.tip!, ti.decimals), block: Number(l.blockNumber), tx: l.transactionHash });
      }
      scan.to = Number(b);
      changed = true;
    }
    if (scan.fills.length > 2000) scan.fills = scan.fills.slice(-2000);
    if (changed) keepSnap("orders-fills", { ...scan, at: Date.now() });
    const fillers = new Map<string, { filler: string; fills: number; tips: Record<string, number>; last: number }>();
    for (const f of scan.fills) {
      const x = fillers.get(f.filler.toLowerCase()) ?? { filler: f.filler, fills: 0, tips: {}, last: 0 };
      x.fills++;
      x.tips[f.tokenIn] = (x.tips[f.tokenIn] ?? 0) + Number(f.tip);
      x.last = Math.max(x.last, f.block);
      fillers.set(f.filler.toLowerCase(), x);
    }
    const body = {
      mode: "live",
      contract,
      head: Number(head),
      now: Number(block.timestamp),
      orders: Number(next) - 1,
      fillsRead: { to: scan.to, complete: !behind },
      open,
      fills: scan.fills.slice(-30).reverse(),
      fillers: [...fillers.values()].sort((a, b) => b.fills - a.fills),
    };
    G.__corbelBook = { at: Date.now(), body };
    return Response.json(body);
  } catch (e) {
    console.error("[api/orders/book]", redact(e));
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  }
}
