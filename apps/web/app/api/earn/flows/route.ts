import { RH, getClient, redact } from "@corbel/data/chain";
import { decodeAbiParameters, encodeAbiParameters, keccak256, type Address, type Hex } from "viem";
import { asRequester, internalRequest } from "@/lib/guard";
import { loadSnap } from "@/lib/snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/earn/flows?pair=<V2 pair | v4 pool id> → liquidity added and pulled in one Earn pool over the last 7 days
 * (roadmap "Liquidity in and out"). A V2 pair from its own Mint and Burn events: the exact amounts, valued as both
 * sides (twice the base side, the pair always mints and burns at its price). A v4 pool from the pool manager's
 * ModifyLiquidity events for its id: each change of liquidity turned into amounts at the pool's price now, so it says
 * "valued at today's price". Trading never counts here, only deposits and withdrawals.
 */
const MINT = "0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f";
const BURN = "0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496";
const MODIFY = "0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec";
/** about 7 days at the chain's ~9.5 blocks a second, a little over so the week is whole */
const WEEK_BLOCKS = 5_800_000n;
// v3 pools: Mint(address sender, address indexed owner, int24 indexed, int24 indexed, uint128 amount, uint256, uint256)
// and Burn(address indexed owner, int24 indexed, int24 indexed, uint128 amount, uint256, uint256)
const MINT3 = "0x7a53080ba414158be7ec69b987b5fb7d07dee101fe85488f0853ae16239d0bde";
const BURN3 = "0x0c396cd989a39f4459b5fa1aed6a9a8dcdbc45908acfd67e028cd568da98982c";
const TTL = 10 * 60_000;
const EXTSLOAD = [{ type: "function", name: "extsload", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "bytes32" }] }] as const;

type Row = { pair: string; base: string; baseIs0?: boolean; tokenDec?: number; kind?: "v2" | "v3" | "v4"; baseUsd?: number; price: number | null };
type Log3 = { topics: string[]; data: Hex };
type Flows = { pair: string; kind: string; added: number; pulled: number; adds: number; pulls: number; days: number; priced: "exact" | "today"; at: number };
const cache = new Map<string, { at: number; body: Flows }>();

const sqrtAt = (tick: number) => Math.sqrt(1.0001 ** tick);

