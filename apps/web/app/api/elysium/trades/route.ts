import { parseAddress, redact } from "@corbel/data/chain";
import { elyReady } from "@/lib/elysium";
import { elyTrades } from "@/lib/elysiumTrades";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/elysium/trades?token=0x…&hours=24 → every swap of the token's deepest Elysium pools, priced in dollars. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = parseAddress(u.searchParams.get("token") ?? "");
  const hours = Math.max(1, Math.min(168, Number(u.searchParams.get("hours") ?? "24") || 24));
  if (!token) return Response.json({ error: "Paste a token address." }, { status: 400 });
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    if (!(await elyReady())) return Response.json({ error: "Elysium reads are paused." }, { status: 503 });
    return Response.json(await elyTrades(token, hours));
  } catch (e) {
    console.error("[api/elysium/trades]", redact(e));
    return Response.json({ error: "The Elysium chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
