import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MAKER_DOMAINS } from "@/lib/makerLogos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/maker-logo?m=anthropic → the AI maker's own icon (its site's icon), fetched once on the server and kept on
 * disk. Only makers in this list; anything else is 404 and the page shows a monogram instead.
 */
const DOMAINS = MAKER_DOMAINS;
const DIR = process.env.CORBEL_DB ? join(dirname(resolve(/*turbopackIgnore: true*/ process.env.CORBEL_DB)), "logos") : resolve(/*turbopackIgnore: true*/ process.cwd(), "..", "..", "data", "logos");
const missing = new Map<string, number>();

export async function GET(req: Request) {
  const m = (new URL(req.url).searchParams.get("m") ?? "").toLowerCase();
  const domain = DOMAINS[m];
  if (!domain) return new Response(null, { status: 404 });
  const file = join(DIR, `maker-${m}.png`);
  const headers = { "content-type": "image/png", "cache-control": "public, max-age=604800, immutable" };
  if (existsSync(file)) return new Response(readFileSync(file), { headers });
  if (Date.now() - (missing.get(m) ?? 0) < 3600_000) return new Response(null, { status: 404 });
  try {
    const r = await fetch(`https://www.google.com/s2/favicons?domain=${domain}&sz=128`, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(12_000) });
    const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    // a real PNG at least 24 px wide, not the 16 px generic globe (a flat icon can be a small file)
    if (!buf || buf.length < 100 || buf.subarray(0, 4).toString("hex") !== "89504e47" || buf.readUInt32BE(16) < 24) throw new Error("no icon");
    mkdirSync(DIR, { recursive: true });
    writeFileSync(file, buf);
    return new Response(buf, { headers });
  } catch {
    missing.set(m, Date.now());
    return new Response(null, { status: 404 });
  }
}
