import { parseAddress, redact } from "@corbel/data/chain";
import { elyPairsOf, elyReady } from "@/lib/elysium";
import { elyQuotes } from "@/lib/elysiumDeep";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/elysium/quote?token=0x…&side=buy|sell&amount=1 → what one swap returns on each pool of the token, best
 * first. buy: `amount` of the pool's other side (HYPE, WHYPE or a stable) in; sell: `amount` of the token in.
 * Each quote is the swap itself run as an eth_call at the latest block, so taxes and fees are included.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = parseAddress(u.searchParams.get("token") ?? "");
  const side = u.searchParams.get("side") === "sell" ? "sell" : "buy";
  const amount = Number(u.searchParams.get("amount") ?? "1");
  if (!token) return Response.json({ error: "Paste a token address." }, { status: 400 });
  if (!(amount > 0 && amount < 1e15)) return Response.json({ error: "Enter an amount above zero." }, { status: 400 });
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    if (!(await elyReady())) return Response.json({ error: "Elysium reads are paused." }, { status: 503 });
    const pairs = await elyPairsOf(token);
    if (!pairs.length) return Response.json({ error: "No pool for this token on Elysium." }, { status: 404 });
    return Response.json({ token: token.toLowerCase(), side, amount, at: Date.now(), quotes: ((await elyQuotes(token, pairs, side, amount)) as { url?: unknown }[]).map(({ url: _u, ...q }) => (void _u, q)) });
  } catch (e) {
    console.error("[api/elysium/quote]", redact(e));
    return Response.json({ error: "The Elysium chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
