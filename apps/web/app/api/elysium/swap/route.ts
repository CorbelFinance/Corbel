import { parseAddress, redact } from "@corbel/data/chain";
import { elyReady } from "@/lib/elysium";
import { elySwapPlan } from "@/lib/elysiumSwap";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/elysium/swap?token=0x…&side=buy|sell&amount=1&slippage=0.01&wallet=0x… → the calls the wallet signs, in
 * order (approve, Permit2, the swap), with the quote and the minimum out. The swap is run first as a call from that
 * wallet. Nothing is sent from here.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = parseAddress(u.searchParams.get("token") ?? ""), wallet = parseAddress(u.searchParams.get("wallet") ?? "");
  const side = u.searchParams.get("side") === "sell" ? "sell" : "buy";
  const amount = Number(u.searchParams.get("amount") ?? "0");
  const slippage = Math.min(0.2, Math.max(0.001, Number(u.searchParams.get("slippage") ?? "0.01") || 0.01));
  if (!token || !wallet) return Response.json({ error: "A token and a wallet are needed." }, { status: 400 });
  if (!(amount > 0 && amount < 1e15)) return Response.json({ error: "Enter an amount above zero." }, { status: 400 });
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    if (!(await elyReady())) return Response.json({ error: "Elysium reads are paused." }, { status: 503 });
    return Response.json(await elySwapPlan(token, side, amount, slippage, wallet));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/No Uniswap v4 pool|did not quote/.test(msg)) return Response.json({ error: msg }, { status: 404 });
    console.error("[api/elysium/swap]", redact(e));
    return Response.json({ error: "The Elysium chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
