/**
 * Elysium in Robinhood Chain's shapes: each function answers one of the app's own APIs from Elysium, field for field,
 * so a tool page works on either network without knowing which one it reads. HYPE stands where ETH stands
 * (the native coin, address 0x0), WHYPE where WETH stands.
 */
import { parseAbi, type Address } from "viem";
import { ELYSIUM, elyClient, elyPairsOf, elyTokens } from "./elysium";
import { elyQuotes } from "./elysiumDeep";

const NATIVE = "0x0000000000000000000000000000000000000000";
const META = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);
const metaCache = new Map<string, { address: `0x${string}`; symbol: string; decimals: number }>();

export async function elyAsset(a: string) {
  const k = a.toLowerCase();
  if (k === NATIVE) return { address: NATIVE as `0x${string}`, symbol: "HYPE", decimals: 18 };
  const hit = metaCache.get(k);
  if (hit) return hit;
  const c = elyClient();
  const [symbol, decimals] = await Promise.all([
    c.readContract({ address: k as Address, abi: META, functionName: "symbol" }).catch(() => "?"),
    c.readContract({ address: k as Address, abi: META, functionName: "decimals" }).catch(() => 18),
  ]);
  const m = { address: k as `0x${string}`, symbol: String(symbol), decimals: Number(decimals) };
  metaCache.set(k, m);
  return m;
}

/** /api/trending on Elysium: the busiest tokens, same row fields the Terminal and the strip read. */
export async function elyTrendingBody() {
  const t = await elyTokens();
  const head = Number(await elyClient().getBlockNumber().catch(() => 0n));
  const rows = t.rows.map((r) => ({
    token: r.address,
    symbol: r.symbol,
    name: r.name,
    kind: "elysium",
    base: "HYPE",
    swaps: r.buys + r.sells,
    takers: 0,
    buys: r.buys,
    volume: r.volume,
    launcher: null,
    age: r.created ? Math.max(0, Date.now() - r.created) : 0,
    price: r.price,
    change: r.change,
    liquidity: r.liquidity,
    created: r.created ?? null,
    image: false,
    pad: null,
    doubt: null,
  }));
  return { chain: "elysium", at: t.at, head, from: head, rows, stocks: [], swaps: rows.reduce((s, r) => s + r.swaps, 0), failed: 0, ms: 0, wash: [], stale: false };
}

const toRawStr = (human: number, dec: number) => {
  if (!(human > 0)) return "0";
  const [i, f = ""] = human.toFixed(Math.min(dec, 18)).split(".");
  return BigInt(`${i}${f.padEnd(dec, "0").slice(0, dec)}`).toString();
};

/** Elysium's main dollar (USDC); the app's "USDG" stands for it on Elysium. */
export const ELY_USDC = "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65";

type QB = { error?: string; from: { address: `0x${string}`; symbol: string; decimals: number }; to: { address: `0x${string}`; symbol: string; decimals: number }; amountIn: string; block: string; routes: { hops: { venue: string; pool: string; from: string; to: string; fee: null; hooked: boolean; label?: string }[]; amountOut: string | null; gas: number | null; ok: boolean; reason: string | null }[]; best: number | null; gasPriceWei: string };

async function elyViaHype(from: string, to: string, amount: string) {
  const a = (await elyQuoteBody(from, NATIVE, amount)) as QB;
  if (a.error) return a;
  const ab = a.best !== null ? a.routes[a.best]! : null;
  if (!ab?.amountOut) return { error: "No pool takes the first leg through HYPE right now." };
  const mid = Number(BigInt(ab.amountOut)) / 1e18;
  const b = (await elyQuoteBody(NATIVE, to, String(mid))) as QB;
  if (b.error) return b;
  const bb = b.best !== null ? b.routes[b.best]! : null;
  const route = { hops: [...ab.hops.map((h) => ({ ...h, to: NATIVE })), ...(bb ? bb.hops.map((h) => ({ ...h, from: NATIVE })) : [])], amountOut: bb?.amountOut ?? null, gas: (ab.gas ?? 0) + (bb?.gas ?? 0) || null, ok: !!bb?.ok, reason: bb ? bb.reason : "No pool takes the second leg right now." };
  return { chain: "elysium", from: a.from, to: b.to, amountIn: a.amountIn, block: b.block, routes: [route], best: route.ok ? 0 : null, impact: null, gasPriceWei: b.gasPriceWei, ms: 0 };
}

