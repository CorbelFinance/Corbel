import { bgEvery } from "@/lib/role";
import { RH, assetMeta, rpcPriority, getClient, readEthUsd, readMarket, redact, type Market, type V4Ref } from "@corbel/data/chain";
import { runsJobs } from "@/lib/role";
import { recentPools, stockCandidates, v4PoolById } from "@corbel/indexer";
import { dsTokens, type DsPair } from "@/lib/pairs";
import { guardWait } from "@/lib/guard";
import { followSnap, keepSnap, loadSnap } from "@/lib/snapshot";
import { follows } from "@/lib/role";
import { covered, history, readUntilDay, syncHistory } from "@/lib/earnHistory";
import { markFees } from "@/lib/feeMarks";
import { doubt, xcheckTokens } from "@/lib/xcheck";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/earn → the deepest pools, V2 and v4 (WETH/USDG, the issuer stock tokens, the busiest tokens), with what their
 * LPs earned: the last ~day of swaps × the pool's fee, against the pool's liquidity now. A v4 pool's liquidity is the
 * pool's size (every position in it), and its fee is the pool's own. Past, not promised.
 * One shared snapshot, refreshed in the background every 10 minutes.
 */
const TTL = 600_000;
const POOLS = 20;
const MIN_LIQUIDITY = 1000;
/** How many of the deepest pools get the full day of swaps. */
const DEEP = 20;
/** candidates sent to the market read: three times this many */
const V4_TOKENS = 60;
/** a v4 fee with this bit set is set by the pool's hook per swap: only the swaps themselves tell it */
const DYNAMIC_FEE = 0x800000;
type Row = {
  token: string;
  symbol: string;
  name: string;
  pair: string;
  base: string;
  liquidity: number;
  volume: number;
  fees: number;
  hours: number;
  apr: number | null;
  swaps: number;
  hourly: number[];
  price: number | null;
  /** dollars for one unit of the pool's base (ETH from the chain's price feed, USDG at 1) */
  baseUsd?: number;
  /** fees over liquidity plus the impermanent loss from the window's first to last price (negative) */
  net: number | null;
  move: number | null;
  /** for the day-by-day record: which reserve is the base, and the token's decimals */
  baseIs0?: boolean;
  tokenDec?: number;
  /** "v4": the pair is the pool id; "v3": the pool's address. Both: liquidity is the pool's size, fees the pool's own */
  kind?: "v2" | "v3" | "v4";
  /** the pool's fee as a share of each swap, or null when a hook sets it swap by swap */
  feeRate?: number | null;
};
type Snap = { at: number; rows: Row[]; hidden: number; ms: number };

/**
 * A v3 or v4 pool's 24h move comes from an outside feed. It is not trusted when another pool of the same token,
 * read over the same day, moved less than half or more than twice as much: that pool's kept figure is withheld
 * (net null) and the reason given, so every page that reads /api/earn shows the same thing.
 */
function moveChecks(rows: Row[]): Map<string, string> {
  const out = new Map<string, string>();
  const pc = (m: number) => `${m >= 0 ? "+" : ""}${Math.round(m * 100).toLocaleString("en-US")}%`;
  for (const r of rows) {
    if (r.kind === "v2" || r.kind === undefined || r.move == null) continue;
    const other = rows.find((o) => o !== r && o.token === r.token && o.move != null);
    if (!other) continue;
    const a = 1 + r.move, b = 1 + other.move!;
    if (a > 0 && b > 0 && Math.max(a / b, b / a) > 2) out.set(r.pair, `price move ${pc(r.move)} not confirmed: another ${r.symbol} pool moved ${pc(other.move!)} over the same day`);
  }
  return out;
}
const G = globalThis as unknown as { __corbelEarn?: { snap: Snap | null; running: Promise<void> | null; err: string | null; timer: ReturnType<typeof setInterval> | null } };
const state = (G.__corbelEarn ??= { snap: loadSnap<Snap>("earn"), running: null, err: null, timer: null });

/** One more try after a pause: the public RPC sheds load in bursts. */
async function retry<T>(fn: () => Promise<T>): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    try {
      return await fn();
    } catch {
      await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
    }
  }
  return null;
}

