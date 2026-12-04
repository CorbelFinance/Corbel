import { NATIVE, RH, assetMeta, getClient, parseAddress, quote, redact, toRaw } from "@corbel/data/chain";
import { ensureV4, v4PoolsBetween } from "@/lib/v4extra";
import { guardWait } from "@/lib/guard";
import { award } from "@/lib/points";
import { netOf } from "@/lib/net";
import { elyQuoteBody } from "@/lib/elyAdapt";
import { ELYSIUM } from "@/lib/elysium";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/quote?from=ETH|WETH|USDG|0x…&to=…&amount=1.5
 * Every candidate route (direct and through ETH or USDG) is executed in an eth_call simulation at the
 * latest block. Read-only. Cached 10 s per (from, to, amount).
 */
type Address = `0x${string}`;
const NAMED: Record<string, Address> = { ETH: NATIVE, WETH: RH.WETH as Address, USDG: RH.USDG as Address };
const cache = new Map<string, { at: number; body: unknown }>();
const TTL = 10_000;
/** how old a quote a visitor may be shown at once while the next one is read */
const STALE_MS = 3 * 60_000;
const refreshing = new Set<string>();

const asset = (v: string | null): Address | null => {
  if (!v) return null;
  const up = v.trim().toUpperCase();
  const n = Object.hasOwn(NAMED, up) ? NAMED[up] : undefined;
  return n ?? parseAddress(v.trim());
};

async function handle(req: Request) {
  const u = new URL(req.url).searchParams;
  if (netOf(req) === "elysium") {
    const pick = (v: string | null) => {
      const up = (v ?? "").trim().toUpperCase();
      if (up === "ETH" || up === "HYPE") return NATIVE as string;
      if (up === "WETH" || up === "WHYPE") return ELYSIUM.wrapped;
      if (up === "USDG" || up === "USDC") return "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65";
      return parseAddress((v ?? "").trim());
    };
    const f = pick(u.get("from")), t = pick(u.get("to")), a = (u.get("amount") ?? "").trim();
    if (!f || !t) return Response.json({ error: "Pick both sides: HYPE or a token address." }, { status: 400 });
    if (!/^\d{1,30}(\.\d{1,30})?$/.test(a) || Number(a) <= 0) return Response.json({ error: "Type an amount above zero." }, { status: 400 });
    try {
      const body = await elyQuoteBody(f, t, a);
      return Response.json(body, { status: "error" in body ? 400 : 200 });
    } catch (e) {
      console.error("[api/quote] elysium", redact(e));
      return Response.json({ error: "Elysium did not answer. Try again in a minute." }, { status: 502 });
    }
  }
  const from = asset(u.get("from"));
  const to = asset(u.get("to"));
  const amount = (u.get("amount") ?? "").trim();
  if (!from || !to) return Response.json({ error: "Pick both sides: ETH, WETH, USDG or a token address." }, { status: 400 });
  if (from.toLowerCase() === to.toLowerCase()) return Response.json({ error: "Both sides are the same asset." }, { status: 400 });
  if (amount.length > 61 || !/^\d{1,30}(\.\d{1,30})?$/.test(amount) || Number(amount) <= 0) return Response.json({ error: "Type an amount above zero." }, { status: 400 });

  const key = `${from}:${to}:${amount}`.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Response.json(hit.body);

  const client = getClient(process.env.RPC_URL);
  if (!client) return Response.json({ error: "Chain reads are paused. Try again later." }, { status: 503 });
  try {
    // a token whose v4 pool predates the index: find that pool first (once, then kept)
    await Promise.race([Promise.all([from, to].filter((x) => !Object.values(NAMED).includes(x)).map((x) => ensureV4(client, x))), new Promise((r) => setTimeout(r, 15_000))]);
    const meta = await assetMeta(client, from);
    const raw = toRaw(amount, meta.decimals);
    const body = await quote(client, from, to, raw, { v4PoolsBetween });
    if (cache.size > 300) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), body });
    return Response.json(body);
  } catch (e) {
    console.error("[api/quote]", redact(e));
    return Response.json({ error: "Could not read one of the tokens, or the chain did not answer." }, { status: 502 });
  }
}

/** Rate limit and concurrency cap first (lib/guard.ts), then the handler. */
async function getAsVisitor(req: Request) {
  // an answer already in memory costs nothing: no rate, no slot (several panels ask for the same ETH price at once)
  const u = new URL(req.url).searchParams;
  const f = asset(u.get("from")), t = asset(u.get("to"));
  if (f && t && netOf(req) !== "elysium") {
    const key = `${f}:${t}:${(u.get("amount") ?? "").trim()}`.toLowerCase();
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return Response.json(hit.body);
    // a visitor gets a quote up to three minutes old at once (its block is in the answer) while a fresh one runs behind it;
    // the swap plan and other server reads come in as internal requests and always get a fresh one
    if (hit && Date.now() - hit.at < STALE_MS && !(await import("@/lib/guard")).isInternal(req)) {
      if (!refreshing.has(key)) {
        refreshing.add(key);
        void handle(req)
          .catch(() => null)
          .finally(() => refreshing.delete(key));
      }
      // the age tells the page how old this answer is, so it shows it and asks again at once
      return Response.json({ ...(hit.body as object), age: Math.round((Date.now() - hit.at) / 1000) });
    }
  }
  const g = await guardWait(req, "quote", 40_000);
  if ("blocked" in g) return g.blocked;
  try {
    const res = await handle(req);
    // only a quote the visitor asked for earns (ask=1): prices that panels read on their own never do (2026-12-01)
    if (res.ok && new URL(req.url).searchParams.get("ask") === "1") award(req, "quote");
    return res;
  } finally {
    g.release();
  }
}

/** A visitor's read goes ahead of the background warm-ups in the RPC queue; the server's own asks stay behind. */
export async function GET(req: Request) {
  const { asRequester } = await import("@/lib/guard");
  return asRequester(req, () => getAsVisitor(req));
}
