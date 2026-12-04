import { guardWait } from "@/lib/guard";
import { availReady, gpus, isAvailable, models, providerOn, providerChatModels } from "@/lib/compute";
import { MEDIA } from "@/lib/media";
import { RP_MODELS, hostedOn } from "@/lib/hostedMedia";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/compute?what=models → every AI model with its list price per 1M tokens, plus picture, film and sound models that open later.
 * GET /api/compute?what=gpus → GPU types with hourly rates.
 * Served from a cache that refreshes behind the answer; 202 while the first read is out.
 */
export async function GET(req: Request) {
  const g = await guardWait(req, "assets");
  if ("blocked" in g) return g.blocked;
  try {
    const u = new URL(req.url).searchParams;
    const what = u.get("what");
    const cache = { headers: { "cache-control": "public, max-age=60" } };
    if (what === "models") {
      // right after a restart the list of models our provider runs is not read yet: wait for it rather than answer "0 open"
      await availReady();
      const m = models();
      const on = providerOn();
      // an answer without that list is never cached, so a browser does not keep a zero
      // models only our provider lists (not in the market catalogue) join as open rows, so every model we run is shown
      const known = new Set(m?.rows.map((r) => r.id.toLowerCase().replace(/\./g, "-").replace(/^[a-z0-9-]+\//, "")) ?? []);
      const extra = providerChatModels()
        .filter((c) => !known.has(c.id.toLowerCase().replace(/\./g, "-").replace(/^[a-z0-9-]+\//, "")))
        .map((c) => ({ id: c.id, name: c.name, maker: c.maker, ctx: c.ctx, pin: c.pin, pout: c.pout, pimg: null, in: ["text"], out: ["text"], created: 0, about: "", kind: c.kind, avail: true }));
      // pictures, video and voice from the GPU host: open rows priced per result (the price shown is the default run's)
      const media = hostedOn()
        ? RP_MODELS.map((r) => ({ id: r.id, name: r.label, maker: r.maker, ctx: 0, pin: 0, pout: 0, pimg: Math.round(r.most(Object.fromEntries(r.options.map((o) => [o.id, o.default])), 200) * 1e4) / 1e4, in: ["text"], out: [r.kind], created: 0, about: r.line, kind: r.kind, avail: true }))
        : [];
      return m ? Response.json({ at: m.at, provider: on, rows: [...m.rows.map((r) => ({ ...r, avail: isAvailable(r.id) })), ...extra, ...media, ...MEDIA.map((r) => ({ ...r, avail: false }))] }, on ? cache : { headers: { "cache-control": "no-store" } }) : Response.json({ warming: true }, { status: 202 });
    }
    if (what === "gpus") {
      const x = gpus();
      return x ? Response.json({ at: x.at, rows: x.rows }, cache) : Response.json({ warming: true }, { status: 202 });
    }
    return Response.json({ error: "Ask for models or gpus." }, { status: 400 });
  } finally {
    g.release();
  }
}
