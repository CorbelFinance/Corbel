import { parseAddress } from "@corbel/data/chain";
import { stockCandidates } from "@corbel/indexer";
import { guardWait } from "@/lib/guard";
import { candlesOf } from "@/lib/candleStore";
import { keepWeek, usdKey, weekRead } from "@/lib/stockCandles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/spark?tokens=<a>,<b>,… (up to 40) → { [token]: closes } — the last seven days of hourly closes per token,
 * ending at the current hour (an hour with no swap carries the last close),
 * from the stored candles (no chain reads), for the little week lines in tables. One request per table, kept for
 * ten minutes per token on the server, so a long list never fans out into one request per row. The tokens asked for
 * join the server's one background loop that keeps their week of candles full (lib/stockCandles).
 */
const KEEP_MS = 10 * 60_000;
const cache = new Map<string, { at: number; c: number[] }>();
/** Only stock tokens join the background candle loop: a request cannot make the server read arbitrary addresses. */
let stockSet: { at: number; s: Set<string> } | null = null;
const isStock = (t: string) => {
  if (!stockSet || Date.now() - stockSet.at > 10 * 60_000)
    stockSet = {
      at: Date.now(),
      s: new Set((stockCandidates(400) ?? []).map((c) => c.address.toLowerCase())),
    };
  return stockSet.s.has(t);
};

export async function GET(req: Request) {
  const g = await guardWait(req, "stocks");
  if ("blocked" in g) return g.blocked;
  try {
    const u = new URL(req.url);
    const list = (u.searchParams.get("tokens") ?? "")
      .split(",")
      .map((x) => parseAddress(x.trim()))
      .filter((x) => !!x)
      .map((x) => String(x))
      .slice(0, 40);
    const now = Date.now();
    const before = Math.floor(now / 1000);
    const out: Record<string, number[]> = {};
    for (const t of list) {
      const k = t.toLowerCase();
      let hit = cache.get(k);
      if (!hit || now - hit.at > KEEP_MS) {
        // the dollar series the keeper writes: one unit for the whole week, whatever pool each swap went through
        const bars = candlesOf(usdKey(k), 3600, before, 7).filter((b) => b.c > 0);
        // carried at the last close up to the current hour, so the last point is now and one step is one hour
        const c = bars.map((b) => b.c);
        const nowH = Math.floor(before / 3600) * 3600;
        for (
          let t = (bars[bars.length - 1]?.t ?? nowH) + 3600;
          bars.length && t <= nowH && c.length < 400;
          t += 3600
        )
          c.push(c[c.length - 1]!);
        c.splice(0, Math.max(0, c.length - 169));
        hit = { at: now, c };
        cache.set(k, hit);
        if (cache.size > 2000) cache.delete(cache.keys().next().value!);
      }
      out[k] = hit.c;
    }
    keepWeek(list.filter((t) => isStock(t.toLowerCase())));
    // the tokens whose week was read whole: only for them a move over an hour, a day or a week is stated
    (out as Record<string, unknown>)._full = list.map((t) => t.toLowerCase()).filter(weekRead);
    return Response.json(out, { headers: { "Cache-Control": "public, max-age=300" } });
  } finally {
    g.release();
  }
}