export async function GET(req: Request) {
  const pair = (new URL(req.url).searchParams.get("pair") ?? "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$|^0x[0-9a-f]{64}$/.test(pair)) return Response.json({ error: "Pass pair=<pair address or v4 pool id>." }, { status: 400 });
  const hit = cache.get(pair);
  if (hit) {
    // the last answer at once; an older one is read again in the background, so no visitor waits for the chain
    if (Date.now() - hit.at >= TTL && !inflight.has(pair)) inflight.set(pair, read(internalRequest("/api/earn/flows"), pair).catch(() => Response.json({})).finally(() => inflight.delete(pair)));
    return Response.json(hit.body);
  }
  const running = inflight.get(pair);
  if (running) return (await running).clone();
  const p = read(req, pair).finally(() => inflight.delete(pair));
  inflight.set(pair, p);
  return (await p).clone();
}

const inflight = new Map<string, Promise<Response>>();

async function read(req: Request, pair: string): Promise<Response> {
  // the live list in memory first (fresher than the copy on disk), the disk copy after a restart
  const snap = (globalThis as unknown as { __corbelEarn?: { snap: { rows: Row[] } | null } }).__corbelEarn?.snap ?? loadSnap<{ at: number; rows: Row[] }>("earn");
  const row = snap?.rows.find((r) => r.pair.toLowerCase() === pair);
  if (!row) return Response.json({ error: "Not one of the Earn pools." }, { status: 404 });
  const client = getClient(process.env.RPC_URL);
  if (!client) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
  try {
    const body = await asRequester(req, async () => {
      const head = (await client.getBlockNumber()) - 5n; // the official node can lag the head another node reported
      const from = head - WEEK_BLOCKS;
      const baseDec = row.base.toUpperCase() === "USDG" ? 6 : 18;
      const baseUsd = row.baseUsd ?? (row.base.toUpperCase() === "USDG" ? 1 : 0);
      let added = 0, pulled = 0, adds = 0, pulls = 0;
      if (row.kind === "v4") {
        const logs = (await client.request({ method: "eth_getLogs", params: [{ address: RH.V4_POOL_MANAGER, topics: [MODIFY, pair], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${head.toString(16)}` }] } as never)) as { data: Hex }[];
        // the pool's price now: slot0 of pools[id] in the pool manager (low 160 bits = sqrtPriceX96)
        const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [pair as Hex, 6n]));
        const w = await client.readContract({ address: RH.V4_POOL_MANAGER as Address, abi: EXTSLOAD, functionName: "extsload", args: [slot] });
        const sp = Number(BigInt(w) & ((1n << 160n) - 1n)) / 2 ** 96;
        if (!(sp > 0)) throw new Error("no price");
        const tokenDec = row.tokenDec ?? 18;
        const baseIs0 = row.baseIs0 ?? false;
        const dec0 = baseIs0 ? baseDec : tokenDec, dec1 = baseIs0 ? tokenDec : baseDec;
        for (const l of logs) {
          const [tl, tu, delta] = decodeAbiParameters([{ type: "int24" }, { type: "int24" }, { type: "int256" }, { type: "bytes32" }], l.data);
          const L = Math.abs(Number(delta as bigint));
          if (!L) continue;
          const a = sqrtAt(Number(tl)), b = sqrtAt(Number(tu));
          const amt0 = sp <= a ? L * (1 / a - 1 / b) : sp >= b ? 0 : L * (1 / sp - 1 / b);
          const amt1 = sp <= a ? 0 : sp >= b ? L * (b - a) : L * (sp - a);
          // raw amounts to the base: price of currency0 in currency1 is sp^2 (raw units)
          const inBaseRaw = baseIs0 ? amt0 + amt1 / (sp * sp) : amt1 + amt0 * sp * sp;
          const usd = (inBaseRaw / 10 ** (baseIs0 ? dec0 : dec1)) * baseUsd;
          if ((delta as bigint) > 0n) (added += usd), adds++;
          else (pulled += usd), pulls++;
        }
        return { pair, kind: "v4", added, pulled, adds, pulls, days: 7, priced: "today" as const, at: Date.now() };
      }
      if (row.kind === "v3") {
        // v3 events carry both amounts exactly: the base side is exact, the token side is valued at today's price.
        // A busy pool has more events in a week than the node returns at once, so a refused range is split in halves.
        const span = async (topic: string, a: bigint, b: bigint, depth = 0): Promise<Log3[]> => {
          try {
            return (await client.request({ method: "eth_getLogs", params: [{ address: pair, topics: [topic], fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }] } as never)) as Log3[];
          } catch (e) {
            if (depth >= 5 || b - a < 2n) throw e;
            const m = (a + b) / 2n;
            return [...(await span(topic, a, m, depth + 1)), ...(await span(topic, m + 1n, b, depth + 1))];
          }
        };
        const tokenDec = row.tokenDec ?? 18;
        const baseIs0 = row.baseIs0 ?? false;
        const price = row.price ?? 0;
        const value = (a0: bigint, a1: bigint) => {
          const base = Number(baseIs0 ? a0 : a1) / 10 ** baseDec, token = Number(baseIs0 ? a1 : a0) / 10 ** tokenDec;
          return base * baseUsd + token * price;
        };
        for (const l of await span(MINT3, from, head)) {
          const [, amount, a0, a1] = decodeAbiParameters([{ type: "address" }, { type: "uint128" }, { type: "uint256" }, { type: "uint256" }], l.data);
          if (!amount) continue;
          added += value(a0 as bigint, a1 as bigint);
          adds++;
        }
        for (const l of await span(BURN3, from, head)) {
          const [amount, a0, a1] = decodeAbiParameters([{ type: "uint128" }, { type: "uint256" }, { type: "uint256" }], l.data);
          // a burn of zero only settles fees into the position: nothing left the pool
          if (!amount) continue;
          pulled += value(a0 as bigint, a1 as bigint);
          pulls++;
        }
        return { pair, kind: "v3", added, pulled, adds, pulls, days: 7, priced: "today" as const, at: Date.now() };
      }
      // one topic per query: the node answers a wide range for one contract only with a single value per position
      const read = (topic: string) => client.request({ method: "eth_getLogs", params: [{ address: pair, topics: [topic], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${head.toString(16)}` }] } as never) as Promise<{ topics: string[]; data: Hex }[]>;
      const logs = [...(await read(MINT)), ...(await read(BURN))];
      for (const l of logs) {
        const [a0, a1] = decodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], l.data);
        const base = Number((row.baseIs0 ?? false) ? (a0 as bigint) : (a1 as bigint)) / 10 ** baseDec;
        const usd = 2 * base * baseUsd;
        if (l.topics[0] === MINT) (added += usd), adds++;
        else (pulled += usd), pulls++;
      }
      return { pair, kind: "v2", added, pulled, adds, pulls, days: 7, priced: "exact" as const, at: Date.now() };
    });
    cache.set(pair, { at: Date.now(), body });
    return Response.json(body);
  } catch (e) {
    console.error("[api/earn/flows]", redact(e));
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  }
}
