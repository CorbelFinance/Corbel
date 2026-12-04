import { getClient, redact } from "@corbel/data/chain";
import { guardWait, internalRequest } from "@/lib/guard";
import { signable, type QBody } from "@/lib/rhSwap";
import { runParts } from "@/lib/splitSim";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/split?token=0x…&amount=1000&to=USDG|ETH
 * One sell against the same sell in 2, 3, 5, 8 and 12 parts, two ways for each split:
 *  - recovered: one part's output times the parts, as if the pool came all the way back between parts;
 *  - inARow:    every part sold one after another with nobody in between.
 * One quote finds the route (the best one Corbel can sign, not a split); then every split runs on that route at once,
 * each in its own simulated block from a stand-in wallet (lib/splitSim.ts), which also gives one part's output.
 * A real sell over time lands between the two. Gas per part is given so the cost of more transactions is counted.
 * Robinhood Chain. Cached 20 s per (token, amount, to).
 */
const PARTS = [1, 2, 3, 5, 8, 12];
const TTL = 20_000;

type Row = { parts: number; per: string | null; recovered: string | null; inARow: string | null; gasEach: number | null; reason: string | null };

async function handle(req: Request) {
  const u = new URL(req.url).searchParams;
  const token = (u.get("token") ?? "").trim(),
    to = (u.get("to") ?? "USDG").trim().toUpperCase() === "ETH" ? "ETH" : "USDG";
  const amount = Number(u.get("amount") ?? "");
  if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return Response.json({ error: "Give the token's address." }, { status: 400 });
  if (!(amount > 0) || !Number.isFinite(amount)) return Response.json({ error: "Type an amount above zero." }, { status: 400 });
  const key = `${token}:${amount}:${to}`.toLowerCase();
  // answered at once from the last run (up to 15 min old) while a fresh one runs; see lib/swr.ts
  let fail: Response | null = null;
  const { swr } = await import("@/lib/swr");
  const got = await swr("split", key, TTL, 15 * 60_000, async () => {
    const r = await build(token, amount, to);
    if (r instanceof Response) {
      fail = r;
      return null;
    }
    return r;
  }, { waitMs: 2_500 });
  if (got.body) return Response.json({ ...(got.body as object), age: Math.round(got.age / 1000) });
  if (got.pending) return Response.json({ pending: true }, { status: 202 });
  return fail ?? Response.json({ error: "The chain did not answer. Try again." }, { status: 502 });
}

async function build(token: string, amount: number, to: string): Promise<Response | object> {
  const client = getClient(process.env.RPC_URL);
  if (!client) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
  const mod = await import("@/app/api/quote/route");
  const qr = await mod.GET(internalRequest(`/api/quote?from=${token}&to=${to}&amount=${Number(amount.toPrecision(12))}`));
  const q = (await qr.json()) as QBody & { error?: string; impact?: number | null };
  if (!qr.ok || q.error || q.best === null) return Response.json({ error: q.error ?? "No route sells this token right now." }, { status: 400 });
  // the routes the swap can sign, best first; a split is left out (its shares are fixed for the whole amount)
  const routes = q.routes.filter((r) => signable(r) && !r.parts).sort((a, b) => (BigInt(b.amountOut!) > BigInt(a.amountOut!) ? 1 : -1));
  if (!routes.length) return Response.json({ error: "No route of this token can be signed from Corbel yet." }, { status: 400 });
  const whole = BigInt(q.amountIn);
  try {
    const rows: Row[] = await Promise.all(
      PARTS.map(async (k) => {
        const part = whole / BigInt(k);
        // the quote's routes at the size of one part; the run itself reads what arrives; the stand-in outputs only keep their order
        const qk: QBody = { ...q, amountIn: part.toString(), routes: routes.map((r, i) => ({ ...r, amountOut: String(routes.length - i) })), best: 0 };
        const run = await runParts(client, qk, k);
        return { parts: k, per: run.per, recovered: run.per ? (BigInt(run.per) * BigInt(k)).toString() : null, inARow: run.out, gasEach: run.gasEach, reason: run.reason };
      }),
    );
    return { token, amount, to, symbol: q.from.symbol, decimals: q.from.decimals, outSymbol: q.to.symbol, outDecimals: q.to.decimals, block: q.block, gasPriceWei: q.gasPriceWei ?? null, impact: q.impact ?? null, rows };
  } catch (e) {
    console.error("[api/split]", redact(e));
    return Response.json({ error: "The chain did not answer. Try again." }, { status: 502 });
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