/**
 * /api/quote on Elysium: one side is HYPE (or WHYPE), the other a token; every pool of the token quoted by running
 * the swap itself at the latest block. Returned as QuoteResult so the quote page reads it unchanged.
 */
export async function elyQuoteBody(fromIn: string, toIn: string, amount: string) {
  const from = fromIn.toLowerCase(), to = toIn.toLowerCase();
  const hype = (a: string) => a === NATIVE || a === ELYSIUM.wrapped;
  // token to dollars or dollars to token: two legs through HYPE, each the best pool at the latest block
  if (!hype(from) && !hype(to) && (from === ELY_USDC || to === ELY_USDC)) return elyViaHype(from, to, amount);
  if (hype(from) === hype(to)) return { error: "On Elysium a swap goes between HYPE and a token. Pick HYPE on one side." };
  const side: "buy" | "sell" = hype(from) ? "buy" : "sell";
  const token = side === "buy" ? to : from;
  const pairs = await elyPairsOf(token);
  if (!pairs.length) return { error: "No pool for this token on Elysium." };
  const [fa, ta, block, gas] = await Promise.all([elyAsset(from), elyAsset(to), elyClient().getBlockNumber(), elyClient().getGasPrice().catch(() => 0n)]);
  const t0 = Date.now();
  const q = (await elyQuotes(token, pairs, side, Number(amount))) as { pool: string; venue: string; with: string; other: string; out: number | null; gas?: number | null; error: string | null }[];
  const outDec = ta.decimals;
  const routes = q.map((r) => ({
    hops: [{ venue: /v4|launchpad|pump/i.test(r.venue) ? "v4" : "v2", pool: r.pool, from: fa.address, to: ta.address, fee: null, hooked: false, label: `${r.venue} · ${side === "buy" ? `pay ${r.with}` : `get ${r.with}`}` }],
    amountOut: r.out === null ? null : toRawStr(r.out, outDec),
    gas: r.gas ?? null,
    ok: r.out !== null,
    reason: r.out === null ? r.error ?? "This pool did not take the swap." : null,
  }));
  const okIdx = routes.map((r, i) => [r, i] as const).filter(([r]) => r.ok).sort((a, b) => (BigInt(b[0].amountOut!) > BigInt(a[0].amountOut!) ? 1 : -1));
  return {
    chain: "elysium",
    from: fa,
    to: ta,
    amountIn: toRawStr(Number(amount), fa.decimals),
    block: block.toString(),
    routes,
    best: okIdx.length ? okIdx[0]![1] : null,
    impact: null,
    gasPriceWei: gas.toString(),
    ms: Date.now() - t0,
  };
}

type ETrade = { t: number; price: number; usd: number; amount: number; side: "buy" | "sell"; tx: string; venue: string; pool: string };

