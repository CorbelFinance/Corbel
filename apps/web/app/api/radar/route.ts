import { indexStatus, poolsSince, recentPools } from "@corbel/indexer";
import { guardWait } from "@/lib/guard";
import { launchpadOf } from "@corbel/config";
import { blocksPerSecond } from "@/lib/blockRate";
import { award } from "@/lib/points";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * New pools on Robinhood Chain, newest first: GET /api/radar?kind=v2|v4&before=<block>&limit=<n>.
 * Reads the local index; the block rate that turns heights into hours is measured from the chain (lib/blockRate).
 */

async function handle(req: Request) {
  const u = new URL(req.url).searchParams;
  if ((await import("@/lib/net")).netOf(req) === "elysium") {
    const { elyRadarBody } = await import("@/lib/elyAdapt");
    const b = Number(u.get("before") ?? "");
    return Response.json(await elyRadarBody(u.get("kind"), Number.isFinite(b) && b > 0 ? b : null, Number(u.get("limit") ?? 50) || 50), { headers: { "cache-control": "no-store" } });
  }
  const kind = u.get("kind");
  const before = Number(u.get("before") ?? "");
  const limit = Number(u.get("limit") ?? 50);
  const status = indexStatus();
  if (!status) return Response.json({ error: "The index is not available yet." }, { status: 503 });
  const rows = recentPools({
    kind: kind === "v2" || kind === "v3" || kind === "v4" ? kind : undefined,
    before: Number.isFinite(before) && before > 0 ? before : undefined,
    limit: Number.isFinite(limit) ? limit : 50,
  });
  const head = status.high;
  const bps = await blocksPerSecond();
  const day = head ? poolsSince(head - Math.round(bps * 86_400)) : null;
  return Response.json(
    { head, bps, low: status.low, pools: status.pools, last24h: day ? Object.fromEntries(day.map((r) => [r.kind, r.n])) : null, rows: rows?.map(({ pad, hook, ...r }) => ({ ...r, launchpad: launchpadOf(pad, hook) })) ?? null },
    { headers: { "cache-control": "no-store" } },
  );
}

/** Rate limit and concurrency cap first (lib/guard.ts), then the handler. */
export async function GET(req: Request) {
  const g = await guardWait(req, "radar");
  if ("blocked" in g) return g.blocked;
  try {
    const res = await handle(req);
    // a point for opening the radar, not for the page refreshing itself every minute (auto=1)
    if (res.ok && new URL(req.url).searchParams.get("auto") !== "1") award(req, "radar");
    return res;
  } finally {
    g.release();
  }
}
