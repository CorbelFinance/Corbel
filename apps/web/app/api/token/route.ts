import { bgEvery } from "@/lib/role";
import { asBackground, buildReport, getClient, parseAddress, redact } from "@corbel/data/chain";
import { inSlot, slots } from "@/lib/reportSlots";
import { countCheck, saveVerdict } from "@/lib/stats";
import { creatorRecord, launchCreator, launchTx, launcherHistory, poolLauncher, sameTicker, searchTicker, v4PoolsFor } from "@corbel/indexer";
import { asRequester, guard, guardWait, isInternal } from "@/lib/guard";
import { award } from "@/lib/points";
import { holdersBrief, holdersOf } from "@/lib/holdersOf";
import { byToken, dsTokens } from "@/lib/pairs";
import { netOf } from "@/lib/net";
import { followSnap, keepSnap, loadSnap } from "@/lib/snapshot";
import { follows } from "@/lib/role";
import { elyTokens, elyToken } from "@/lib/elysium";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Trust checks for one token: GET /api/token?q=<address | ticker>.
 * Address → full report (contract reads + buy/sell simulation via eth_call). Ticker → candidates from
 * the local index. Read-only. Cached per address for 60 s.
 */
/** An older report is still served at once (and read again behind it) for this long: nobody waits on a known token. */
const STALE = 6 * 60 * 60_000;
// reports are kept on disk too: after a restart (every release) a known token answers at once instead of a cold read
type TokenSnap = { at: number; rows: [string, { at: number; body: unknown }][] };
const G = globalThis as unknown as { __corbelTokenCache?: Map<string, { at: number; body: unknown }> };
const cache = (G.__corbelTokenCache ??= new Map((loadSnap<TokenSnap>("token-reports")?.rows ?? []).filter(([, v]) => Date.now() - v.at < STALE)));
let savedAt = 0;
function saveReports() {
  if (follows()) return;
  if (Date.now() - savedAt < 60_000) return;
  savedAt = Date.now();
  keepSnap<TokenSnap>("token-reports", { at: Date.now(), rows: [...cache.entries()].filter(([, v]) => Date.now() - v.at < STALE).slice(-300) });
}
const TTL = bgEvery(60_000);
const MAX = 500;
const inflight = new Map<string, Promise<unknown>>();
void import("@/lib/memWatch").then(({ memSizer, memRelief }) => {
  memSizer("tokenReports", () => cache.size);
  memSizer("tokenInflight", () => inflight.size);
  memRelief("tokenReports", () => {
    for (const k of [...cache.keys()].slice(0, Math.max(0, cache.size - 50))) cache.delete(k);
  });
});

type ElyCheck = { id: string; result: "pass" | "warn" | "fail" | "unknown"; reason: string };
type ElySimRow = { venue: string; kind: string; buyTax: number | null; sellTax: number | null; roundTrip: number | null; reason: string | null };
type ElyFull = { address: string; block: string; name: string | null; symbol: string | null; liquidity: number; pools: { pair: string }[]; checks: ElyCheck[]; sim: ElySimRow[] };
type R = "pass" | "warn" | "fail" | "unknown";