/** /api/market on Elysium: the token's deepest pool and every swap of the last day, priced in dollars (base = USD). */
export async function elyMarketBody(token: string) {
  const { elyTrades } = await import("./elysiumTrades");
  const t0 = Date.now();
  const a = token.toLowerCase();
  const [d, pairs, meta, head] = await Promise.all([elyTrades(a, 24) as Promise<{ pools: { pool: string; venue: string; liquidity: number }[]; price: number | null; change: number | null; volume: number; buys: number; sells: number; trades: ETrade[]; block: number }>, elyPairsOf(a), elyAsset(a), elyClient().getBlockNumber()]);
  if (!pairs.length) return { none: true };
  const top = [...pairs].sort((x, y) => (y.liquidity?.usd ?? 0) - (x.liquidity?.usd ?? 0))[0]!;
  const trades = [...d.trades].sort((x, y) => x.t - y.t).map((x) => ({ block: 0, t: x.t, side: x.side, price: x.price, token: x.amount, base: x.usd, tx: x.tx, who: x.pool }));
  const supply = await elyClient().readContract({ address: a as Address, abi: parseAbi(["function totalSupply() view returns (uint256)"]), functionName: "totalSupply" }).then((v) => Number(v) / 10 ** meta.decimals).catch(() => null);
  const liq = pairs.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0);
  const created = pairs.reduce<number | null>((m, p) => (p.pairCreatedAt && (!m || p.pairCreatedAt < m) ? p.pairCreatedAt : m), null);
  return {
    chain: "elysium",
    token: { address: a, symbol: meta.symbol, name: meta.symbol, decimals: meta.decimals, supply },
    pool: { kind: top.pairAddress.length === 66 ? "v4" : "v2", id: top.pairAddress, base: "USD", hooked: false, fee: null },
    base: { symbol: "USD", usd: 1 },
    head: Number(head),
    from: d.block,
    since: trades[0]?.t ?? Math.round(Date.now() / 1000) - 86_400,
    price: d.price,
    reserves: null,
    ladder: null,
    trades,
    lp: [],
    ms: Date.now() - t0,
    all: { price: d.price, liquidity: liq, volume: d.volume, change: d.change === null ? null : d.change * 100, buys: d.buys, sells: d.sells, venues: [...new Set(d.pools.map((p) => p.venue))], pairs: pairs.length, created, fdv: (top as { fdv?: number }).fdv ?? null, dex: null, links: null },
    dev: null,
    launcher: null,
  };
}

/** /api/candles on Elysium: candles of the last day built from every swap, in dollars. */
export async function elyCandlesBody(token: string, tf: number) {
  const { elyTrades } = await import("./elysiumTrades");
  const d = (await elyTrades(token.toLowerCase(), 24)) as { trades: ETrade[] };
  const bars: { t: number; o: number; h: number; l: number; c: number; v: number; vb: number }[] = [];
  for (const x of [...d.trades].sort((a, b) => a.t - b.t)) {
    const t = Math.floor(x.t / tf) * tf;
    const last = bars[bars.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, x.price);
      last.l = Math.min(last.l, x.price);
      last.c = x.price;
      last.v += x.amount;
      last.vb += x.usd;
    } else bars.push({ t, o: last?.c ?? x.price, h: Math.max(x.price, last?.c ?? x.price), l: Math.min(x.price, last?.c ?? x.price), c: x.price, v: x.amount, vb: x.usd });
  }
  return { bars };
}

/** /api/balance on Elysium: one token balance (0x0 = HYPE) at the latest block. */
export async function elyBalanceBody(who: string, token: string) {
  const c = elyClient();
  if (token.toLowerCase() === NATIVE) return { amount: Number(await c.getBalance({ address: who as Address })) / 1e18 };
  const m = await elyAsset(token);
  const b = await c.readContract({ address: token as Address, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [who as Address] });
  return { amount: Number(b) / 10 ** m.decimals };
}

let bpsCache: { at: number; bps: number; head: number } | null = null;
/** Elysium blocks per second, measured over the last 100,000 blocks; kept a minute. */
export async function elyBps() {
  if (bpsCache && Date.now() - bpsCache.at < 60_000) return bpsCache;
  const c = elyClient();
  const head = await c.getBlock();
  const back = await c.getBlock({ blockNumber: head.number - 100_000n });
  bpsCache = { at: Date.now(), bps: 100_000 / Math.max(1, Number(head.timestamp - back.timestamp)), head: Number(head.number) };
  return bpsCache;
}

