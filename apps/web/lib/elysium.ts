/**
 * Elysium, Corbel's second network (an L2 for Hyperliquid, gas in HYPE, chain id 99901).
 * Markets: every token traded on the chain, from the market read of each pair across its venues (Uniswap V2, V3 and v4
 * and the chain's own DEXes and launchpad), refreshed every two minutes. A token: its contract read from the chain
 * (supply, owner, what its code can do, whether it is a proxy) next to its pools, with the checks that need no swap.
 * Reads go to ELYSIUM_RPC_URLS (comma-separated, the first that answers wins); the chain id is checked first.
 */
import { createPublicClient, defineChain, fallback, http, parseAbi, type Address, type PublicClient } from "viem";
import { parseAddress, redact } from "@corbel/data/chain";
import type { DsPair } from "./pairs";
import { elySellTest } from "./elysiumDeep";

export const ELYSIUM = {
  id: 99901,
  name: "Elysium",
  native: "HYPE",
  wrapped: "0xba876237b0f021a6c6d852d6c26e107997cc5e81",
  feed: "elysium",
  explorer: "https://elysium.kinetiq.xyz/explorer",
  accent: "#33bfe0",
} as const;

const chain = defineChain({ id: ELYSIUM.id, name: ELYSIUM.name, nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } } });
const G = globalThis as unknown as { __corbelEly?: { client: PublicClient | null; ok: boolean | null; tokens: { at: number; rows: EToken[] } | null; job: Promise<EToken[]> | null; pairs?: DsPair[] } };
const box = (G.__corbelEly ??= { client: null, ok: null, tokens: null, job: null });
/** Every pair from the last market read (the radar and quotes start from it). */
export async function elyPairs(): Promise<DsPair[]> {
  if (!box.pairs?.length) await elyTokens();
  return box.pairs ?? [];
}
/** One token's pairs on Elysium, straight from the market read. */
export async function elyPairsOf(token: string): Promise<DsPair[]> {
  const list = (await ds<DsPair[]>(`/token-pairs/v1/${ELYSIUM.feed}/${token.toLowerCase()}`)) ?? [];
  return list.filter((p) => (p as DsPair & { chainId?: string }).chainId === ELYSIUM.feed);
}

export function elyClient(): PublicClient {
  if (box.client) return box.client;
  // the public node is always the last fallback: a paid endpoint over its limit must not stop the reads
  const urls = [...new Set([...(process.env.ELYSIUM_RPC_URLS ?? process.env.ELYSIUM_RPC ?? "").split(",").map((s) => s.trim()).filter(Boolean), "https://rpc.elysium.kinetiq.xyz"])];
  // ranked: every 30 s each endpoint is timed, and one over its limit (429) drops behind the public node instead of
  // costing every read a failed try first
  box.client = createPublicClient({ chain, transport: fallback(urls.map((u) => http(u, { timeout: 20_000, retryCount: 1 })), { rank: urls.length > 1 ? { interval: 30_000, sampleCount: 4 } : false }) }) as PublicClient;
  return box.client;
}

/** The node really is Elysium: checked once per process before the first read. */
export async function elyReady(): Promise<boolean> {
  if (box.ok !== null) return box.ok;
  try {
    box.ok = (await elyClient().getChainId()) === ELYSIUM.id;
  } catch (e) {
    console.error("[elysium] chain id", redact(e));
    return false;
  }
  return box.ok;
}

// ---------- markets ----------
export type EToken = { address: string; symbol: string; name: string; price: number | null; liquidity: number; volume: number; change: number | null; buys: number; sells: number; pairs: number; venues: string[]; created: number | null; image: string | null; fdv: number | null };