const baseAddr = (sym: string) => (sym.toUpperCase() === "USDG" ? RH.USDG : RH.WETH).toLowerCase();

function row(m: Market, v4?: { ref: V4Ref; liquidity: number }): Row | null {
  const isV4 = m.pool.kind === "v4";
  if (isV4 ? !v4 || v4.ref.id.toLowerCase() !== m.pool.id.toLowerCase() : !m.reserves) return null;
  const usd = m.base.usd || 0;
  const liquidity = isV4 ? v4!.liquidity : m.reserves!.base * 2 * usd;
  const volume = m.trades.reduce((s, t) => s + t.base, 0) * usd;
  const hours = Math.max(1, (Date.now() / 1000 - m.since) / 3600);
  const feeRate = isV4 ? (m.pool.fee !== null && m.pool.fee < DYNAMIC_FEE ? m.pool.fee / 1e6 : null) : 0.003;
  const fees = volume * (feeRate ?? 0);
  const end = Date.now() / 1000;
  const hourly = Array.from({ length: 24 }, (_, i) => m.trades.filter((t) => t.t >= end - (24 - i) * 3600 && t.t < end - (23 - i) * 3600).reduce((s, t) => s + t.base * usd, 0));
  const first = m.trades[m.trades.length - 1]?.price, last = m.trades[0]?.price;
  const ratio = first && last ? last / first : null;
  const ilw = ratio ? (2 * Math.sqrt(ratio)) / (1 + ratio) - 1 : 0;
  return {
    net: liquidity > 0 ? fees / liquidity + ilw : null,
    move: ratio ? ratio - 1 : null,
    token: m.token.address,
    // the pool's base comes as a symbol (WETH, USDG): its address decides which side of the pair it is; a v4 pool says so
    baseIs0: isV4 ? v4!.ref.key.currency1.toLowerCase() === m.token.address.toLowerCase() : baseAddr(m.pool.base) < m.token.address.toLowerCase(),
    kind: isV4 ? "v4" : "v2",
    feeRate,
    tokenDec: m.token.decimals,
    symbol: m.token.symbol,
    name: m.token.name,
    pair: m.pool.id,
    base: m.pool.base,
    liquidity,
    volume,
    fees,
    hours,
    apr: liquidity > 0 && feeRate !== null ? ((fees * (24 / hours)) * 365) / liquidity : null,
    swaps: m.trades.length,
    hourly,
    price: m.price === null ? null : m.price * usd,
    baseUsd: usd,
  };
}

/**
 * A v4 pool's row from the market read of that pool (24h volume, swaps, price change, size); the token's decimals read
 * from the chain. The fee is the pool's own: its key's fee, or, when a hook sets it per swap, what the recorded days of
 * swaps really paid (null until the record has a day).
 */
function v4Row(token: string, ref: V4Ref, p: DsPair, liquidity: number, tokenDec: number, ethUsd: number): Row | null {
  const tokenIs0 = ref.key.currency0.toLowerCase() === token.toLowerCase();
  const baseAddr = (tokenIs0 ? ref.key.currency1 : ref.key.currency0).toLowerCase();
  const isUsdg = baseAddr === RH.USDG.toLowerCase();
  const baseUsd = isUsdg ? 1 : ethUsd;
  if (!(baseUsd > 0)) return null;
  const volume = p.volume?.h24 ?? 0;
  let feeRate: number | null = ref.key.fee < DYNAMIC_FEE ? ref.key.fee / 1e6 : null;
  if (feeRate === null) {
    // a dynamic fee: the share the pool's last recorded full day of swaps really paid
    const d = history(ref.id).filter((x) => x.vol > 0 && x.fee !== null).at(-2);
    if (d && d.fee !== null) feeRate = d.fee / d.vol;
  }
  const fees = volume * (feeRate ?? 0);
  // a pool younger than a day has no 24h move: the outside feed measures it from the launch price
  const young = p.pairCreatedAt != null && Date.now() - p.pairCreatedAt < 86_400_000;
  const ratio = !young && p.priceChange?.h24 != null ? 1 + p.priceChange.h24 / 100 : null;
  const ilw = ratio && ratio > 0 ? (2 * Math.sqrt(ratio)) / (1 + ratio) - 1 : 0;
  return {
    token: token.toLowerCase(),
    symbol: p.baseToken.symbol,
    name: p.baseToken.name,
    pair: ref.id,
    base: isUsdg ? "USDG" : "WETH",
    liquidity,
    volume,
    fees,
    hours: 24,
    apr: liquidity > 0 && feeRate !== null ? (fees * 365) / liquidity : null,
    swaps: (p.txns?.h24?.buys ?? 0) + (p.txns?.h24?.sells ?? 0),
    hourly: [],
    price: p.priceUsd ? Number(p.priceUsd) : null,
    baseUsd,
    net: liquidity > 0 && ratio ? fees / liquidity + ilw : null,
    move: ratio ? ratio - 1 : null,
    baseIs0: !tokenIs0,
    tokenDec,
    kind: "v4",
    feeRate,
  };
}

