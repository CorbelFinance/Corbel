import { elyPulse, elyTokens } from "@/lib/elysium";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/elysium/tokens → every token traded on Elysium with price, liquidity, 24h volume and venues, plus HYPE in dollars and gas. Shared, two minutes. */
export async function GET(req: Request) {
  const g = await guardWait(req, "radar");
  if ("blocked" in g) return g.blocked;
  try {
    const t = await elyTokens();
    const p = await elyPulse();
    // image addresses stay on the server: the page asks /api/logo, which serves them from this site
    return Response.json({ chain: "Elysium", at: t.at, hype: p.hype, gasGwei: p.gasGwei, rows: t.rows.map(({ image: _i, ...r }) => (void _i, r)) });
  } finally {
    g.release();
  }
}
