import { session } from "@/lib/auth";
import { guardWait } from "@/lib/guard";
import { receiptOf, recentBatches } from "@/lib/receipts";
import { anchorAddress } from "@/lib/anchorPost";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/receipts → the hourly receipt batches of paid requests: hour, count and Merkle root, newest first. No wallet
 * is shown. GET /api/receipts?id=<spend id> → for the signed-in wallet only, that spend's receipt: its fields, the leaf,
 * the proof and the batch root (lib/receipts says how a leaf is built and how to check it).
 */
export async function GET(req: Request) {
  const g = await guardWait(req, "portfolio");
  if ("blocked" in g) return g.blocked;
  try {
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (Number.isInteger(id) && id > 0) {
      const s = session(req);
      if (!s) return Response.json({ error: "Sign in with the wallet that paid." }, { status: 401 });
      const r = receiptOf(id, s.address);
      if (!r) return Response.json({ error: "No spend with that number on this wallet." }, { status: 404 });
      return Response.json({ ...r, wallet: anchorAddress() }, { headers: { "cache-control": "private, no-store" } });
    }
    return Response.json(
      { rule: "leaf = keccak256(utf8('corbel-receipt v1|id|wallet|kind|usd to 6 places|at ms')); pairs hashed in sorted order; one root per closed UTC hour", batches: recentBatches(48), wallet: anchorAddress() },
      { headers: { "cache-control": "public, max-age=300" } },
    );
  } finally {
    g.release();
  }
}