/** /api/radar on Elysium: listed pools and pools just created on a v4 manager, newest first, in the radar's rows. */
export async function elyRadarBody(kind: string | null, before: number | null, limit: number) {
  const { elyRadar } = await import("./elysiumDeep");
  const { elyPairs } = await import("./elysium");
  const [r, ck] = await Promise.all([elyPairs().then((p) => elyRadar(p)) as Promise<{ listed: { at: number; token: string; symbol: string; venue: string; pool: string; liquidity: number }[]; fresh: { at: number; pool: string; venue: string; currency0: string; currency1: string; block: number }[] }>, elyBps()]);
  const blockAt = (ms: number) => Math.round(ck.head - ((Date.now() - ms) / 1000) * ck.bps);
  const base = (a: string) => a === NATIVE || a === ELYSIUM.wrapped;
  const rows = [
    ...r.listed.map((x) => ({ launchpad: /pump/i.test(x.venue) ? "elyspump" : null, pool: x.pool, kind: (x.pool.length === 66 ? "v4" : "v2") as "v2" | "v4", token: x.token, symbol: x.symbol, name: x.symbol, base: null, hooked: false, block: blockAt(x.at), launcher: null, launches: 0, dead: x.liquidity <= 1 ? (1 as const) : (0 as const), venue: x.venue })),
    ...r.fresh.map((x) => {
      const tok = base(x.currency0.toLowerCase()) ? x.currency1 : x.currency0;
      return { launchpad: /pump/i.test(x.venue) ? "elyspump" : null, pool: x.pool, kind: "v4" as const, token: tok.toLowerCase(), symbol: null, name: null, base: null, hooked: false, block: x.block, launcher: null, launches: 0, dead: null, venue: x.venue };
    }),
  ];
  const seen = new Set<string>();
  const all = rows.filter((x) => (seen.has(x.pool.toLowerCase()) ? false : (seen.add(x.pool.toLowerCase()), true))).sort((a, b) => b.block - a.block);
  const day = all.filter((x) => x.block >= ck.head - ck.bps * 86_400);
  const pick = all.filter((x) => (!kind || x.kind === kind) && (!before || x.block < before)).slice(0, Math.max(1, Math.min(100, limit)));
  return { chain: "elysium", head: ck.head, bps: ck.bps, low: all[all.length - 1]?.block ?? null, pools: all.length, last24h: { v2: day.filter((x) => x.kind === "v2").length, v4: day.filter((x) => x.kind === "v4").length }, rows: pick };
}

/** /api/whales on Elysium: the largest single swaps of the last day in the ten busiest tokens (kept warm). */
export async function elyWhalesBody(min: number) {
  const { elyTrades } = await import("./elysiumTrades");
  const top = (await elyTokens()).rows.slice(0, 10);
  const per = await Promise.all(
    top.map((r) =>
      Promise.race([(elyTrades(r.address, 24) as Promise<{ trades: ETrade[] }>).then((d) => d.trades.map((x) => ({ token: r.address, symbol: r.symbol, t: x.t, side: x.side, usd: x.usd, amount: x.amount, price: x.price, who: x.pool, tx: x.tx, signer: false }))), new Promise<never[]>((ok) => setTimeout(() => ok([]), 20_000))]).catch(() => []),
    ),
  );
  const all = per.flat();
  const rows = all.filter((x) => x.usd >= min).sort((a, b) => b.usd - a.usd).slice(0, 400).sort((a, b) => b.t - a.t);
  const since = all.length ? all.reduce((m, x) => (x.t < m ? x.t : m), Infinity) : null;
  return { chain: "elysium", rows, tokens: top.length, since, kept: all.length, min };
}

/**
 * /api/portfolio on Elysium: HYPE, WHYPE and every traded Elysium token the address holds, valued in HYPE through
 * each token's dollar price (HYPE's own price from the deepest WHYPE pools). Fields keep the Robinhood Chain names:
 * eth = HYPE, weth = WHYPE, usdgPerEth = dollars per HYPE.
 */
