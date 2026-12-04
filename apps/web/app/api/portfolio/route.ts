import { parseAddress } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { portfolioOf, portfolioWarm } from "@/lib/portfolio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/portfolio?address=0x… → balances, tokens received inside the index window (Transfer logs),
 * spot values in ETH. Read-only. Cached 60 s per address; one scan per address at a time.
 */
async function handle(req: Request) {
  const address = parseAddress((new URL(req.url).searchParams.get("address") ?? "").trim());
  if (!address) return Response.json({ error: "Paste a 0x address." }, { status: 400 });
  if ((await import("@/lib/net")).netOf(req) === "elysium") {
    try {
      return Response.json(await (await import("@/lib/elyAdapt")).elyPortfolioBody(address));
    } catch {
      return Response.json({ error: "Elysium did not answer. Try again in a minute." }, { status: 502 });
    }
  }
  const r = await portfolioOf(address);
  return "body" in r ? Response.json(r.body) : Response.json({ error: r.error }, { status: r.status });
}

/** Rate limit and concurrency cap first (lib/guard.ts), then the handler. */
async function getAsVisitor(req: Request) {
  // the same address already cached or scanning: join it, no slot needed (several blocks of one page ask at once)
  const a = parseAddress((new URL(req.url).searchParams.get("address") ?? "").trim());
  if (a && portfolioWarm(a) && !(req.headers.get("cookie") ?? "").includes("corbel_net=elysium")) return handle(req);
  const g = await guardWait(req, "portfolio", 40_000);
  if ("blocked" in g) return g.blocked;
  try {
    return await handle(req);
  } finally {
    g.release();
  }
}

/** A visitor's read goes ahead of the background warm-ups in the RPC queue; the server's own asks stay behind. */
export async function GET(req: Request) {
  const { asRequester } = await import("@/lib/guard");
  return asRequester(req, () => getAsVisitor(req));
}
