import { received } from "@/lib/feeMarks";
import { loadSnap } from "@/lib/snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/earn/received?pair=<pair | v3 pool | v4 pool id>&days=7 → what the pool actually paid its providers over the
 * window, from hourly marks of the pool's own state, next to the rate the table quotes from the last day's volume.
 */
type Row = { pair: string; apr: number | null; kind?: string };

export async function GET(req: Request) {
  const u = new URL(req.url);
  const pair = (u.searchParams.get("pair") ?? "").trim().toLowerCase();
  const days = Math.min(30, Math.max(1, Number(u.searchParams.get("days") ?? 7) || 7));
  if (!/^0x[0-9a-f]{40}$|^0x[0-9a-f]{64}$/.test(pair)) return Response.json({ error: "Pass pair=<pair address or v4 pool id>." }, { status: 400 });
  const snap = (globalThis as unknown as { __corbelEarn?: { snap: { rows: Row[] } | null } }).__corbelEarn?.snap ?? loadSnap<{ at: number; rows: Row[] }>("earn");
  const row = snap?.rows.find((r) => r.pair.toLowerCase() === pair);
  if (!row) return Response.json({ error: "Not one of the Earn pools." }, { status: 404 });
  const r = received(pair, days);
  return Response.json({ pair, quoted: row.apr, received: r, gap: r && row.apr ? r.apr / row.apr - 1 : null });
}