export async function elyPortfolioBody(who: string) {
  const t0 = Date.now();
  const c = elyClient();
  const { elyPulse } = await import("./elysium");
  const [rows, block, hype, whype, pulse] = await Promise.all([
    elyTokens().then((t) => t.rows),
    c.getBlockNumber(),
    c.getBalance({ address: who as Address }),
    c.readContract({ address: ELYSIUM.wrapped as Address, abi: parseAbi(["function balanceOf(address) view returns (uint256)"]), functionName: "balanceOf", args: [who as Address] }).catch(() => 0n),
    elyPulse(),
  ]);
  const BAL = parseAbi(["function balanceOf(address) view returns (uint256)"]);
  const held: { token: `0x${string}`; symbol: string | null; name: string | null; decimals: number; raw: string; ethSpot: number | null; priceSource: string | null }[] = [];
  let unread = 0;
  // one multicall per hundred tokens when the chain has the standard Multicall3; one call per token otherwise
  const MC = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;
  const bal = new Map<string, bigint | null>();
  try {
    for (let i = 0; i < rows.length; i += 100) {
      const part = rows.slice(i, i + 100);
      const res = await c.multicall({ multicallAddress: MC, allowFailure: true, contracts: part.map((r) => ({ address: r.address as Address, abi: BAL, functionName: "balanceOf", args: [who as Address] })) });
      res.forEach((x, j) => bal.set(part[j]!.address, x.status === "success" ? (x.result as bigint) : null));
    }
  } catch {
    bal.clear();
  }
  for (let i = 0; i < rows.length; i += 12) {
    await Promise.all(
      rows.slice(i, i + 12).map(async (r) => {
        const b = bal.has(r.address) ? bal.get(r.address)! : await c.readContract({ address: r.address as Address, abi: BAL, functionName: "balanceOf", args: [who as Address] }).catch(() => null);
        if (b === null) return void unread++;
        if (b === 0n) return;
        const m = await elyAsset(r.address);
        const units = Number(b) / 10 ** m.decimals;
        held.push({ token: r.address as `0x${string}`, symbol: r.symbol, name: r.name, decimals: m.decimals, raw: b.toString(), ethSpot: r.price && pulse.hype ? (units * r.price) / pulse.hype : null, priceSource: r.price ? "Elysium pool" : null });
      }),
    );
  }
  held.sort((a, b) => (b.ethSpot ?? 0) - (a.ethSpot ?? 0));
  const usdc = held.find((h) => h.token.toLowerCase() === ELY_USDC);
  const rest = held.filter((h) => h.token.toLowerCase() !== ELY_USDC);
  return {
    chain: "elysium",
    address: who.toLowerCase(),
    block: block.toString(),
    scanned: { from: "0", to: block.toString(), windows: 0, complete: unread === 0, index: rows.length, unread },
    eth: hype.toString(),
    weth: whype.toString(),
    usdg: usdc?.raw ?? "0",
    usdgPerEth: pulse.hype,
    holdings: rest,
    ms: Date.now() - t0,
  };
}

/**
 * /api/xray on Elysium: what each holding pays if sold whole into HYPE right now, the sale run on every pool at the
 * latest block (largest holdings first, twelve at most), next to its value at the pool price.
 */
