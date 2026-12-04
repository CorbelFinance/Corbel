import { redact } from "@corbel/data/chain";
import { elyPairs, elyReady } from "@/lib/elysium";
import { elyRadar } from "@/lib/elysiumDeep";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/elysium/radar → the newest pools on Elysium: listed ones with their first numbers, and pools just born on chain. */
export async function GET() {
  try {
    if (!(await elyReady())) return Response.json({ error: "Elysium reads are paused." }, { status: 503 });
    return Response.json(await elyRadar(await elyPairs()));
  } catch (e) {
    console.error("[api/elysium/radar]", redact(e));
    return Response.json({ error: "The Elysium chain did not answer. Try again in a minute." }, { status: 502 });
  }
}
