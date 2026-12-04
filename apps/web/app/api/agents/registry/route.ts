import { logsInWindows } from "@/lib/logWindows";
import { getClient, redact } from "@corbel/data/chain";
import { parseAbiItem, type Hex } from "viem";
import { guardWait } from "@/lib/guard";
import { MANDATES, MANDATES_ELY, MANDATES_POOL, MANDATES_V5 } from "@/lib/predict";
import { netOf } from "@/lib/net";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/agents/registry → every agent that holds a Corbel mandate on Robinhood Chain, with its record read from the
 * chain: the mandates it trades for, trades made, trades the contract refused, bond posted, bond lost to owners, and
 * whether it was ever frozen. From the mandate factories' Created events and each mandate's own events. Cached 10 min.
 */
const CREATED = parseAbiItem("event Created(address indexed mandate, address indexed owner, address indexed agent)");
const TRADED = parseAbiItem("event Traded(address indexed agent, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut, string memo)");
const VIOLATION = parseAbiItem("event Violation(address indexed agent, uint8 indexed rule, address tokenIn, address tokenOut, uint256 amountIn, uint256 slashed, uint8 strikes, string memo)");
const BONDED = parseAbiItem("event Bonded(address indexed agent, uint256 amount, uint256 total)");
const FROZEN = parseAbiItem("event Frozen(address indexed agent, uint256 seized)");
const FACTORIES = [
  { address: MANDATES.factory as Hex, from: BigInt(MANDATES.block) },
  { address: MANDATES_POOL.factory as Hex, from: BigInt(MANDATES_POOL.block) },
  { address: MANDATES_V5.factory as Hex, from: BigInt(MANDATES_V5.block) },
];
const caches = new Map<string, { at: number; body: unknown }>();

// after a failed chain read, wait 10 minutes before trying again: a retry on every visit only adds load to busy nodes
let failedAt = 0;
async function getAsVisitor(req: Request) {
  if (Date.now() - failedAt < 600_000 && !caches.size) return Response.json({ error: "The chain is busy. Try again in a few minutes." }, { status: 503 });
  // Elysium: its own mandate factory, read from Elysium
  const ely = netOf(req) === "elysium";
  const cache = caches.get(ely ? "ely" : "rh");
  if (cache && Date.now() - cache.at < 600_000) return Response.json(cache.body);
  const factories = ely ? [{ address: MANDATES_ELY.factory as Hex, from: BigInt(MANDATES_ELY.block) }] : FACTORIES;
  const g = await guardWait(req, "launches");
  if ("blocked" in g) return g.blocked;
  try {
    const c = ely ? (await import("@/lib/elysium")).elyClient() : getClient(process.env.RPC_URL);
    if (!c) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
    const head = await c.getBlockNumber();
    // the nodes refuse one log query over 10M blocks: read in windows
    const made = (await Promise.all(factories.map((f) => logsInWindows((a, b) => c.getLogs({ address: f.address, event: CREATED, fromBlock: a, toBlock: b }), f.from, head, undefined, 24)))).flat();
    const mandates = made.slice(-60).map((l) => ({ mandate: l.args.mandate!, owner: l.args.owner!, agent: l.args.agent!, from: l.blockNumber }));
    const agents = new Map<string, { agent: string; mandates: number; trades: number; refused: number; bonded: number; lost: number; frozen: number }>();
    // one windowed read for every mandate and all four events (one call per window, not four per mandate)
    const lo = mandates.reduce((x, m) => (m.from < x ? m.from : x), head);
    const all = mandates.length
      ? await logsInWindows((a, b) => c.getLogs({ address: mandates.map((m) => m.mandate), events: [TRADED, VIOLATION, BONDED, FROZEN], fromBlock: a, toBlock: b }), lo, head, undefined, 24)
      : [];
    for (const m of mandates) {
      const mine = all.filter((l) => l.address.toLowerCase() === m.mandate.toLowerCase() && l.blockNumber >= m.from);
      const tr = mine.filter((l) => l.eventName === "Traded") as unknown as { args: { agent?: string } }[];
      const vi = mine.filter((l) => l.eventName === VIOLATION.name) as unknown as { args: { agent?: string; slashed?: bigint } }[];
      const bo = mine.filter((l) => l.eventName === BONDED.name) as unknown as { args: { agent?: string; amount?: bigint } }[];
      const fr = mine.filter((l) => l.eventName === FROZEN.name) as unknown as { args: { agent?: string; seized?: bigint } }[];
      // an agent can be replaced: count each event for the agent it names, not the one the mandate started with
      const add = (agent: string) => {
        const k = agent.toLowerCase();
        const a = agents.get(k) ?? { agent: k, mandates: 0, trades: 0, refused: 0, bonded: 0, lost: 0, frozen: 0 };
        agents.set(k, a);
        return a;
      };
      add(m.agent).mandates++;
      for (const l of tr) add(l.args.agent!).trades++;
      for (const l of vi) {
        const a = add(l.args.agent!);
        a.refused++;
        a.lost += Number(l.args.slashed ?? 0n) / 1e6;
      }
      for (const l of bo) add(l.args.agent!).bonded += Number(l.args.amount ?? 0n) / 1e6;
      for (const l of fr) {
        const a = add(l.args.agent!);
        a.frozen++;
        a.lost += Number(l.args.seized ?? 0n) / 1e6;
      }
    }
    const body = { ...(ely ? { chain: "elysium" } : {}), block: head.toString(), mandates: mandates.length, agents: [...agents.values()].sort((a, b) => b.trades - a.trades) };
    caches.set(ely ? "ely" : "rh", { at: Date.now(), body });
    return Response.json(body);
  } catch (e) {
    console.error("[api/agents/registry]", redact(e));
    failedAt = Date.now();
    // the last good answer beats an error while the chain is slow
    if (cache) return Response.json(cache.body, { headers: { "x-corbel-stale": "1" } });
    return Response.json({ error: "The chain did not answer." }, { status: 502 });
  } finally {
    g.release();
  }
}

/** A visitor's read goes ahead of the background warm-ups in the RPC queue; the server's own asks stay behind. */
export async function GET(req: Request) {
  const { asRequester } = await import("@/lib/guard");
  return asRequester(req, () => getAsVisitor(req));
}