export async function elyXrayBody(who: string) {
  const pf = await elyPortfolioBody(who);
  const held = pf.holdings.filter((h) => BigInt(h.raw) > 0n);
  const top = held.slice(0, 12);
  const rows = [] as { token: string; symbol: string | null; copy: boolean; amount: number; spot: number | null; exit: number | null; impact: number | null; route: string | null; reason: string | null; kind: "ok" | "none" | "unread" }[];
  for (let i = 0; i < top.length; i += 4)
    rows.push(
      ...(await Promise.all(
        top.slice(i, i + 4).map(async (h) => {
          const amount = Number(BigInt(h.raw)) / 10 ** h.decimals;
          try {
            const q = (await elyQuoteBody(h.token, NATIVE, String(amount))) as { error?: string; routes?: { ok: boolean; amountOut: string | null; reason: string | null; hops: { label?: string }[] }[]; best?: number | null };
            if (q.error || !q.routes) return { token: h.token, symbol: h.symbol, copy: false, amount, spot: h.ethSpot, exit: null, impact: null, route: null, reason: q.error ?? "No pool can take this sell.", kind: "none" as const };
            const best = q.best !== null && q.best !== undefined ? q.routes[q.best] : null;
            const exit = best?.amountOut ? Number(BigInt(best.amountOut)) / 1e18 : null;
            return { token: h.token, symbol: h.symbol, copy: false, amount, spot: h.ethSpot, exit, impact: null, route: best ? best.hops.map((x) => x.label ?? "pool").join(" → ") : null, reason: best ? null : (q.routes.find((r) => r.reason)?.reason ?? "No pool can take this sell."), kind: best ? ("ok" as const) : ("none" as const) };
          } catch {
            return { token: h.token, symbol: h.symbol, copy: false, amount, spot: h.ethSpot, exit: null, impact: null, route: null, reason: "Not simulated: the chain did not answer.", kind: "unread" as const };
          }
        }),
      )),
    );
  const read = rows.filter((r) => r.kind !== "unread" && r.spot !== null);
  return {
    chain: "elysium",
    address: who.toLowerCase(),
    block: pf.block,
    eth: Number(BigInt(pf.eth)) / 1e18 + Number(BigInt(pf.weth)) / 1e18,
    usdgPerEth: pf.usdgPerEth,
    rows,
    more: Math.max(0, held.length - 12),
    totals: { spot: read.reduce((a, r) => a + (r.spot ?? 0), 0), exit: read.reduce((a, r) => a + (r.exit ?? 0), 0), stuck: rows.filter((r) => r.kind === "none").length, unread: rows.filter((r) => r.kind === "unread").length, unpriced: rows.filter((r) => r.spot === null).length },
    at: Date.now(),
  };
}

/** /api/holders on Elysium: the holders read from the token's whole transfer log, shares as fractions of supply. */
export async function elyHoldersBody(token: string) {
  const { elyHolders } = await import("./elysiumDeep");
  const pools = (await elyPairsOf(token)).map((p) => p.pairAddress).filter((p) => p.length === 42);
  const h = (await elyHolders(token, pools)) as { holders: number; top10People: number; inPools: number; burned: number; top: { address: string; amount: number; share: number; label: string | null }[] };
  const supply = h.top.reduce((s, x) => s + (x.share > 0 ? x.amount / (x.share / 100) : 0), 0) / Math.max(1, h.top.filter((x) => x.share > 0).length);
  return {
    chain: "elysium",
    supply,
    holders: h.holders,
    complete: true,
    top: h.top.map((x) => ({ address: x.address, share: x.share / 100, tags: x.label === "burned" ? ["burn"] : x.label ? ["pool"] : [], bought: 0, sold: 0, txs: null })),
    summary: { top10: h.top10People / 100, creator: 0, snipers: 0, sniperCount: 0, bundle: 0, bundleCount: 0, fresh: 0, freshCount: 0, pool: h.inPools / 100, burned: h.burned / 100, insiders: 0 },
    retention: null,
  };
}

let earnCache: { at: number; body: unknown; ttl: number } | null = null;
/**
 * /api/earn on Elysium: the deepest pools (from $1,000 of liquidity), each with its own fee read from the chain (a v4
 * pool's key, a V3 pool's fee(); a fee a hook sets per swap is left unknown), the last day's volume, the fees that
 * volume paid the pool, and that as a yearly rate on the pool's liquidity. Kept five minutes.
 */