const V3_ABI = [
  { type: "function", name: "slot0", stateMutability: "view", inputs: [], outputs: [{ type: "uint160" }, { type: "int24" }, { type: "uint16" }, { type: "uint16" }, { type: "uint16" }, { type: "uint8" }, { type: "bool" }] },
  { type: "function", name: "liquidity", stateMutability: "view", inputs: [], outputs: [{ type: "uint128" }] },
  { type: "function", name: "fee", stateMutability: "view", inputs: [], outputs: [{ type: "uint24" }] },
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "token1", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

/**
 * A V3 pool's row: the fee from the pool itself; its size (every position), the day's volume, swaps and price change
 * from the market read of that pool. Only pools against WETH or USDG.
 */
async function v3Row(client: NonNullable<ReturnType<typeof getClient>>, token: string, pool: string, p: DsPair, ethUsd: number): Promise<Row | null> {
  const a = pool as `0x${string}`;
  const [fee, t0, t1] = await Promise.all([
    client.readContract({ address: a, abi: V3_ABI, functionName: "fee" }),
    client.readContract({ address: a, abi: V3_ABI, functionName: "token0" }),
    client.readContract({ address: a, abi: V3_ABI, functionName: "token1" }),
  ]);
  const tokenIs0 = t0.toLowerCase() === token.toLowerCase();
  const baseAddr = (tokenIs0 ? t1 : t0).toLowerCase();
  const isUsdg = baseAddr === RH.USDG.toLowerCase();
  if (!isUsdg && baseAddr !== RH.WETH.toLowerCase()) return null;
  const baseUsd = isUsdg ? 1 : ethUsd;
  if (!(baseUsd > 0)) return null;
  // the pool's real size, every position in it: concentrated liquidity's virtual reserves would count it many times over
  const liquidity = p.liquidity?.usd ?? 0;
  if (liquidity < MIN_LIQUIDITY) return null;
  const meta = await assetMeta(client, token as `0x${string}`).catch(() => null);
  const feeRate = Number(fee) / 1e6;
  const volume = p.volume?.h24 ?? 0;
  const fees = volume * feeRate;
  // a pool younger than a day has no 24h move: the outside feed measures it from the launch price
  const young = p.pairCreatedAt != null && Date.now() - p.pairCreatedAt < 86_400_000;
  const ratio = !young && p.priceChange?.h24 != null ? 1 + p.priceChange.h24 / 100 : null;
  const ilw = ratio && ratio > 0 ? (2 * Math.sqrt(ratio)) / (1 + ratio) - 1 : 0;
  return {
    token: token.toLowerCase(),
    symbol: p.baseToken.symbol,
    name: p.baseToken.name,
    pair: pool.toLowerCase(),
    base: isUsdg ? "USDG" : "WETH",
    liquidity,
    volume,
    fees,
    hours: 24,
    apr: (fees * 365) / liquidity,
    swaps: (p.txns?.h24?.buys ?? 0) + (p.txns?.h24?.sells ?? 0),
    hourly: [],
    price: p.priceUsd ? Number(p.priceUsd) : null,
    baseUsd,
    net: ratio ? fees / liquidity + ilw : null,
    move: ratio ? ratio - 1 : null,
    baseIs0: !tokenIs0,
    tokenDec: meta?.decimals ?? 18,
    kind: "v3",
    feeRate,
  };
}

function refresh() {
  // a web process never scans: it takes what the worker last wrote (lib/role)
  if (follows()) {
    const s = followSnap<Snap>("earn");
    if (s) state.snap = s;
    return Promise.resolve();
  }
  if (state.running) return state.running;
  const client = getClient(process.env.RPC_URL);
  if (!client) {
    state.err = "Chain reads are paused. Try again later.";
    return Promise.resolve();
  }
  const t0 = Date.now();
  // candidates: WETH, the issuer stock tokens, and the tokens of recent pools that still hold liquidity (V2 and v4)
  const live = [...(recentPools({ kind: "v4", limit: 600 }) ?? []), ...(recentPools({ kind: "v2", limit: 300 }) ?? [])].filter((r) => r.dead === 0).map((r) => r.token);
  // the base assets themselves are not candidates: their deepest pools are each other (ETH/USDG), not an LP's pick
  const BASES = new Set([RH.USDG.toLowerCase(), RH.WETH.toLowerCase(), "0x0000000000000000000000000000000000000000"]);
  const candidates = [RH.WETH.toLowerCase(), ...[...new Set([...(stockCandidates(60) ?? []).map((s) => s.address), ...live].map((a) => a.toLowerCase()))].filter((a) => !BASES.has(a)).slice(0, V4_TOKENS * 3)];
  // normal priority, not background: the background share (two reads at once for every job) left this table empty for
  // most of an hour; visitors' own reads still go first, and this job never runs more than three reads at a time
  state.running = rpcPriority.run(1, async () => {
    const out: Row[] = [];
    const scannedSet = new Set<string>(candidates);
    // publish as it goes: the table fills in while the rest is read, deepest first
    const publish = () => {
      const part = [...out].sort((x, y) => y.liquidity - x.liquidity).filter((x) => x.liquidity >= MIN_LIQUIDITY);
      if (!state.snap || part.length >= state.snap.rows.length || Date.now() - state.snap.at > 3_600_000) state.snap = { at: Date.now(), rows: part.slice(0, POOLS), hidden: scannedSet.size - part.length, ms: Date.now() - t0 };
    };
    const add = (m: Market | null, v4?: { ref: V4Ref; liquidity: number }) => {
      const r = m && row(m, v4);
      if (r && r.liquidity > 0 && !out.some((o) => o.pair.toLowerCase() === r.pair.toLowerCase())) out.push(r);
    };
    // pass 1, one market read per 30 tokens: each token's deepest pool and its liquidity, across every venue on the chain
    let t1 = Date.now();
    const tops = (await dsTokens(candidates).catch(() => []))
      .filter((p) => (p.liquidity?.usd ?? 0) >= MIN_LIQUIDITY && candidates.includes(p.baseToken.address.toLowerCase()))
      .sort((x, y) => (y.liquidity?.usd ?? 0) - (x.liquidity?.usd ?? 0));
    const seen = new Set<string>();
    type Pick = { token: string; v4?: V4Ref; v3?: string; ds?: DsPair };
    const picks: Pick[] = [];
    for (const p of tops) {
      const token = p.baseToken.address.toLowerCase();
      if (seen.has(token)) continue;
      // a token that borrows a base asset's ticker (a fake USDG, WETH or ETH) is never listed as a pool to earn in
      if (/^(usdg|weth|eth|usdc|usdt)$/i.test(p.baseToken.symbol.trim()) && token !== RH.WETH.toLowerCase()) continue;
      // a v4 pool's id is 32 bytes; a 20-byte address is a pair: read through our own V2 lookup
      if (/^0x[0-9a-f]{64}$/i.test(p.pairAddress)) {
        const ref = v4PoolById(p.pairAddress);
        if (!ref) continue;
        picks.push({ token, v4: ref as V4Ref, ds: p });
      } else if ((p.labels ?? []).includes("v3")) picks.push({ token, v3: p.pairAddress, ds: p });
      else picks.push({ token });
      seen.add(token);
      if (picks.length >= DEEP) break;
    }
    // WETH/USDG is always in the table: the chain's reference pool
    // (read last: it is the busiest V2 pair, the v4 rows come first)
    picks.push({ token: RH.WETH.toLowerCase() });
    console.log("[api/earn] picked", { candidates: candidates.length, picks: picks.length, ms: Date.now() - t1 });
    // pass 2, three at a time: a V2 pair read in full; a V3 or v4 pool from its market read plus its fee and tokens
    t1 = Date.now();
    const ethUsd = await readEthUsd(client).catch(() => 0);
    for (let i = 0; i < picks.length; i += 3) {
      const part3 = picks.slice(i, i + 3);
      const got = await Promise.all(
        part3.map(async (c) => {
          if (c.v3) {
            const r = await retry(() => v3Row(client, c.token, c.v3!, c.ds!, ethUsd));
            if (r && !out.some((o) => o.pair.toLowerCase() === r.pair.toLowerCase())) out.push(r);
            return { m: null, v4: undefined };
          }
          if (!c.v4) return { m: await retry(() => readMarket(client, c.token as `0x${string}`, [])), v4: undefined };
          // the pool's real size, every position in it (concentrated liquidity's virtual reserves would inflate it)
          const size = c.ds!.liquidity?.usd ?? 0;
          if (size < MIN_LIQUIDITY) return { m: null, v4: undefined };
          // a v4 pool's day comes from the market read of that very pool (volume, swaps, price move): reading every swap
          // of a busy pool again here would cost minutes and memory; the pool's own record keeps the exact fees
          const meta = await assetMeta(client, c.token as `0x${string}`).catch(() => null);
          const r = meta ? v4Row(c.token, c.v4!, c.ds!, size, meta.decimals, ethUsd) : null;
          if (r && !out.some((o) => o.pair.toLowerCase() === r.pair.toLowerCase())) out.push(r);
          return { m: null, v4: undefined };
        }),
      );
      for (const g of got) add(g.m, g.v4);
      publish();
    }
    console.log("[api/earn] read", { rows: out.length, ms: Date.now() - t1 });
    const scanned = scannedSet.size;
    // a pool that failed to read this time keeps its last row for up to an hour, so one bad circuit does not empty the table
    const prev = state.snap && Date.now() - state.snap.at < 3_600_000 ? state.snap.rows : [];
    for (const r of prev) if (!out.some((o) => o.pair === r.pair)) out.push(r);
    out.sort((a, b) => b.liquidity - a.liquidity);
    // a yearly rate on a dust pool means nothing: pools under MIN_LIQUIDITY are counted, not listed
    const deep = out.filter((r) => r.liquidity >= MIN_LIQUIDITY);
    state.snap = { at: Date.now(), rows: deep.slice(0, POOLS), hidden: Math.max(0, scanned - deep.length), ms: Date.now() - t0 };
    state.err = null;
    // hourly marks of each pool's own fee growth, for what it actually paid (Received, not quoted)
    markFees(client, state.snap.rows.map((r) => ({ pair: r.pair, kind: r.kind ?? "v2" })));
    // the day-by-day record: top up to the head, backfill toward thirty days (background, never twice at once)
    syncHistory(client, historyKeys(state.snap.rows));
  })
    .catch((e) => {
      console.error("[api/earn]", redact(e));
      state.err = "The chain did not answer. Try again in a minute.";
    })
    .finally(() => {
      state.running = null;
      keepSnap("earn", state.snap);
    });
  return state.running;
}

/**
 * Thirty days of a pool, as an LP would have lived them: each day's fees over that day's liquidity, minus what the
 * day's price move took back (impermanent loss against holding), all valued at today's price of the base.
 *   paid      days that ended ahead after fees
 *   curve     the running result, day by day ("the last 30 days after fees")
 *   avgApr    the average daily fee yield, yearly
 *   feesBack  days of average fees it takes to pay back the window's whole price-move loss
 *   steadiness one minus the spread of daily net results (higher is calmer)
 */
function withDays(r: Row) {
  const known = history(r.pair).filter((d) => d.rb && d.rt);
  const cov = covered(r.pair);
  // a day with no swap has no row, but the pool was there: its reserves did not move (no Sync) and it earned nothing.
  // Fill every covered day, carrying the reserves of the nearest recorded day.
  // a day the record has not read yet is unknown, not a day without swaps: the window ends at the last day read
  const until = readUntilDay(r.pair);
  const today = until === null ? Math.floor(Date.now() / 86_400_000) : Math.min(Math.floor(Date.now() / 86_400_000), Math.max(until, known.at(-1)?.day ?? until));
  const span = Math.min(30, Math.max(cov, known.length ? today - known[0]!.day + 1 : 0));
  const byDay = new Map(known.map((d) => [d.day, d]));
  const days: typeof known = [];
  let carry = known[0];
  // never invent days before the first one on record: the window starts where the record does
  for (let day = Math.max(today - span + 1, known[0]?.day ?? today); day <= today && carry; day++) {
    const k = byDay.get(day);
    if (k) carry = k;
    days.push(k ?? { ...carry, day, vol: 0, swaps: 0, fee: 0 });
  }
  if (days.length < 2) return { ...r, days: null, covered: Math.max(0, days.length - 1) };
  // the base's dollar value: the pool's liquidity now over its base reserve now (2 x base x usd = liquidity)
  // the base's dollar value from its own price (ETH feed, USDG 1), never from reserves that may be a drained day's
  const lastRb = days[days.length - 1]!.rb;
  const baseUsd = r.baseUsd ?? (lastRb > 0 ? r.liquidity / (2 * lastRb) : 0);
  const net: number[] = [];
  // the same window day by day, for the pool's own page
  const daily: { day: number; swaps: number; vol: number; fees: number; liq: number; move: number; fy: number; il: number; net: number }[] = [];
  const yields: number[] = [];
  let prevPx = days[0]!.rb / days[0]!.rt;
  for (const d of days.slice(1)) {
    // a concentrated pool's record keeps only the liquidity in range (virtual, many times the money in it): its days
    // are measured against the pool's size today, so a day's yield is what that day's fees paid on today's pool
    const liq = r.kind === "v3" || r.kind === "v4" ? r.liquidity : 2 * d.rb * baseUsd;
    const px = d.rb / d.rt;
    // a day the pool was nearly empty (opened, drained, refilled) says nothing about an LP's day: left out
    if (liq < 1_000 || !(px > 0)) {
      prevPx = px > 0 ? px : prevPx;
      continue;
    }
    // a V2 pair charges 0.3%; a v4 pool's day carries the fees its swaps really paid
    const feeBase = r.kind === "v4" || r.kind === "v3" ? (d.fee ?? 0) : d.vol * 0.003;
    const fy = (feeBase * baseUsd) / liq;
    const ratio = prevPx > 0 ? px / prevPx : 1;
    // more than 100% in fees in one day is a measuring artefact (a refill mid-day), not a yield
    if (fy > 1) {
      prevPx = px;
      continue;
    }
    const il = (2 * Math.sqrt(ratio)) / (1 + ratio) - 1;
    prevPx = px;
    yields.push(fy);
    net.push(fy + il);
    daily.push({ day: d.day, swaps: d.swaps, vol: d.vol * baseUsd, fees: feeBase * baseUsd, liq, move: ratio - 1, fy, il, net: fy + il });
  }
  if (net.length < 2) return { ...r, days: null, covered: net.length };
  let acc = 1;
  const curve = net.map((x) => (acc *= 1 + x) - 1);
  const avg = yields.reduce((a, b) => a + b, 0) / Math.max(1, yields.length);
  const first = days[0]!.rb / days[0]!.rt, last = days[days.length - 1]!.rb / days[days.length - 1]!.rt;
  const ratio = first > 0 ? last / first : 1;
  const ilAll = -((2 * Math.sqrt(ratio)) / (1 + ratio) - 1);
  const mean = net.reduce((a, b) => a + b, 0) / net.length;
  const sd = Math.sqrt(net.reduce((a, b) => a + (b - mean) ** 2, 0) / net.length);
  return {
    ...r,
    covered: Math.min(cov, net.length),
    days: {
      n: net.length,
      paid: net.filter((x) => x > 0).length,
      curve,
      avgApr: avg * 365,
      feesBack: avg > 0 ? ilAll / avg : null,
      steadiness: 1 - Math.min(1, sd * 20),
      total: curve[curve.length - 1] ?? 0,
      daily,
    },
  };
}

/**
 * Keeps the table always ready: one read at boot, then a new one a minute after each finishes, so a visitor never waits
 * for a read and never sees an empty table (the last one is also on disk for the next restart).
 */
/** The pools' keys for the day-by-day record (lib/earnHistory). */
function historyKeys(rows: Row[]) {
  return rows.filter((r) => r.baseIs0 !== undefined).map((r) => ({ pair: r.pair.toLowerCase(), baseIs0: !!r.baseIs0, baseDec: r.base.toUpperCase() === "USDG" || r.base.toLowerCase() === RH.USDG.toLowerCase() ? 6 : 18, tokenDec: r.tokenDec ?? 18, v4: r.kind === "v4", v3: r.kind === "v3", feePips: r.feeRate != null ? Math.round(r.feeRate * 1e6) : undefined }));
}

/**
 * The day-by-day record on its own clock (3 Dec 2026): it used to start only at the end of a full refresh, and with the
 * node budget a refresh takes longer than its own interval, so the record stood still for days and every pool showed
 * "no full day yet". Every two minutes it carries on from the last snapshot's pools; it never runs twice at once.
 */
function startHistoryLoop() {
  const G3 = globalThis as unknown as { __corbelHistLoop?: boolean };
  if (G3.__corbelHistLoop) return;
  G3.__corbelHistLoop = true;
  const tick = () => {
    const client = getClient(process.env.RPC_URL);
    const rows = state.snap?.rows ?? [];
    if (client && rows.length) syncHistory(client, historyKeys(rows));
  };
  setTimeout(tick, 15_000).unref?.();
  setInterval(tick, 120_000).unref?.();
}

export function startEarnLoop() {
  if (!runsJobs()) return; // a web process leaves this to the worker (lib/role)
  const G2 = globalThis as unknown as { __corbelEarnLoop?: boolean };
  if (G2.__corbelEarnLoop) return;
  G2.__corbelEarnLoop = true;
  startHistoryLoop();
  const next = () => void refresh().finally(() => setTimeout(next, bgEvery(60_000)).unref?.());
  setTimeout(next, 5_000).unref?.();
}

async function handle() {
  if (!state.timer) {
    state.timer = setInterval(() => void refresh(), TTL);
    state.timer.unref?.();
  }
  const fresh = state.snap && Date.now() - state.snap.at < TTL;
  if (!fresh) {
    const p = refresh();
    if (!state.snap) await Promise.race([p, new Promise((r) => setTimeout(r, 20_000))]);
  }
  if (state.snap) {
    xcheckTokens(state.snap.rows.map((r) => ({ token: r.token, symbol: r.symbol, price: r.price })));
    const checks = moveChecks(state.snap.rows);
    return Response.json({
      ...state.snap,
      rows: state.snap.rows.map((r) => {
        const why = checks.get(r.pair);
        return { ...withDays(why ? { ...r, net: null } : r), doubt: doubt(r.token) ?? why ?? null };
      }),
      stale: !fresh,
    });
  }
  if (state.err) return Response.json({ error: state.err }, { status: 503 });
  return Response.json({ warming: true }, { status: 202 });
}

export async function GET(req: Request) {
  if ((await import("@/lib/net")).netOf(req) === "elysium") {
    try {
      return Response.json(await (await import("@/lib/elyAdapt")).elyEarnBody());
    } catch {
      return Response.json({ error: "Elysium did not answer. Try again in a minute." }, { status: 502 });
    }
  }
  const g = await guardWait(req, "stocks");
  if ("blocked" in g) return g.blocked;
  try {
    return await handle();
  } finally {
    g.release();
  }
}
