import { guardWait } from "@/lib/guard";
import { paperBoard } from "@/lib/paperBoard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/paperhands → the public Paper hands board: every scanned wallet, most left on the table first. */
export async function GET(req: Request) {
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    return Response.json({ ...paperBoard(20), at: Date.now() }, { headers: { "cache-control": "no-store" } });
  } finally {
    g.release();
  }
}
