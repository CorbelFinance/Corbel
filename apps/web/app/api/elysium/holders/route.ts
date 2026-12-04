import { parseAddress, redact } from "@corbel/data/chain";
import { elyPairsOf, elyReady } from "@/lib/elysium";
import { elyHolders } from "@/lib/elysiumDeep";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/elysium/holders?token=0x… → who holds the token, rebuilt from its whole transfer log; pools and burns named. */
export async function GET(req: Request) {
  const token = parseAddress(new URL(req.url).searchParams.get("token") ?? "");
  if (!token) return Response.json({ error: "Paste a token address." }, { status: 400 });
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    if (!(await elyReady())) return Response.json({ error: "Elysium reads are paused." }, { status: 503 });
    const pools = (await elyPairsOf(token)).map((p) => p.pairAddress).filter((p) => p.length === 42);
    return Response.json(await elyHolders(token, pools));
  } catch (e) {
    console.error("[api/elysium/holders]", redact(e));
    return Response.json({ error: "The transfer log could not be read. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