/** Elysium, in the same shape as a Robinhood Chain report: its checks mapped onto the seven the page shows. */
async function elyReport(q: string) {
  const address = parseAddress(q);
  if (!address) {
    const s = q.replace(/^\$/, "").toLowerCase();
    const rows = (await elyTokens()).rows.filter((r) => r.symbol.toLowerCase() === s || r.symbol.toLowerCase().startsWith(s)).slice(0, 8);
    return Response.json({ candidates: rows.map((r) => ({ address: r.address, symbol: r.symbol, name: r.name, first_block: 0, pools: r.pairs })) });
  }
  const d = (await elyToken(address)) as unknown as ElyFull & { error?: string };
  if (d.error) return Response.json({ error: d.error }, { status: 404 });
  const by = (id: string) => d.checks.find((c) => c.id === id);
  const ok = d.sim.filter((r) => r.roundTrip !== null);
  const best = [...ok].sort((a, b) => (a.roundTrip ?? 1) - (b.roundTrip ?? 1))[0];
  const sell = by("sell");
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const src = { from: "Elysium chain", block: d.block, at: Date.now(), partial: false };
  const worst = (...r: (R | undefined)[]): R => (r.includes("fail") ? "fail" : r.includes("warn") ? "warn" : r.every((x) => x === "pass") ? "pass" : "unknown");
  const same = (await elyTokens()).rows.filter((r) => d.symbol && r.symbol.toLowerCase() === d.symbol.toLowerCase() && r.address !== d.address);
  const rt = best?.roundTrip ?? null;
  const tax = best && best.buyTax !== null && best.sellTax !== null ? Math.max(best.buyTax, best.sellTax) : null;
  const checks = [
    { id: "honeypot", name: "Honeypot", result: sell?.result ?? "unknown", reason: sell?.reason ?? "No pool to simulate against.", source: src },
    rt !== null
      ? { id: "exit", name: "Exit now", result: (rt < 0.05 ? "pass" : rt < 0.2 ? "warn" : "fail") as R, reason: `A small buy and an immediate sell on ${best!.venue} lose ${pct(rt)}, pool fees and price impact included.`, metric: `${pct(1 - rt)} back`, value: { share: 1 - rt }, source: src }
      : { id: "exit", name: "Exit now", result: "unknown" as R, reason: "No pool paid out a test sell.", source: src },
    tax !== null
      ? { id: "tax", name: "Buy / sell tax", result: (tax <= 0.01 ? "pass" : tax <= 0.1 ? "warn" : "fail") as R, reason: `Buy tax ${pct(best!.buyTax!)}, sell tax ${pct(best!.sellTax!)}, measured in the simulation.`, metric: `${pct(best!.buyTax!)} / ${pct(best!.sellTax!)}`, source: src }
      : { id: "tax", name: "Buy / sell tax", result: "unknown" as R, reason: "Needs a successful simulated buy.", source: src },
    { id: "owner", name: "Owner rights", result: worst(by("owner")?.result, by("levers")?.result, by("proxy")?.result), reason: [by("owner")?.reason, by("levers")?.reason, by("proxy")?.reason].filter(Boolean).join(" "), source: src },
    { id: "liquidity", name: "Liquidity", result: by("liquidity")?.result ?? "unknown", reason: `${by("liquidity")?.reason ?? ""} ${by("age")?.reason ?? ""}`.trim(), metric: `$${Math.round(d.liquidity).toLocaleString("en-US")}`, value: { usd: d.liquidity }, source: src },
    { id: "ticker", name: "Same ticker", result: (same.length ? "warn" : "pass") as R, reason: same.length ? `${same.length} other traded token${same.length === 1 ? "" : "s"} on Elysium use the ticker ${d.symbol}: ${same.slice(0, 3).map((r) => r.address).join(", ")}.` : `No other traded token on Elysium uses the ticker ${d.symbol ?? "?"}.`, source: src },
    { id: "creator", name: "Creator", result: "unknown" as R, reason: "The creator's history is read on Robinhood Chain only; on Elysium it is not read yet.", source: { ...src, partial: true } },
  ];
  return Response.json({ token: d.address, example: false, chain: "elysium", checks, meta: { symbol: d.symbol, name: d.name, venue: best?.venue ?? null, pool: d.pools[0]?.pair ?? null, block: d.block, ms: 0 }, market: { liquidity: d.liquidity } });
}

/** A visitor's whole answer, the wait for a free slot included, stays under the 100 s request cut-off with room for
 *  the holders read. */
const BUDGET_MS = 80_000;

