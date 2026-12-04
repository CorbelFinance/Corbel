import { getClient, parseAddress, redact } from "@corbel/data/chain";
import { guardWait, internalRequest } from "@/lib/guard";
import { rhSwapPlan, type QBody } from "@/lib/rhSwap";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/swap/plan?from=&to=&amount=&slippage=0.01&wallet=0x…
 * Quotes again at the latest block and returns the calls the wallet signs for the best signable route, already run as
 * if signed (lib/rhSwap.ts). Robinhood Chain; Elysium has /api/elysium/swap.
 */
async function handle(req: Request) {
  const u = new URL(req.url).searchParams;
  const wallet = parseAddress((u.get("wallet") ?? "").trim());
  const slippage = Math.min(0.5, Math.max(0.0005, Number(u.get("slippage") ?? 0.01) || 0.01));
  if (!wallet) return Response.json({ error: "Connect a wallet first." }, { status: 400 });
  const client = getClient(process.env.RPC_URL);
  if (!client) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
  const qs = new URLSearchParams({ from: u.get("from") ?? "", to: u.get("to") ?? "", amount: u.get("amount") ?? "" });
  const mod = await import("@/app/api/quote/route");
  const qr = await mod.GET(internalRequest(`/api/quote?${qs}`));
  const q = (await qr.json()) as QBody & { error?: string };
  if (!qr.ok || q.error) return Response.json({ error: q.error ?? "No quote." }, { status: qr.status === 200 ? 400 : qr.status });
  try {
    const plan = await rhSwapPlan(client, q, slippage, wallet);
    return Response.json({ quote: q, plan });
  } catch (e) {
    const m = (e as Error).message;
    if (/^No route/.test(m)) return Response.json({ quote: q, error: m }, { status: 400 });
    console.error("[api/swap/plan]", redact(e));
    return Response.json({ error: "The chain did not answer while planning the swap. Try again." }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const { asRequester } = await import("@/lib/guard");
  return asRequester(req, async () => {
    const g = await guardWait(req, "quote", 30_000);
    if ("blocked" in g) return g.blocked;
    try {
      return await handle(req);
    } finally {
      g.release();
    }
  });
}
