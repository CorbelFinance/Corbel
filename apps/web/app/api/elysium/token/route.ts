import { redact } from "@corbel/data/chain";
import { elyToken } from "@/lib/elysium";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/elysium/token?address=0x… → one Elysium token: its contract read from the chain, its pools, the checks. */
const cache = new Map<string, { at: number; body: unknown }>();
export async function GET(req: Request) {
  const a = (new URL(req.url).searchParams.get("address") ?? "").trim().toLowerCase();
  const hit = cache.get(a);
  if (hit && Date.now() - hit.at < 60_000) return Response.json(hit.body);
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    const body = await elyToken(a);
    if (cache.size > 300) cache.delete(cache.keys().next().value!);
    cache.set(a, { at: Date.now(), body });
    return Response.json(body);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/Paste|paused/.test(msg)) return Response.json({ error: msg }, { status: 400 });
    console.error("[api/elysium/token]", redact(e));
    return Response.json({ error: "The Elysium chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
