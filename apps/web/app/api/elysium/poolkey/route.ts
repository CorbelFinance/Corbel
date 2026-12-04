import { elyPoolKey } from "@/lib/elysiumDeep";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/elysium/poolkey?id=0x… → a Uniswap v4 pool's key on Elysium (from its Initialize event): what a signed swap names. */
export async function GET(req: Request) {
  const id = (new URL(req.url).searchParams.get("id") ?? "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(id)) return Response.json({ error: "Pass a v4 pool id (0x and 64 characters)." }, { status: 400 });
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    const k = await elyPoolKey(id);
    if (!k) return Response.json({ error: "No such v4 pool on Elysium." }, { status: 404 });
    return Response.json({ id, manager: k.manager, key: k.key }, { headers: { "cache-control": "public, max-age=3600" } });
  } finally {
    g.release();
  }
}
