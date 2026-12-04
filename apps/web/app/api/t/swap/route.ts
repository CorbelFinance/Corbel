import { getClient, RH } from "@corbel/data/chain";
import { sameOrigin } from "@/lib/auth";
import { guardWait } from "@/lib/guard";
import { RH_UR } from "@/lib/rhSwap";
import { countSwap } from "@/lib/stats";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/t/swap {tx} → 204. The swap screen reports a swap it sent; it is counted only when the chain shows a mined
 * transaction to one of the two routers the swap screen uses, from the last hour. Done or reverted is read from the
 * receipt, never taken from the browser. Kept without the hash or the wallet (lib/stats). Same origin only.
 */
const ROUTERS: Record<string, "v2" | "v4"> = { [RH_UR.toLowerCase()]: "v4", [String(RH.V2_ROUTER).toLowerCase()]: "v2" };

export async function POST(req: Request) {
  const g = await guardWait(req, "track");
  if ("blocked" in g) return g.blocked;
  try {
    if (!sameOrigin(req)) return new Response(null, { status: 204 });
    const b = (await req.json().catch(() => null)) as { tx?: unknown } | null;
    const tx = String(b?.tx ?? "").toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(tx)) return new Response(null, { status: 204 });
    const c = getClient(process.env.RPC_URL);
    const r = c ? await c.getTransactionReceipt({ hash: tx as `0x${string}` }).catch(() => null) : null;
    const venue = r ? ROUTERS[(r.to ?? "").toLowerCase()] : undefined;
    if (!r || !c || !venue) return new Response(null, { status: 204 });
    const blk = await c.getBlock({ blockNumber: r.blockNumber }).catch(() => null);
    if (!blk || Date.now() / 1000 - Number(blk.timestamp) > 3600) return new Response(null, { status: 204 });
    countSwap(tx, venue, r.status === "success");
  } catch {
    // a bad report is dropped
  } finally {
    g.release();
  }
  return new Response(null, { status: 204 });
}
