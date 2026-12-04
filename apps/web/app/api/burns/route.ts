import { TOKEN } from "@corbel/config";
import { getClient, redact } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { keepSnap, loadSnap } from "@/lib/snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/burns → every $CORBEL burn, read from the chain: the total supply now and how much of the billion is gone,
 * the Fee Burn contract's own counters (burns, ETH spent, coins burned, its share now, when it ends), and one row per
 * burn: the contract's (Burned events, with the record each one carried) and the team wallets' (transfers to the dead
 * or zero address). Every row links to its transaction. Shared, refreshed once a minute.
 */
const PB = "0x8e649485F2800Ec9CB8f1382C6B27c5Cb7782F98" as const;
const PB_FROM = 122_290_000n; // the block the contract was deployed in, rounded down
const BURNED = "0x54baafe9fd4d525b93ca7f726a60ef5289b576ec38efef10a4eb8c974a80c881";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const DEAD32 = `0x${"000000000000000000000000000000000000dead".padStart(64, "0")}`;
const ZERO32 = `0x${"0".repeat(64)}`;
const NAMES = ["burns", "totalEth", "totalBurned", "ends", "rate"] as const;
const PB_ABI = NAMES.map((name) => ({ type: "function", name, stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }));
const SUPPLY_ABI = [{ type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }, { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as const;
const TTL = 60_000;

export type BurnRow = { at: number; by: "contract" | "team" | "x402"; eth: number | null; coins: number; tx: string; record: string | null };
type Body = { block: string; at: number; supply: number; destroyed: number; contract: { address: string; burns: number; eth: number; coins: number; ends: number; shareBps: number }; rows: BurnRow[] };
type Log = { topics: string[]; data: string; blockNumber: string; transactionHash: string };
// the scan so far: logs and block times up to `to`; each refresh reads only the blocks after it
type Scan = { to: bigint; mine: Log[]; sent: Log[]; times: Map<string, number> };
const G = globalThis as unknown as { __corbelBurns?: { at: number; body: Body }; __corbelBurnsScan?: Scan; __corbelBurnsJob?: Promise<Body> | null; __corbelBurnsBoot?: boolean };
// the last answer and the scan are kept on disk: after a restart the page answers at once and only new blocks are read
type Snap = { at: number; body: Body; scan: { to: string; mine: Log[]; sent: Log[]; times: [string, number][] } };
if (!G.__corbelBurnsBoot) {
  G.__corbelBurnsBoot = true;
  const s = loadSnap<Snap>("burns");
  if (s?.body && s.scan) {
    G.__corbelBurns = { at: 0, body: s.body };
    G.__corbelBurnsScan = { to: BigInt(s.scan.to), mine: s.scan.mine, sent: s.scan.sent, times: new Map(s.scan.times) };
  }
}
// a long range in pieces, each tried twice: one request over millions of blocks was refused by the nodes
const STEP = 400_000n;
async function logsChunked(get: (p: object) => Promise<Log[]>, base: object, from: bigint, to: bigint): Promise<Log[]> {
  const out: Log[] = [];
  for (let a = from; a <= to; a += STEP) {
    const z = a + STEP - 1n < to ? a + STEP - 1n : to;
    const q = { ...base, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${z.toString(16)}` };
    out.push(...(await get(q).catch(() => new Promise<void>((ok) => setTimeout(ok, 800)).then(() => get(q)))));
  }
  return out;
}
const units = (v: bigint) => Number(v / 10n ** 12n) / 1e6;
const STEP_MAX = 1_200_000n;
let behind = false;

async function read(): Promise<Body> {
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("no client");
  const head = await client.getBlockNumber();
  const token = TOKEN.contract as `0x${string}`;
  const [supply, dead, ...pb] = (await Promise.all([
    client.readContract({ address: token, abi: SUPPLY_ABI, functionName: "totalSupply" }),
    client.readContract({ address: token, abi: SUPPLY_ABI, functionName: "balanceOf", args: ["0x000000000000000000000000000000000000dEaD"] }),
    ...NAMES.map((functionName) => client.readContract({ address: PB, abi: PB_ABI, functionName } as never)),
  ])) as bigint[];
  const team = new Set((process.env.TEAM_WALLETS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
  const logs = (async (params: object) => (await client.request({ method: "eth_getLogs", params: [params] } as never)) as Log[]);
  const prev = G.__corbelBurnsScan;
  const from = prev ? prev.to + 1n : PB_FROM;
  // at most 1.2M blocks per read: a scan from the start is done in steps that each fit the time cap and keep their progress
  const end = from + STEP_MAX - 1n < head ? from + STEP_MAX - 1n : head;
  const [newMine, newSent] = prev && prev.to >= head ? [[], []] : await Promise.all([
    logsChunked(logs, { address: PB, topics: [BURNED] }, from, end),
    // one query per wallet and per destination: the node refuses OR-lists of topics over a long range
    Promise.all([...team].flatMap((w) => [DEAD32, ZERO32].map((d) => logsChunked(logs, { address: token, topics: [TRANSFER, `0x${w.slice(2).padStart(64, "0")}`, d] }, from, end)))).then((r) => r.flat()),
  ]);
  const mine = [...(prev?.mine ?? []), ...newMine], sent = [...(prev?.sent ?? []), ...newSent];
  const times = new Map(prev?.times ?? []);
  await Promise.all([...new Set([...newMine, ...newSent].map((l) => l.blockNumber))].filter((b) => !times.has(b)).map(async (b) => {
    const blk = await client.getBlock({ blockNumber: BigInt(b) });
    times.set(b, Number(blk.timestamp) * 1000);
  }));
  G.__corbelBurnsScan = { to: end > (prev?.to ?? 0n) ? end : prev!.to, mine, sent, times };
  behind = end < head;
  const rows: BurnRow[] = [
    ...mine.map((l) => ({ at: times.get(l.blockNumber)!, by: "contract" as const, eth: Number(BigInt(`0x${l.data.slice(2, 66)}`)) / 1e18, coins: units(BigInt(`0x${l.data.slice(66, 130)}`)), tx: l.transactionHash, record: l.topics[2] ?? null })),
    ...sent.map((l) => ({ at: times.get(l.blockNumber)!, by: "team" as const, eth: null, coins: units(BigInt(l.data)), tx: l.transactionHash, record: null })),
    // half of the net x402 revenue, bought on the market and burned by the wallet that receives the payments (lib/x402Burn)
    ...(await import("@/lib/x402Burn").then((m) => m.x402BurnRows()).catch(() => [])),
  ].sort((a, b) => b.at - a.at);
  return {
    block: (end < head ? end : head).toString(),
    at: Date.now(),
    supply: units(supply!),
    destroyed: 1e9 - units(supply!) + units(dead!),
    contract: { address: PB, burns: Number(pb[0]), eth: Number(pb[1]) / 1e18, coins: units(pb[2]!), ends: Number(pb[3]), shareBps: Number(pb[4]) },
    rows,
  };
}

// one refresh at a time; it stores the result for everyone
function refresh(): Promise<Body> {
  // one quiet retry: the first read after a restart sometimes loses its connection
  // a read that hangs is dropped after 2 minutes: one hung request held the job for good and the page froze (2026-12-01)
  const capped = () =>
    Promise.race([read(), new Promise<never>((_, no) => setTimeout(() => no(new Error("burns read timed out")), 120_000))]);
  G.__corbelBurnsJob ??= capped()
    .catch(() => new Promise<void>((ok) => setTimeout(ok, 1_500)).then(capped))
    .then((body) => {
      G.__corbelBurns = { at: Date.now(), body };
      const sc = G.__corbelBurnsScan;
      if (sc) keepSnap<Snap>("burns", { at: body.at, body, scan: { to: sc.to.toString(), mine: sc.mine, sent: sc.sent, times: [...sc.times] } });
      return body;
    })
    .finally(() => {
      G.__corbelBurnsJob = null;
      // not at the head yet: take the next step now instead of waiting for a visitor
      if (behind) setTimeout(() => refresh().catch((e) => console.error("[api/burns]", redact(e))), 500);
    });
  return G.__corbelBurnsJob;
}

export async function GET(req: Request) {
  const c = G.__corbelBurns;
  if (c && Date.now() - c.at < TTL) return Response.json(c.body);
  // older than a minute: answer with it at once and refresh behind it, so nobody waits on the chain
  if (c) {
    refresh().catch((e) => console.error("[api/burns]", redact(e)));
    return Response.json(c.body);
  }
  const g = await guardWait(req, "wallet");
  if ("blocked" in g) return g.blocked;
  try {
    return Response.json(await refresh());
  } catch (e) {
    console.error("[api/burns]", redact(e));
    if (G.__corbelBurns) return Response.json({ ...G.__corbelBurns.body, stale: true });
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