const DS = `${process.env.PAIRS_API_URL ?? ""}`;
/** a venue the market read names only by its contract */
const venue = (id: string) => (/^0x[0-9a-f]{40}$/i.test(id) ? "other DEX" : id);
async function ds<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${DS}${path}`, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Every pair the market read lists on Elysium, gathered from the base assets, the busiest tokens and a few searches. */
async function allPairs(): Promise<DsPair[]> {
  const seen = new Map<string, DsPair>();
  const add = (list: DsPair[] | null | undefined) => {
    for (const p of list ?? []) if ((p as DsPair & { chainId?: string }).chainId === ELYSIUM.feed) seen.set(p.pairAddress.toLowerCase(), p);
  };
  // the base assets' own pairs, then each token found there in turn (two rounds reach most of the chain)
  const bases = [ELYSIUM.wrapped, "0x0000000000000000000000000000000000000000", "0x5ab377328592c03b5e7adb09254adb043f91fa11", "0x0269031ace34a7821e9d9980d087c35ce7c19eef"];
  for (const b of bases) add(await ds<DsPair[]>(`/token-pairs/v1/${ELYSIUM.feed}/${b}`));
  for (const q of ["elysium", "WHYPE", "HYPE elysium", "USDC elysium"]) add((await ds<{ pairs?: DsPair[] }>(`/latest/dex/search?q=${encodeURIComponent(q)}`))?.pairs);
  const tokens = [...new Set([...seen.values()].flatMap((p) => [p.baseToken.address.toLowerCase(), p.quoteToken.address.toLowerCase()]))];
  for (let i = 0; i < tokens.length; i += 30) add(await ds<DsPair[]>(`/tokens/v1/${ELYSIUM.feed}/${tokens.slice(i, i + 30).join(",")}`));
  return [...seen.values()];
}

function toTokens(pairs: DsPair[]): EToken[] {
  const base = new Set([ELYSIUM.wrapped, "0x0000000000000000000000000000000000000000"]);
  const m = new Map<string, EToken & { best: number }>();
  for (const p of pairs) {
    // a pair's token is its non-base side; a pair of two tokens counts for its base token
    const t = base.has(p.baseToken.address.toLowerCase()) ? { ...p.quoteToken, name: p.quoteToken.symbol } : p.baseToken;
    const k = t.address.toLowerCase();
    if (base.has(k)) continue;
    const liq = p.liquidity?.usd ?? 0;
    const r = m.get(k) ?? { address: k, symbol: t.symbol, name: (t as { name?: string }).name ?? t.symbol, price: null, liquidity: 0, volume: 0, change: null, buys: 0, sells: 0, pairs: 0, venues: [], created: null, image: null, fdv: null, best: -1 };
    r.liquidity += liq;
    r.volume += p.volume?.h24 ?? 0;
    r.buys += p.txns?.h24?.buys ?? 0;
    r.sells += p.txns?.h24?.sells ?? 0;
    r.pairs++;
    if (!r.venues.includes(venue(p.dexId))) r.venues.push(venue(p.dexId));
    if (p.pairCreatedAt && (!r.created || p.pairCreatedAt < r.created)) r.created = p.pairCreatedAt;
    if (liq > r.best && p.baseToken.address.toLowerCase() === k) {
      r.best = liq;
      r.price = p.priceUsd ? Number(p.priceUsd) : null;
      r.change = p.priceChange?.h24 ?? null;
      r.fdv = p.fdv ?? null;
      r.image = p.info?.imageUrl ?? r.image;
    }
    m.set(k, r);
  }
  return [...m.values()].map(({ best: _b, ...r }) => (void _b, r)).sort((a, b) => b.volume - a.volume || b.liquidity - a.liquidity);
}

/** Every token traded on Elysium, busiest first. Shared, refreshed every two minutes. */
export async function elyTokens(): Promise<{ at: number; rows: EToken[] }> {
  const fresh = box.tokens && Date.now() - box.tokens.at < 120_000;
  if (!fresh) {
    box.job ??= allPairs()
      .then((p) => {
        if (p.length) box.pairs = p;
        const rows = toTokens(p);
        if (rows.length) box.tokens = { at: Date.now(), rows };
        return rows;
      })
      .finally(() => (box.job = null));
    if (!box.tokens) await box.job;
  }
  return box.tokens ?? { at: Date.now(), rows: [] };
}

/** HYPE in dollars, from the deepest WHYPE pairs (dollars per unit of the quote side), and gas on Elysium in gwei. */
let pulse: { at: number; hype: number | null; gasGwei: number | null } | null = null;
export async function elyPulse() {
  if (pulse && pulse.hype !== null && Date.now() - pulse.at < 60_000) return pulse;
  // HYPE's price comes from the pairs: read them first when this process has none yet
  if (!box.pairs?.length) await elyTokens().catch(() => null);
  const w = ELYSIUM.wrapped;
  const px = (box.pairs ?? [])
    .filter((p) => p.quoteToken.address.toLowerCase() === w && Number(p.priceUsd) > 0 && Number((p as DsPair & { priceNative?: string }).priceNative) > 0 && (p.liquidity?.usd ?? 0) > 20_000)
    .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))
    .slice(0, 5)
    .map((p) => Number(p.priceUsd) / Number((p as DsPair & { priceNative?: string }).priceNative))
    .sort((a, b) => a - b);
  const gas = await elyClient().getGasPrice().then((g) => Number(g) / 1e9).catch(() => null);
  pulse = { at: Date.now(), hype: px.length ? px[Math.floor(px.length / 2)]! : null, gasGwei: gas };
  return pulse;
}

// ---------- one token ----------
const ERC20 = parseAbi(["function name() view returns (string)", "function symbol() view returns (string)", "function decimals() view returns (uint8)", "function totalSupply() view returns (uint256)", "function owner() view returns (address)", "function getOwner() view returns (address)"]);
/** Selectors whose presence in a token's code gives someone a lever over holders. */
const LEVERS: { sel: string; what: string }[] = [
  { sel: "40c10f19", what: "mint(address,uint256): new supply can be created" },
  { sel: "a0712d68", what: "mint(uint256): new supply can be created" },
  { sel: "8456cb59", what: "pause(): transfers can be stopped" },
  { sel: "44337ea1", what: "blacklist(address): wallets can be blocked" },
  { sel: "f9f92be4", what: "blacklist(address): wallets can be blocked" },
  { sel: "e47d6060", what: "isBlacklisted: a block list exists" },
  { sel: "8f32d59b", what: "isOwner (ownable)" },
  { sel: "ea1644d5", what: "setFee: the trading fee can be changed" },
  { sel: "c0246668", what: "excludeFromFee: some wallets can trade without the fee" },
  { sel: "6ddd1713", what: "setMaxTx: the size of a trade can be capped" },
];
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const ZERO = "0x0000000000000000000000000000000000000000";

export type ECheck = { id: string; name: string; result: "pass" | "warn" | "fail" | "unknown"; reason: string };

export async function elyToken(addrIn: string) {
  const a = parseAddress(addrIn);
  if (!a) throw new Error("Paste a token address.");
  if (!(await elyReady())) throw new Error("Elysium reads are paused.");
  const c = elyClient();
  const call = <T,>(functionName: string) => c.readContract({ address: a as Address, abi: ERC20, functionName } as never).then((x) => x as T).catch(() => null);
  const [code, name, symbol, decimals, supply, owner, getOwner, impl, block, pairs] = await Promise.all([
    c.getCode({ address: a as Address }).catch(() => null),
    call<string>("name"),
    call<string>("symbol"),
    call<number>("decimals"),
    call<bigint>("totalSupply"),
    call<string>("owner"),
    call<string>("getOwner"),
    c.getStorageAt({ address: a as Address, slot: IMPL_SLOT }).catch(() => null),
    c.getBlockNumber(),
    ds<DsPair[]>(`/token-pairs/v1/${ELYSIUM.feed}/${a.toLowerCase()}`),
  ]);
  if (!code || code === "0x") return { address: a.toLowerCase(), error: "No contract at this address on Elysium." };
  const dec = decimals ?? 18;
  const own = (owner ?? getOwner)?.toLowerCase() ?? null;
  const proxy = impl && !/^0x0+$/.test(impl) ? `0x${impl.slice(-40)}` : null;
  const body = code.toLowerCase();
  const levers = LEVERS.filter((l) => body.includes(l.sel)).map((l) => l.what);
  const list = (pairs ?? []).filter((p) => (p as DsPair & { chainId?: string }).chainId === ELYSIUM.feed);
  const liquidity = list.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0);
  const volume = list.reduce((s, p) => s + (p.volume?.h24 ?? 0), 0);
  const created = list.reduce<number | null>((m, p) => (p.pairCreatedAt && (!m || p.pairCreatedAt < m) ? p.pairCreatedAt : m), null);
  const ageH = created ? (Date.now() - created) / 3_600_000 : null;
  // a simulated buy and sell on the deepest pools (V2, V3 and forks, the v4 managers): nothing is sent
  const sell = await elySellTest(a.toLowerCase(), list).catch(() => ({ result: "unknown" as const, reason: "The simulation could not run.", runs: [] }));

  const checks: ECheck[] = [
    own === null
      ? { id: "owner", name: "Owner", result: "pass", reason: "The contract has no owner function." }
      : own === ZERO || own === "0x000000000000000000000000000000000000dead"
        ? { id: "owner", name: "Owner", result: "pass", reason: "Ownership was renounced." }
        : { id: "owner", name: "Owner", result: levers.length ? "warn" : "pass", reason: `Owned by ${own}.${levers.length ? " The owner keeps levers in the code (below)." : ""}` },
    { id: "levers", name: "What the code can do", result: levers.some((l) => /mint|block|stopped/.test(l)) ? (own && own !== ZERO ? "fail" : "warn") : levers.length ? "warn" : "pass", reason: levers.length ? levers.join("; ") : "No mint, pause, block list or fee switch found in the code." },
    { id: "proxy", name: "Upgradeable", result: proxy ? "warn" : "pass", reason: proxy ? `A proxy: its code can be swapped (implementation ${proxy}).` : "Not an upgradeable proxy." },
    { id: "liquidity", name: "Liquidity", result: liquidity >= 50_000 ? "pass" : liquidity >= 5_000 ? "warn" : liquidity > 0 ? "fail" : "unknown", reason: liquidity ? `$${Math.round(liquidity).toLocaleString("en-US")} across ${list.length} pool${list.length === 1 ? "" : "s"}.` : "No pool found." },
    { id: "age", name: "Pool age", result: ageH === null ? "unknown" : ageH >= 72 ? "pass" : ageH >= 6 ? "warn" : "fail", reason: ageH === null ? "Unknown." : `The first pool opened ${ageH < 1 ? "less than an hour" : ageH < 48 ? `${Math.round(ageH)} hour${Math.round(ageH) === 1 ? "" : "s"}` : `${Math.round(ageH / 24)} days`} ago.` },
    { id: "sell", name: "Sell test", result: sell.result, reason: sell.reason },
  ];
  return {
    address: a.toLowerCase(),
    chain: ELYSIUM.name,
    block: block.toString(),
    name: name ?? null,
    symbol: symbol ?? null,
    decimals: dec,
    supply: supply !== null && supply !== undefined ? Number(supply) / 10 ** dec : null,
    owner: own,
    proxy,
    liquidity,
    volume,
    pools: list.map((p) => ({ pair: p.pairAddress, venue: venue(p.dexId), kind: (p.labels ?? [])[0] ?? null, quote: p.quoteToken.symbol, liquidity: p.liquidity?.usd ?? 0, volume: p.volume?.h24 ?? 0, price: p.priceUsd ? Number(p.priceUsd) : null, buys: p.txns?.h24?.buys ?? 0, sells: p.txns?.h24?.sells ?? 0, created: p.pairCreatedAt ?? null })).sort((x, y) => y.liquidity - x.liquidity),
    checks,
    sim: sell.runs,
    read: "Read from the Elysium chain at the latest block; pools from the market read of each pair.",
  };
}