async function handle(req: Request, t0 = Date.now()) {
  if (netOf(req) === "elysium") {
    const q0 = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 200);
    const q1 = q0.match(/0x[0-9a-fA-F]{40}/)?.[0] ?? q0;
    if (!q1) return Response.json({ error: "Type a ticker, or paste a contract address." }, { status: 400 });
    try {
      return await elyReport(q1);
    } catch (e) {
      console.error("[api/token] elysium", redact(e));
      return Response.json({ error: "Elysium did not answer. Try again in a minute." }, { status: 502 });
    }
  }
  const raw = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 200);
  // a sentence ("is NVDA safe to buy"): take the address in it, or the word that looks like a ticker
  const STOP = new Set(["is", "it", "safe", "to", "buy", "check", "the", "a", "token", "coin", "scam", "rug", "can", "i", "sell", "should", "this", "what", "about", "0x…", "0x..."]);
  const q = raw.match(/0x[0-9a-fA-F]{40}/)?.[0] ?? (raw.includes(" ") ? (raw.split(/\s+/).map((w) => w.replace(/[?!.,]/g, "")).find((w) => w && !STOP.has(w.toLowerCase()) && /^\$?[A-Za-z0-9._-]{2,20}$/.test(w)) ?? "") : raw);
  if (!q || q.length > 64) return Response.json({ error: "Type a ticker such as NVDA, or paste a contract address." }, { status: 400 });

  const address = parseAddress(q);
  if (!address) {
    if (!/^\$?[A-Za-z0-9._-]{1,20}$/.test(q)) return Response.json({ error: "That is neither an address nor a ticker." }, { status: 400 });
    const hits = searchTicker(q);
    if (hits === null) return Response.json({ error: "Ticker search needs the index, which is not running here yet. Paste the contract address." }, { status: 503 });
    return Response.json({ candidates: hits });
  }

  const key = address.toLowerCase();
  // which tokens get checked: contract and symbol only, never who asked; the server's own warm-up runs are not counted
  if (!isInternal(req) && new URL(req.url).searchParams.get("auto") !== "1") countCheck(address, (cache.get(key)?.body as { meta?: { symbol?: string | null } } | undefined)?.meta?.symbol);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Response.json(await withHolders(address, hit.body));
  const client0 = getClient(process.env.RPC_URL);
  if (hit && client0 && Date.now() - hit.at < STALE) {
    if (!inflight.has(key) && slots.busy < 2) {
      const p = inSlot(() => asBackground(() => buildReport(client0, address, q, { v4PoolsFor, launcherHistory, sameTicker, poolLauncher, launchCreator, creatorRecord, launchTx })));
      inflight.set(key, p);
      p.then((body) => {
        if (cache.size >= MAX) cache.delete(cache.keys().next().value!);
        cache.set(key, { at: Date.now(), body });
        saveReports();
      })
        .catch((e) => console.error("[api/token]", redact(e)))
        .finally(() => inflight.delete(key));
    }
    return Response.json(await withHolders(address, hit.body));
  }

  const client = getClient(process.env.RPC_URL);
  if (!client)
    return Response.json({ error: "Chain reads are paused. Try again later." }, { status: 503 });

  try {
    let p = inflight.get(key);
    if (!p) {
      // a visitor's check goes ahead of the warm-ups in the RPC queue; the server's own asks wait behind visitors
      const run = inSlot(() => asRequester(req, () => buildReport(client, address, q, { v4PoolsFor, launcherHistory, sameTicker, poolLauncher, launchCreator, creatorRecord, launchTx })));
      p = run;
      inflight.set(key, run);
      // a check that outlives the answer still lands in the cache, so the next ask gets it at once
      run.then((body) => {
        if (cache.size >= MAX) cache.delete(cache.keys().next().value!);
        cache.set(key, { at: Date.now(), body });
        saveReports();
      })
        .catch(() => undefined)
        .finally(() => inflight.get(key) === run && inflight.delete(key));
    }
    // answer inside the 100 s cut-off: past BUDGET the visitor is told to come back while the check keeps running
    const body = await Promise.race([p, new Promise<"slow">((ok) => setTimeout(() => ok("slow"), Math.max(10_000, BUDGET_MS - (Date.now() - t0))))]);
    if (body === "slow") return Response.json({ error: "The chain is slow right now. The check keeps running: open it again in a minute.", pending: true }, { status: 503, headers: { "retry-after": "60" } });
    // the day's first result per token, for the accuracy study (token-level, nothing about who asked)
    const b = body as { checks?: { id: string; result: string }[]; meta?: { block?: string } };
    if (b.checks) saveVerdict(address, b.meta?.block, b.checks);
    return Response.json(await withHolders(address, body));
  } catch (e) {
    inflight.delete(key);
    console.error("[api/token]", redact(e));
    const m = (e as Error).message;
    const msg = m === "not-robinhood-chain" ? "RPC is not on Robinhood Chain. Refusing to read." : m === "token-read-failed" ? "The chain did not answer while reading this token, so nothing is judged. Try again in a minute." : "The chain did not answer. Try again in a minute.";
    return Response.json({ error: msg }, { status: 502 });
  }
}

