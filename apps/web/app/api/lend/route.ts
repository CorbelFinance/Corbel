import { getAddress, parseAbi, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { stockCandidates } from "@corbel/indexer";
import { getClient, redact, asBackground } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { followSnap, keepSnap, loadSnap } from "@/lib/snapshot";
import { follows } from "@/lib/role";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/lend → every Morpho market on Robinhood Chain that lends USDG against a stock token: its liquidation
 * LTV, oracle and the feed behind it, the oracle's price next to the DEX price, money supplied, borrowed and free,
 * and the borrow and supply rate right now. Read from the chain by the server on one schedule; visitors only read
 * the shared snapshot.
 */
const TTL = 600_000;
const LENDER = getAddress("0x9d53d5e3bd5e8d4cbfa6db1ca238aea02e651010");
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;
const CREATE = parseAbiItem("event CreateMarket(bytes32 indexed id, (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams)");
const ABI = parseAbi([
  "struct MP { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }",
  "struct MK { uint128 totalSupplyAssets; uint128 totalSupplyShares; uint128 totalBorrowAssets; uint128 totalBorrowShares; uint128 lastUpdate; uint128 fee; }",
  "function market(bytes32) view returns (uint128,uint128,uint128,uint128,uint128,uint128)",
  "function borrowRateView(MP, MK) view returns (uint256)",
  "function price() view returns (uint256)",
  "function BASE_FEED_1() view returns (address)",
  "function description() view returns (string)",
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
]);
const YEAR = 31_536_000;
/**
 * The checks a market must pass before the calculator offers it. A market that fails any of them is still listed,
 * with the reason, but cannot be picked.
 * - feed: priced by a published price feed, not by the price of a DEX pool (a trade in the pool moves that price)
 * - agree: the oracle is within 2% of the DEX price
 * - fresh: the feed updated in the last 80 hours (stock feeds stand still over a weekend, never longer)
 * - money: at least $1,000 free to borrow
 */
const RULE = { gap: 2, staleH: 80, minFree: 1000 };

type Params = { id: Hex; token: string; oracle: Address; irm: Address; lltv: string; block: number };
export type LMarket = {
  id: string;
  token: string;
  symbol: string;
  lltv: number;
  oracle: string;
  feed: string | null;
  feedKind: "feed" | "pool" | "unknown";
  feedAge: number | null;
  oraclePrice: number | null;
  /** the collateral token's decimals (the liquidation alert reads positions in token units) */
  decimals: number;
  dexPrice: number | null;
  supply: number;
  borrow: number;
  available: number;
  util: number;
  borrowApr: number | null;
  supplyApr: number | null;
  block: number;
  flags: string[];
};
type Snap = { at: number; block: number; lender: string; total: number; rule: typeof RULE; markets: LMarket[] };
type Mem = { params: Params[]; scanned: number; feeds: Record<string, { name: string | null; addr: string | null }>; dec: Record<string, number> };

const G = globalThis as unknown as { __corbelLend?: { snap: Snap | null; mem: Mem; running: Promise<void> | null; timer: ReturnType<typeof setInterval> | null } };
const state = (G.__corbelLend ??= { snap: loadSnap<Snap>("lend"), mem: loadSnap<Mem & { at: number }>("lend-index") ?? { params: [], scanned: 0, feeds: {}, dec: {} }, running: null, timer: null });

/** Addresses built into contract code (PUSH20, or PUSH32 holding an address), in order. */
function embedded(code: string): string[] {
  const out = new Set<string>();
  for (let i = 2; i < code.length; ) {
    const op = parseInt(code.slice(i, i + 2), 16);
    i += 2;
    if (op < 0x60 || op > 0x7f) continue;
    const n = op - 0x5f, v = code.slice(i, i + n * 2);
    i += n * 2;
    if (n === 20 && !/^0+$/.test(v)) out.add(`0x${v}`);
    else if (n === 32 && /^0{24}/.test(v) && !/^0{24}0{16}/.test(v)) out.add(`0x${v.slice(24)}`);
  }
  return [...out].slice(0, 12);
}

/** New markets since the last scan; the window shrinks when the node refuses a span. */
async function scan(client: PublicClient, head: number) {
  const m = state.mem;
  let step = 5_000_000, windows = 0, busy = 0;
  for (let from = m.scanned; from <= head; ) {
    const to = Math.min(head, from + step - 1);
    try {
      const logs = await client.getLogs({ address: LENDER, event: CREATE, fromBlock: BigInt(from), toBlock: BigInt(to) });
      for (const l of logs) {
        const p = l.args.marketParams!;
        if (p.loanToken.toLowerCase() !== USDG) continue;
        m.params.push({ id: l.args.id!, token: p.collateralToken.toLowerCase(), oracle: p.oracle, irm: p.irm, lltv: p.lltv.toString(), block: Number(l.blockNumber) });
      }
      from = to + 1;
      m.scanned = from;
      // keep the progress on disk now and then, so a restart carries on where this one stopped
      if (++windows % 50 === 0) keepSnap("lend-index", { at: Date.now(), ...m });
      if (step < 5_000_000) step = Math.min(5_000_000, step * 2);
    } catch (e) {
      // the node limits requests per second: a 429 waits and asks the same span again; shrinking the span for it made
      // a 128M-block scan crawl at a thousand blocks a call and never finish (2 Dec 2026)
      if (/429|too many/i.test(String((e as Error)?.message ?? e)) && ++busy < 20) {
        await new Promise((r) => setTimeout(r, 1500 * Math.min(busy, 6)));
        continue;
      }
      // some nodes cap a log query at a few thousand blocks: go down that far rather than fail the whole scan
      if (step <= 1_000) throw e;
      step = Math.floor(step / 4);
    }
  }
}

async function many<T>(client: PublicClient, calls: { address: Address; functionName: string; args?: readonly unknown[] }[]): Promise<(T | null)[]> {
  const out: (T | null)[] = [];
  for (let i = 0; i < calls.length; i += 120) {
    const r = (await client.multicall({ multicallAddress: MULTICALL3, allowFailure: true, batchSize: 16_384, contracts: calls.slice(i, i + 120).map((c) => ({ ...c, abi: ABI })) as never })) as { status: string; result?: unknown }[];
    out.push(...r.map((x) => (x.status === "success" ? (x.result as T) : null)));
  }
  return out;
}

function dexPrices(): Map<string, number> {
  const sm = (globalThis as unknown as { __corbelSM?: { snap: { stocks: { token: string; price: number | null }[] } | null } }).__corbelSM?.snap ?? loadSnap<{ at: number; stocks: { token: string; price: number | null }[] }>("stockmarket");
  return new Map((sm?.stocks ?? []).flatMap((s) => (s.price ? [[s.token.toLowerCase(), s.price] as [string, number]] : [])));
}

function refresh() {
  // a web process never scans: it takes what the worker last wrote (lib/role)
  if (follows()) {
    const s = followSnap<Snap>("lend");
    if (s) state.snap = s;
    return Promise.resolve();
  }
  if (state.running) return state.running;
  let step = "queue";
  const t0 = Date.now();
  // a refresh that hangs on one read must not hold the table forever (2 Dec 2026: 202 for two hours on live)
  const cap = new Promise<never>((_, no) => setTimeout(() => no(new Error(`lend refresh over 15 min at ${step}`)), 900_000).unref?.());
  state.running = Promise.race([cap, asBackground(async () => {
    const client = getClient(process.env.RPC_URL);
    if (!client) return;
    step = "head";
    const head = Number(await client.getBlockNumber());
    step = "scan";
    await scan(client, head);
    step = "markets";
    const stocks = new Map((stockCandidates(400) ?? []).map((c) => [c.address.toLowerCase(), c]));
    const ps = state.mem.params.filter((p) => stocks.has(p.token) && p.oracle !== "0x0000000000000000000000000000000000000000");
    const mk = await many<readonly bigint[]>(client, ps.map((p) => ({ address: LENDER, functionName: "market", args: [p.id] })));
    const px = await many<bigint>(client, ps.map((p) => ({ address: p.oracle, functionName: "price" })));
    const rates = await many<bigint>(
      client,
      ps.map((p, i) => {
        const m = mk[i] ?? [0n, 0n, 0n, 0n, 0n, 0n];
        return { address: p.irm, functionName: "borrowRateView", args: [{ loanToken: getAddress(USDG), collateralToken: getAddress(p.token), oracle: p.oracle, irm: p.irm, lltv: BigInt(p.lltv) }, { totalSupplyAssets: m[0], totalSupplyShares: m[1], totalBorrowAssets: m[2], totalBorrowShares: m[3], lastUpdate: m[4], fee: m[5] }] };
      }),
    );
    // the feed behind each oracle and each token's decimals never change: read once, keep
    const feeds = state.mem.feeds, dec = state.mem.dec;
    const newOr = [...new Set(ps.map((p) => p.oracle.toLowerCase()))].filter((o) => !(o in feeds));
    const base = await many<Address>(client, newOr.map((o) => ({ address: o as Address, functionName: "BASE_FEED_1" })));
    const desc = await many<string>(client, base.map((b) => ({ address: (b ?? LENDER) as Address, functionName: "description" })));
    for (const [i, o] of newOr.entries()) {
      if (base[i] && !/^0x0+$/.test(base[i]!)) {
        feeds[o] = { name: desc[i] ?? null, addr: base[i]!.toLowerCase() };
        continue;
      }
      // an oracle of its own: the feeds it reads are addresses built into its code; the stock's feed is the one
      // that is not the USDG / USD rate it divides by
      const code = (await client.getCode({ address: o as Address }).catch(() => undefined)) ?? "0x";
      const inside = embedded(code);
      const names = await many<string>(client, inside.map((a) => ({ address: a as Address, functionName: "description" })));
      const k = names.findIndex((n) => n && !/^USDG \/ USD$/i.test(n));
      feeds[o] = k >= 0 ? { name: names[k]!, addr: inside[k]! } : { name: null, addr: null };
    }
    const newTok = [...new Set(ps.map((p) => p.token))].filter((t) => !(t in dec) && stocks.get(t)?.decimals == null);
    const d = await many<number>(client, newTok.map((t) => ({ address: t as Address, functionName: "decimals" })));
    newTok.forEach((t, i) => (dec[t] = Number(d[i] ?? 18)));

    // when each feed last moved
    const fAddr = [...new Set(Object.values(feeds).flatMap((x) => (x.addr ? [x.addr] : [])))];
    const rounds = await many<readonly bigint[]>(client, fAddr.map((a) => ({ address: a as Address, functionName: "latestRoundData" })));
    const updated = new Map(fAddr.map((a, i) => [a, rounds[i] ? Number(rounds[i]![3]) : null]));
    const now = Date.now() / 1000;
    const dex = dexPrices();
    const markets: LMarket[] = ps.map((p, i) => {
      const c = stocks.get(p.token)!;
      const td = c.decimals ?? dec[p.token] ?? 18;
      const m = mk[i];
      const supply = m ? Number(m[0]) / 1e6 : 0, borrow = m ? Number(m[2]) / 1e6 : 0;
      const util = supply > 0 ? borrow / supply : 0;
      const r = rates[i] != null ? (Number(rates[i]) / 1e18) * YEAR : null;
      const fee = m ? Number(m[5]) / 1e18 : 0;
      const fd = feeds[p.oracle.toLowerCase()];
      const kind: LMarket["feedKind"] = !fd?.name ? "unknown" : /pool|twap/i.test(fd.name) ? "pool" : "feed";
      const up = fd?.addr ? updated.get(fd.addr) : null;
      const age = up ? Math.max(0, (now - up) / 3600) : null;
      const op = px[i] != null ? Number(px[i]) / 10 ** (36 + 6 - td) : null;
      const dp = dex.get(p.token) ?? null;
      const gap = op && dp ? (op / dp - 1) * 100 : null;
      return {
        id: p.id,
        token: p.token,
        symbol: c.symbol,
        lltv: Number(BigInt(p.lltv) / 10n ** 14n) / 100,
        oracle: p.oracle,
        feed: kind === "pool" ? "DEX pool price" : (fd?.name ?? null),
        feedKind: kind,
        feedAge: age,
        oraclePrice: op,
        decimals: td,
        dexPrice: dp,
        supply,
        borrow,
        available: Math.max(0, supply - borrow),
        util,
        borrowApr: r,
        supplyApr: r != null ? r * util * (1 - fee) : null,
        block: p.block,
        flags: [
          kind === "pool" ? "priced by a DEX pool: one trade there moves it" : kind === "unknown" ? "the price source could not be read" : null,
          op == null ? "the oracle gives no price" : null,
          gap != null && Math.abs(gap) >= RULE.gap ? `oracle ${gap > 0 ? "+" : ""}${gap.toFixed(1)}% from the DEX` : null,
          age != null && age > RULE.staleH ? `feed not updated for ${Math.round(age)} hours` : null,
          supply - borrow < RULE.minFree ? "under $1,000 free to borrow" : null,
        ].filter((x): x is string => x !== null),
      };
    });
    markets.sort((a, b) => b.available - a.available || b.supply - a.supply);
    state.snap = { at: Date.now(), block: head, lender: LENDER, total: state.mem.params.length, rule: RULE, markets };
    keepSnap("lend-index", { at: Date.now(), ...state.mem });
    console.log(`[api/lend] ${markets.length} markets in ${Date.now() - t0} ms`);
  })])
    .catch((e) => console.error("[api/lend]", redact(e)))
    .finally(() => {
      state.running = null;
      keepSnap("lend", state.snap);
    });
  return state.running;
}

export async function GET(req: Request) {
  const g = await guardWait(req, "stocks");
  if ("blocked" in g) return g.blocked;
  try {
    if (!state.timer) {
      state.timer = setInterval(() => void refresh(), TTL);
      state.timer.unref?.();
    }
    const fresh = state.snap && Date.now() - state.snap.at < TTL;
    if (!fresh) {
      const p = refresh();
      if (!state.snap) await Promise.race([p, new Promise((r) => setTimeout(r, 20_000))]);
    }
    if (state.snap) return Response.json(state.snap);
    return Response.json({ warming: true }, { status: 202 });
  } finally {
    g.release();
  }
}
