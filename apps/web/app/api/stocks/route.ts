import { guardWait } from "@/lib/guard";
import { TTL, keepWarm, refresh, state } from "@/lib/stockDesk";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/stocks → issuer stock tokens with a simulated one-token price in USDG, plus lookalikes that copy the name
 * but not the issuer code. One shared snapshot (lib/stockDesk), refreshed in the background at most every 3 minutes.
 */
async function handle() {
  keepWarm();
  const fresh = state.snap && Date.now() - state.snap.at < TTL;
  if (!fresh) {
    const p = refresh();
    if (!state.snap) await Promise.race([p, new Promise((r) => setTimeout(r, 25_000))]);
  }
  if (state.snap) return Response.json({ ...state.snap, stale: !fresh });
  if (state.err) return Response.json({ error: state.err }, { status: 503 });
  return Response.json({ warming: true }, { status: 202 });
}

/** Rate limit and concurrency cap first (lib/guard.ts), then the handler. */
export async function GET(req: Request) {
  if ((await import("@/lib/net")).netOf(req) === "elysium") return Response.json({ chain: "elysium", rows: [], lookalikes: [] });
  const g = await guardWait(req, "stocks");
  if ("blocked" in g) return g.blocked;
  try {
    return await handle();
  } finally {
    g.release();
  }
}