/**
 * Who holds it, for the score's Holders part: waits up to six seconds for a full holders read; when it is slower
 * the report goes out without it (the score re-weights) and the read finishes into the cache for the next ask.
 */
/**
 * Roadmap "Tax that changed": the tax verdict of this token at the blocks of its earlier sealed checks (the ledger),
 * oldest first, so a page can say when it moved. Cheap: one local read.
 */
async function taxTrail(address: string) {
  try {
    const { proofsFor } = await import("@/lib/ledger");
    return proofsFor(address)
      .filter((v) => typeof v.results.tax === "string")
      .map((v) => ({ block: v.block, day: v.day, result: v.results.tax! }))
      .reverse();
  } catch {
    return [];
  }
}

async function withHolders(address: `0x${string}`, body: unknown) {
  const b = body as { holders?: unknown; market?: unknown; taxTrail?: unknown };
  b.taxTrail = await taxTrail(address);
  // the market line and the holders are added when they are at hand; a visitor never waits on them more than 0.3 s
  // (WETH's holders are never read: waiting 6 s on them made every terminal open slow, 2026-11-29). What arrives later
  // is written into the cached report and goes out with the next answer.
  const quick = <T,>(p: Promise<T>) => Promise.race([p, new Promise<undefined>((ok) => setTimeout(ok, 300))]);
  if (!b.market) {
    const read = dsTokens([address])
      .then((p) => byToken(p).get(address.toLowerCase()) ?? null)
      .then((m) => (m && !b.market ? (b.market = { liquidity: m.liquidity }) : null))
      .catch(() => null);
    await quick(read);
  }
  if (b.holders) return body;
  const read = holdersOf(address)
    .then(holdersBrief)
    .then((h) => (h && !b.holders ? (b.holders = h) : null))
    .catch(() => null);
  await quick(read);
  return body;
}

/** Our own token is the one people check most: its report is kept warm (read in the background every 4 minutes). */
const WARM = globalThis as unknown as { __corbelOwnWarm?: ReturnType<typeof setInterval> };
function warmOwn() {
  const own = parseAddress(process.env.CORBEL_TOKEN ?? "");
  if (WARM.__corbelOwnWarm || !own) return;
  if (follows()) {
    const s = followSnap<TokenSnap>("token-reports");
    for (const [k, v] of s?.rows ?? []) if ((cache.get(k)?.at ?? 0) < v.at) cache.set(k, v);
    return;
  }
  const run = () => {
    const client = getClient(process.env.RPC_URL);
    const key = own.toLowerCase();
    if (!client || inflight.has(key)) return;
    const p = inSlot(() => asBackground(() => buildReport(client, own, own, { v4PoolsFor, launcherHistory, sameTicker, poolLauncher, launchCreator, creatorRecord, launchTx })));
    inflight.set(key, p);
    p.then((body) => (cache.set(key, { at: Date.now(), body }), saveReports()))
      .catch((e) => console.error("[api/token] warm", redact(e)))
      .finally(() => inflight.delete(key));
  };
  WARM.__corbelOwnWarm = setInterval(run, bgEvery(4 * 60_000));
  WARM.__corbelOwnWarm.unref?.();
  run();
}

/** Rate limit and concurrency cap first (lib/guard.ts), then the handler. */
export async function GET(req: Request) {
  warmOwn();
  const t0 = Date.now();
  // a report already in memory goes out without waiting for a slot: slow fresh checks used to hold all six slots and
  // made even cached answers wait 40 s
  const addr = parseAddress((new URL(req.url).searchParams.get("q") ?? "").match(/0x[0-9a-fA-F]{40}/)?.[0] ?? "");
  const held = netOf(req) !== "elysium" && addr ? cache.get(addr.toLowerCase()) : undefined;
  const g = held && Date.now() - held.at < STALE ? guard(req, "token", { noSlot: true }) : await guardWait(req, "token", 40_000);
  if ("blocked" in g) return g.blocked;
  try {
    const res = await handle(req, t0);
    // a board refreshing its own rows passes auto=1 and earns nothing (2026-12-01)
    if (res.ok && new URL(req.url).searchParams.get("auto") !== "1") award(req, "check");
    return res;
  } finally {
    g.release();
  }
}