export async function elyEarnBody() {
  if (earnCache && Date.now() - earnCache.at < earnCache.ttl) return earnCache.body;
  const t0 = Date.now();
  const { elyPairs } = await import("./elysium");
  const { elyPoolKey } = await import("./elysiumDeep");
  const pulse = await (await import("./elysium")).elyPulse();
  const pairs = (await elyPairs()).filter((p) => (p.liquidity?.usd ?? 0) >= 1000).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0)).slice(0, 60);
  const c = elyClient();
  const FEE = parseAbi(["function fee() view returns (uint24)"]);
  const rows: unknown[] = [];
  for (let i = 0; i < pairs.length; i += 8)
    rows.push(
      ...(await Promise.all(
        pairs.slice(i, i + 8).map(async (p) => {
          const v4 = p.pairAddress.length === 66;
          let fee: number | null = null;
          if (v4) {
            const k = await elyPoolKey(p.pairAddress).catch(() => null);
            fee = k ? (k.key.fee & 0x800000 ? null : k.key.fee / 1_000_000) : null;
          } else {
            const f = await c.readContract({ address: p.pairAddress as Address, abi: FEE, functionName: "fee" }).catch(() => null);
            fee = f !== null ? Number(f) / 1_000_000 : 0.003;
          }
          const base = [NATIVE, ELYSIUM.wrapped].includes(p.quoteToken.address.toLowerCase()) ? "HYPE" : p.quoteToken.symbol;
          const tok = [NATIVE, ELYSIUM.wrapped].includes(p.baseToken.address.toLowerCase()) ? p.quoteToken : p.baseToken;
          const liq = p.liquidity?.usd ?? 0, vol = p.volume?.h24 ?? 0;
          let fees = fee === null ? 0 : vol * fee;
          // a fee a hook sets per swap: add up what each swap of the last day really paid (v4 Swap events carry it)
          if (fee === null && v4) {
            const { elyTrades } = await import("./elysiumTrades");
            const d = (await Promise.race([elyTrades(tok.address.toLowerCase(), 24), new Promise((ok) => setTimeout(() => ok(null), 15_000))]).catch(() => null)) as { trades: { pool: string; usd: number; fee?: number }[] } | null;
            const own = d?.trades.filter((x) => x.pool.toLowerCase() === p.pairAddress.toLowerCase() && x.fee !== undefined) ?? [];
            if (own.length) {
              const usdSum = own.reduce((s, x) => s + x.usd, 0);
              fees = own.reduce((s, x) => s + (x.usd * x.fee!) / 1_000_000, 0);
              fee = usdSum > 0 ? fees / usdSum : null;
              fees = fee === null ? 0 : vol * fee;
            }
          }
          return { token: tok.address.toLowerCase(), symbol: tok.symbol, name: (tok as { name?: string }).name ?? tok.symbol, pair: p.pairAddress.toLowerCase(), base, liquidity: liq, volume: vol, fees, hours: 24, apr: fee === null || liq <= 0 ? null : (fees / liq) * 365, swaps: (p.txns?.h24?.buys ?? 0) + (p.txns?.h24?.sells ?? 0), hourly: [], price: p.priceUsd ? Number(p.priceUsd) : null, baseUsd: base === "HYPE" ? pulse.hype ?? undefined : undefined, net: null, move: null, kind: v4 ? "v4" : "v3", feeRate: fee, days: [] };
        }),
      )),
    );
  const body = { chain: "elysium", at: Date.now(), rows, hidden: 0, ms: Date.now() - t0, stale: false, method: "24h volume × the pool's own fee" };
  // a pool whose per-swap fee was not read yet (its swaps still loading) is read again within a minute
  const open = (rows as { kind: string; feeRate: number | null }[]).some((r) => r.kind === "v4" && r.feeRate === null);
  earnCache = { at: Date.now(), body, ttl: open ? 60_000 : 300_000 };
  return body;
}
