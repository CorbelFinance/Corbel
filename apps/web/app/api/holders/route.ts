import { parseAddress, redact } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { holdersFast, holdersOf } from "@/lib/holdersOf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/holders?token=<address> → top holders with labels and the insider summary. One shared read per token
 * (lib/holdersOf, also used by the trust report), kept thirty minutes.
 */
async function getAsVisitor(req: Request) {
  const g = await guardWait(req, "holders", 40_000);
  if ("blocked" in g) return g.blocked;
  try {
    const a = parseAddress((new URL(req.url).searchParams.get("token") ?? "").trim());
    if (!a) return Response.json({ error: "Pass a token contract address." }, { status: 400 });
    if ((await import("@/lib/net")).netOf(req) === "elysium") {
      try {
        return Response.json(await (await import("@/lib/elyAdapt")).elyHoldersBody(a));
      } catch {
        return Response.json({ error: "The transfer log could not be read. Try again in a minute." }, { status: 502 });
      }
    }
    try {
      // memory or the last read on disk answers at once (a fresh read starts behind a disk answer)
      const hit = await holdersFast(a, 0);
      if (hit) return Response.json(hit.body);
      const p = holdersOf(a);
      const done = await Promise.race([p.then((body) => ({ body })), new Promise<null>((ok) => setTimeout(() => ok(null), 25_000))]);
      if (done) return Response.json(done.body);
      p.catch(() => undefined);
      return Response.json({ reading: true, error: "This token has a lot of transfers: its first holders read takes a few minutes. It keeps reading; this panel asks again on its own." }, { status: 202 });
    } catch (e) {
      // WETH and USDG are not read on purpose: millions of transfers and no signal in who holds a base asset
      if (String(e).includes("base asset")) return Response.json({ error: "Holders are not read for WETH and USDG: base assets with millions of transfers, where who holds them says nothing about risk.", base: true });
      console.error("[api/holders]", redact(e), String((e as Error)?.message ?? "").split(String.fromCharCode(10)).filter((l) => /Request body|Details|Version/.test(l)).map((l) => redact(l).slice(0, 400)).join(" || "));
      return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
    }
  } finally {
    g.release();
  }
}

/** A visitor's read goes ahead of the background warm-ups in the RPC queue; the server's own asks stay behind. */
export async function GET(req: Request) {
  const { asRequester } = await import("@/lib/guard");
  return asRequester(req, () => getAsVisitor(req));
}
