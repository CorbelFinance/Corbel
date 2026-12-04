import { TOKEN } from "@corbel/config";
import { getClient, redact } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { keepSnap, loadSnap } from "@/lib/snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/locks → every $CORBEL lock on HoodLock, read from the chain: one row per lock (who locked, how much, when it
 * unlocks, whether it was taken out, the transaction that made it) and what the locker holds now. Shared, refreshed once
 * a minute; a read that hangs is dropped after 2 minutes so the next one can start.
 */
const LOCKER = TOKEN.locker as `0x${string}`;
const FROM = 119_000_000n; // before the first $CORBEL lock
const LOCKED = "0x1cb39d6ecc8f823fa6183785ee795ddcb2873e92effbff9b9a377ef761035676"; // (id, owner, token) indexed; amount, unlock
const TTL = 60_000;
const LOCKS_ABI = [
  {
    type: "function",
    name: "locks",
    stateMutability: "view",
    inputs: [{ type: "uint256" }],
    outputs: [{ type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bool" }],
  },
] as const;
const BAL_ABI = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as const;

export type LockRow = { id: number; owner: string; team: boolean; coins: number; unlocks: number; withdrawn: boolean; tx: string; at: number };
type Body = { block: string; at: number; locker: string; held: number; rows: LockRow[] };
type Log = { topics: string[]; data: string; blockNumber: string; transactionHash: string };
const G = globalThis as unknown as { __corbelLocks?: { at: number; body: Body }; __corbelLocksJob?: Promise<Body> | null; __corbelLocksBoot?: boolean };
if (!G.__corbelLocksBoot) {
  G.__corbelLocksBoot = true;
  const s = loadSnap<Body>("locks");
  if (s?.rows) G.__corbelLocks = { at: 0, body: s };
}
const units = (v: bigint) => Number(v / 10n ** 12n) / 1e6;

async function read(): Promise<Body> {
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("no client");
  const head = await client.getBlockNumber();
  const token = `0x${TOKEN.contract.slice(2).toLowerCase().padStart(64, "0")}`;
  // one contract and one value per topic: the node answers this over the whole range
  const logs = (await client.request({
    method: "eth_getLogs",
    params: [{ address: LOCKER, topics: [LOCKED, null, null, token], fromBlock: `0x${FROM.toString(16)}`, toBlock: `0x${head.toString(16)}` }],
  } as never)) as Log[];
  const team = new Set((process.env.TEAM_WALLETS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
  const [held, rows] = await Promise.all([
    client.readContract({ address: TOKEN.contract as `0x${string}`, abi: BAL_ABI, functionName: "balanceOf", args: [LOCKER] }),
    Promise.all(
      logs.map(async (l): Promise<LockRow> => {
        const id = BigInt(l.topics[1]!);
        const [owner, , amount, unlock, withdrawn] = await client.readContract({ address: LOCKER, abi: LOCKS_ABI, functionName: "locks", args: [id] });
        const blk = await client.getBlock({ blockNumber: BigInt(l.blockNumber) });
        return {
          id: Number(id),
          owner: owner.toLowerCase(),
          team: team.has(owner.toLowerCase()),
          coins: units(amount),
          unlocks: Number(unlock) * 1000,
          withdrawn,
          tx: l.transactionHash,
          at: Number(blk.timestamp) * 1000,
        };
      }),
    ),
  ]);
  return { block: head.toString(), at: Date.now(), locker: LOCKER, held: units(held), rows: rows.sort((a, b) => Number(a.withdrawn) - Number(b.withdrawn) || a.unlocks - b.unlocks) }; // taken out last
}

function refresh(): Promise<Body> {
  const capped = () => Promise.race([read(), new Promise<never>((_, no) => setTimeout(() => no(new Error("locks read timed out")), 120_000))]);
  G.__corbelLocksJob ??= capped()
    .catch(() => new Promise<void>((ok) => setTimeout(ok, 1_500)).then(capped))
    .then((body) => {
      G.__corbelLocks = { at: Date.now(), body };
      keepSnap<Body>("locks", body);
      return body;
    })
    .finally(() => (G.__corbelLocksJob = null));
  return G.__corbelLocksJob;
}

export async function GET(req: Request) {
  const c = G.__corbelLocks;
  if (c && Date.now() - c.at < TTL) return Response.json(c.body);
  if (c) {
    refresh().catch((e) => console.error("[api/locks]", redact(e)));
    return Response.json(c.body);
  }
  const g = await guardWait(req, "wallet");
  if ("blocked" in g) return g.blocked;
  try {
    return Response.json(await refresh());
  } catch (e) {
    console.error("[api/locks]", redact(e));
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
