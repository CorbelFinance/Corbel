/**
 * Elysium, the deeper reads: a simulated buy and sell on each kind of pool (V2 pairs, V3 pools and their forks, and
 * the chain's three v4 pool managers, the launchpad's among them), one-way quotes across every pool of a token, the
 * holders from the token's own transfer log, and the radar of new pools (including pools created on chain that the
 * market read has not listed yet). Everything is an eth_call with state overrides or a log read: nothing is sent.
 */
import { decodeFunctionResult, encodeFunctionData, parseEther, type Address, type Hex } from "viem";
import { balanceSlot, redact, SIM_ADDRESS, SIM_FROM, TRUST_SIM_ABI, TRUST_SIM_RUNTIME } from "@corbel/data/chain";
import { ELYSIUM, elyClient, elyReady } from "./elysium";
import type { DsPair } from "./pairs";
import { keepSnap, loadSnap } from "./snapshot";

/** The chain's v4 pool managers, each found from the Initialize event of a live pool (2026-11-27). */
export const ELY_MANAGERS: Record<string, string> = {
  "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1": "Uniswap v4",
  "0x5fb015a49f5b35073f9ce01c2adb287a75f89600": "elyspump (launchpad)",
  "0xb308b5df891c300a5f5a5b8fdbc30108ba842490": "Kleos v4",
};
const T_INIT = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
const T_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";
const WRAPPED = "0xba876237b0f021a6c6d852d6c26e107997cc5e81"; // WHYPE (kept literal: elysium.ts imports this module)
const FUND = `0x${(10n ** 30n).toString(16).padStart(64, "0")}` as Hex;
const DEC = [{ type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] }] as const;
const STAGES = ["ok", "funding", "buy-reverted", "transfer-reverted", "sell-reverted"] as const;

type Key = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
const keys = new Map<string, { manager: string; key: Key } | null>();

/** A v4 pool id → its manager and key, from the Initialize event (any of the three managers). */
export async function elyPoolKey(id: string): Promise<{ manager: string; key: Key } | null> {
  const k = id.toLowerCase();
  if (keys.has(k)) return keys.get(k)!;
  let out: { manager: string; key: Key } | null = null;
  try {
    const logs = (await elyClient().request({ method: "eth_getLogs", params: [{ address: Object.keys(ELY_MANAGERS), fromBlock: "0x0", toBlock: "latest", topics: [T_INIT, k] }] } as never)) as { address: string; topics: string[]; data: string }[];
    const l = logs[0];
    if (l) {
      const w = (i: number) => l.data.slice(2 + i * 64, 2 + (i + 1) * 64);
      const tick = Number(BigInt.asIntN(24, BigInt(`0x${w(1)}`)));
      out = { manager: l.address.toLowerCase(), key: { currency0: `0x${l.topics[2]!.slice(26)}` as Address, currency1: `0x${l.topics[3]!.slice(26)}` as Address, fee: Number(BigInt(`0x${w(0)}`)), tickSpacing: tick, hooks: `0x${w(2).slice(24)}` as Address } };
    }
  } catch (e) {
    console.error("[elysium] pool key", redact(e));
    return null; // not cached: the node may have been busy
  }
  keys.set(k, out);
  return out;
}

/** What kind of pool an address is: a V2 pair (getReserves) or a V3-style pool (slot0). */
const kinds = new Map<string, "v2" | "v3" | null>();
async function kindOf(pool: string): Promise<"v2" | "v3" | null> {
  const p = pool.toLowerCase();
  if (kinds.has(p)) return kinds.get(p)!;
  const c = elyClient();
  const ok = (data: Hex) => c.call({ to: p as Address, data }).then((r) => !!r.data && r.data.length >= 130).catch(() => false);
  const k = (await ok("0x3850c7bd")) ? "v3" : (await ok("0x0902f1ac")) ? "v2" : null;
  kinds.set(p, k);
  return k;
}

export type ElySim = { pool: string; venue: string; kind: "v2" | "v3" | "v4"; base: string; stage: string; buyTax: number | null; sellTax: number | null; roundTrip: number | null; reason: string | null };
const loss = (exp: bigint, got: bigint) => (exp > 0n ? Math.max(0, 1 - Number((got * 1_000_000n) / exp) / 1_000_000) : null);

async function amountOf(base: string): Promise<{ amount: bigint; wrap: boolean; label: string }> {
  const b = base.toLowerCase();
  if (b === ZERO) return { amount: parseEther("0.05"), wrap: false, label: "HYPE" };
  if (b === WRAPPED) return { amount: parseEther("0.05"), wrap: true, label: "WHYPE" };
  const d = Number(await elyClient().readContract({ address: base as Address, abi: DEC, functionName: "decimals" }).catch(() => 18));
  return { amount: 10n * 10n ** BigInt(d), wrap: false, label: "base" }; // ten units of a stable or quote token
}

async function call(fn: string, args: readonly unknown[], base: string, wrap: boolean): Promise<{ data: Hex | null; error: string | null }> {
  const c = elyClient();
  const ov: { address: Address; code?: Hex; balance?: bigint; stateDiff?: { slot: Hex; value: Hex }[] }[] = [{ address: SIM_ADDRESS as Address, code: TRUST_SIM_RUNTIME as Hex, balance: parseEther("100") }];
  if (base.toLowerCase() !== ZERO && !wrap) {
    const s = await balanceSlot(c, base as Address);
    if (!s) return { data: null, error: "Could not fund the pool's other side for a simulation." };
    ov.push({ address: s.address, stateDiff: [{ slot: s.slot, value: FUND }] });
  }
  try {
    const r = await c.call({ account: SIM_FROM as Address, to: SIM_ADDRESS as Address, data: encodeFunctionData({ abi: TRUST_SIM_ABI, functionName: fn, args } as never), gas: 30_000_000n, stateOverride: ov });
    return { data: r.data ?? null, error: null };
  } catch (e) {
    return { data: null, error: redact((e as { shortMessage?: string }).shortMessage ?? "simulation call failed") };
  }
}

function readSim(fn: string, data: Hex): { v: bigint[]; stage: string; reason: string | null } {
  const [v, s, why] = decodeFunctionResult({ abi: TRUST_SIM_ABI, functionName: fn, data } as never) as unknown as [bigint[], number, Hex];
  let reason: string | null = null;
  if (why && why !== "0x") {
    try {
      reason = why.startsWith("0x08c379a0") ? Buffer.from(why.slice(138), "hex").toString("utf8").replace(/\0+$/, "") : `custom error ${why.slice(0, 10)}`;
    } catch {
      reason = why.slice(0, 10);
    }
  }
  return { v: [...v], stage: STAGES[s] ?? "call-failed", reason };
}

/** One buy and sell on one pool. */
export async function elySimPool(p: DsPair, token: string): Promise<ElySim | null> {
  const t = token.toLowerCase(), base = (p.baseToken.address.toLowerCase() === t ? p.quoteToken.address : p.baseToken.address).toLowerCase();
  const venue = /^0x[0-9a-f]{40}$/i.test(p.dexId) ? "other DEX" : p.dexId;
  const otherSym = (p.baseToken.address.toLowerCase() === t ? p.quoteToken.symbol : p.baseToken.symbol) || "base";
  const head = { pool: p.pairAddress, venue, base };
  if (p.pairAddress.length === 66) {
    const pk = await elyPoolKey(p.pairAddress);
    if (!pk) return null;
    const t1 = pk.key.currency1.toLowerCase() === t;
    const b = (t1 ? pk.key.currency0 : pk.key.currency1).toLowerCase();
    const { amount } = await amountOf(b);
    const label = b === ZERO ? "HYPE" : otherSym;
    const r = await call("simV4", [pk.manager, pk.key, t1, amount], b, false);
    if (!r.data) return { ...head, kind: "v4", base: label, stage: "call-failed", buyTax: null, sellTax: null, roundTrip: null, reason: r.error };
    const s = readSim("simV4", r.data);
    return { ...head, venue: ELY_MANAGERS[pk.manager] ?? venue, kind: "v4", base: label, stage: s.stage, buyTax: s.v[0]! > 0n && s.v[1]! > 0n ? loss(s.v[0]!, s.v[1]!) : null, sellTax: s.stage === "ok" ? loss(s.v[2]!, s.v[3]!) : null, roundTrip: s.stage === "ok" ? loss(amount, s.v[5]!) : null, reason: s.reason };
  }
  const k = await kindOf(p.pairAddress);
  if (!k) return null;
  const { amount, wrap } = await amountOf(base);
  const label = otherSym;
  const fn = k === "v2" ? "simV2" : "simV3";
  const r = await call(fn, [base, wrap, p.pairAddress, t, amount], base, wrap);
  if (!r.data) return { ...head, kind: k, base: label, stage: "call-failed", buyTax: null, sellTax: null, roundTrip: null, reason: r.error };
  const s = readSim(fn, r.data);
  return { ...head, kind: k, base: label, stage: s.stage, buyTax: s.v[0]! > 0n && s.v[1]! > 0n ? loss(s.v[0]!, s.v[1]!) : null, sellTax: s.stage === "ok" ? loss(s.v[2]!, s.v[3]!) : null, roundTrip: s.stage === "ok" ? loss(amount, s.v[5]!) : null, reason: s.reason };
}

/** The sell test of a token: its three deepest pools, each simulated; the verdict follows the deepest that answered. */
export async function elySellTest(token: string, pairs: DsPair[]): Promise<{ result: "pass" | "warn" | "fail" | "unknown"; reason: string; runs: ElySim[] }> {
  if (!(await elyReady())) return { result: "unknown", reason: "Elysium reads are paused.", runs: [] };
  const deep = [...pairs].filter((p) => (p.liquidity?.usd ?? 0) >= 500).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0)).slice(0, 3);
  const runs = (await Promise.all(deep.map((p) => elySimPool(p, token).catch(() => null)))).filter((x): x is ElySim => !!x);
  const pct = (x: number | null) => (x === null ? "?" : `${(x * 100).toFixed(1)}%`);
  const main = runs.find((r) => r.stage !== "call-failed");
  if (!main) return { result: "unknown", reason: runs[0]?.reason ? `The simulation could not run: ${runs[0].reason}` : "No pool could be simulated.", runs };
  if (main.stage === "sell-reverted" || main.stage === "transfer-reverted") return { result: "fail", reason: `A buy works but the sell reverts on ${main.venue}${main.reason ? ` (${main.reason})` : ""}. Holders may not be able to sell.`, runs };
  if (main.stage === "buy-reverted") return { result: "warn", reason: `The buy itself reverts on ${main.venue}${main.reason ? ` (${main.reason})` : ""}.`, runs };
  const tax = Math.max(main.buyTax ?? 0, main.sellTax ?? 0);
  return { result: tax > 0.1 ? "fail" : tax > 0.02 || (main.roundTrip ?? 0) > 0.15 ? "warn" : "pass", reason: `Bought and sold back on ${main.venue}: buy tax ${pct(main.buyTax)}, sell tax ${pct(main.sellTax)}, round trip lost ${pct(main.roundTrip)} (pool fees and price impact included).`, runs };
}

/** One-way quotes on every pool of a token: buy it with `amount` of the other side, or sell `amount` of it. */
export async function elyQuotes(token: string, pairs: DsPair[], side: "buy" | "sell", human: number) {
  const t = token.toLowerCase();
  const c = elyClient();
  const tokDec = Number(await c.readContract({ address: t as Address, abi: DEC, functionName: "decimals" }).catch(() => 18));
  // one unit to compare: pools against HYPE (native or wrapped) when there are any, and never an empty pool
  const sym = (p: DsPair) => (p.baseToken.address.toLowerCase() === t ? p.quoteToken.symbol : p.baseToken.symbol) ?? "";
  const live = pairs.filter((p) => (p.liquidity?.usd ?? 0) >= 10);
  const hype = live.filter((p) => /^W?HYPE$/i.test(sym(p)));
  const use = hype.length ? hype : live;
  const rows = await Promise.all(
    [...use].sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0)).slice(0, 8).map(async (p) => {
      const other = (p.baseToken.address.toLowerCase() === t ? p.quoteToken : p.baseToken) as { address: string; symbol: string };
      const o = other.address.toLowerCase();
      const oDec = o === ZERO || o === WRAPPED ? 18 : Number(await c.readContract({ address: o as Address, abi: DEC, functionName: "decimals" }).catch(() => 18));
      const inTok = side === "buy" ? o : t, outDec = side === "buy" ? tokDec : oDec;
      const amount = BigInt(Math.round(human * 1e6)) * 10n ** BigInt(side === "buy" ? oDec : tokDec) / 1_000_000n;
      const venue = /^0x[0-9a-f]{40}$/i.test(p.dexId) ? "other DEX" : p.dexId;
      const base = { pool: p.pairAddress, venue, with: other.symbol, other: o, url: (p as DsPair & { url?: string }).url ?? null, liquidity: p.liquidity?.usd ?? 0 };
      try {
        let fn: string, args: readonly unknown[], fundTok = inTok, wrap = false, venueName = venue;
        if (p.pairAddress.length === 66) {
          const pk = await elyPoolKey(p.pairAddress);
          if (!pk) return { ...base, out: null, error: "pool key not found" };
          fn = "quoteV4";
          args = [pk.manager, pk.key, pk.key.currency0.toLowerCase() === inTok, amount];
          venueName = ELY_MANAGERS[pk.manager] ?? venue;
        } else {
          const k = await kindOf(p.pairAddress);
          if (!k) return { ...base, out: null, error: "unknown pool type" };
          wrap = inTok === WRAPPED;
          fn = k === "v2" ? "quoteV2" : "quoteV3";
          args = [p.pairAddress, inTok, amount, wrap];
          if (wrap) fundTok = ZERO;
        }
        const r = await call(fn, args, fundTok, wrap);
        if (!r.data) return { ...base, venue: venueName, out: null, error: r.error };
        const [out, gas, st] = decodeFunctionResult({ abi: TRUST_SIM_ABI, functionName: fn, data: r.data } as never) as unknown as [bigint, bigint, number];
        return { ...base, venue: venueName, out: st === 0 ? Number(out) / 10 ** outDec : null, gas: Number(gas), error: st === 0 ? null : "the swap reverted" };
      } catch (e) {
        return { ...base, out: null, error: redact(e) };
      }
    }),
  );
  return rows.sort((a, b) => (b.out ?? -1) - (a.out ?? -1));
}

// ---------- holders, from the token's own transfer log ----------
// Balances are kept per token with the block they were read to: the first read starts at the block the contract was
// created in (found by a search over eth_getCode) and reads it in four lanes of adaptive windows; every later read only adds the
// blocks since. Two requests for one token share the same read.
type Book = { bal: Map<string, bigint>; head: number; logs: number; start: number };
const books = new Map<string, Book>();
const reading = new Map<string, Promise<unknown>>();
const holderCache = new Map<string, { at: number; v: unknown }>();
type BookSnap = { at: number; head: number; logs: number; start: number; bal: [string, string][] };
const bookSaved = new Map<string, number>();
/** Books kept: the warm loop's ten busiest tokens and a few that visitors opened; the oldest goes first. */
const BOOKS_MAX = 16;
void import("./memWatch").then(({ memSizer, memRelief }) => {
  memSizer("elyBooks", () => books.size);
  memSizer("elyBookEntries", () => [...books.values()].reduce((s, b) => s + b.bal.size, 0));
  // under memory pressure: keep the three books read last, the rest are read again on the next ask
  memRelief("elyBooks", () => {
    for (const k of [...books.keys()].slice(0, Math.max(0, books.size - 3))) books.delete(k);
    holderCache.clear();
  });
});

/** The first block where the token has code; 0 when the node cannot answer for old blocks. */
async function bornAt(t: string, head: number): Promise<number> {
  const c = elyClient();
  const has = async (b: number) => ((await c.getCode({ address: t as Address, blockNumber: BigInt(b) })) ?? "0x").length > 2;
  try {
    if (!(await has(head))) return 0;
    if (await has(1)) return 0;
    let lo = 1, hi = head;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (await has(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  } catch {
    return 0;
  }
}

async function readTransfers(t: string, book: Book, from: number, to: number) {
  const c = elyClient();
  // each answer is folded into the balances as soon as it arrives and dropped: a token with a million transfers
  // never sits in memory as a million log objects
  const fold = (l: { topics: string[]; data: string }[]) => {
    for (const x of l) {
      if (x.topics.length < 3) continue;
      const v = BigInt(x.data === "0x" ? 0 : x.data.slice(0, 66)), f = `0x${x.topics[1]!.slice(26)}`, to2 = `0x${x.topics[2]!.slice(26)}`;
      // an address that sold out is dropped: a busy token's book keeps holders, not everyone who ever touched it
      const fb = (book.bal.get(f) ?? 0n) - v;
      if (fb === 0n) book.bal.delete(f);
      else book.bal.set(f, fb);
      book.bal.set(to2, (book.bal.get(to2) ?? 0n) + v);
      book.logs++;
    }
  };
  // Four lanes over the range, each walking forward with a window that follows the token's traffic: a window that came
  // back with many transfers is halved for the next request, a quiet one doubled. A busy token's 200,000-block answer
  // was hundreds of megabytes of JSON, and eight of them at once ran the server out of memory. The public node answers
  // at most 10,000 logs per call, so a window aims below that.
  const MAX_LOGS = 7_000, MIN_W = 500, MAX_W = 400_000;
  const lane = async (from0: number, to0: number) => {
    let a = from0, w = 20_000;
    while (a <= to0) {
      const z = Math.min(to0, a + w - 1);
      let l: { topics: string[]; data: string }[];
      try {
        l = (await c.request({ method: "eth_getLogs", params: [{ address: t, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${z.toString(16)}`, topics: [T_TRANSFER] }] } as never)) as { topics: string[]; data: string }[];
      } catch {
        // too many results or a busy node: a smaller window, then give up below the floor
        if (w <= MIN_W) throw new Error("The node would not give the transfer log.");
        w = Math.max(MIN_W, Math.floor(w / 4));
        continue;
      }
      fold(l);
      const n = l.length;
      l = [];
      a = z + 1;
      w = n > MAX_LOGS ? Math.max(MIN_W, Math.floor(w / 2)) : n < MAX_LOGS / 8 ? Math.min(MAX_W, w * 2) : w;
    }
  };
  const span = to - from + 1;
  const lanes = span > 60_000 ? 4 : 1;
  const step = Math.ceil(span / lanes);
  await Promise.all(Array.from({ length: lanes }, (_, i) => [from + i * step, Math.min(to, from + (i + 1) * step - 1)] as const).filter(([x, y]) => x <= y).map(([x, y]) => lane(x, y)));
}

export async function elyHolders(token: string, pools: string[]) {
  const t = token.toLowerCase();
  const hit = holderCache.get(t);
  if (hit && Date.now() - hit.at < 120_000) return hit.v;
  const run = reading.get(t);
  if (run) return run;
  const p = holdersNow(t, pools).finally(() => reading.delete(t));
  reading.set(t, p);
  return p;
}

async function holdersNow(t: string, pools: string[]) {
  const c = elyClient();
  const head = Number(await c.getBlockNumber());
  let book = books.get(t);
  // after a restart: the book saved on disk, then only the blocks since (a busy token's first read is ~10 minutes)
  if (!book) {
    const saved = loadSnap<BookSnap>(`ely-book-${t}`);
    if (saved && saved.bal.length) book = { bal: new Map(saved.bal.map(([a, v]) => [a, BigInt(v)])), head: saved.head, logs: saved.logs, start: saved.start };
  }
  if (!book) {
    const start = await bornAt(t, head);
    const fresh: Book = { bal: new Map(), head: start - 1, logs: 0, start };
    await readTransfers(t, fresh, start, head);
    fresh.head = head;
    book = fresh;
  } else if (head > book.head) {
    // a copy, so a failed read never leaves half a range in the book
    const next: Book = { ...book, bal: new Map(book.bal) };
    await readTransfers(t, next, book.head + 1, head);
    next.head = head;
    book = next;
  }
  // re-inserted so the map's order is "read last" order
  books.delete(t);
  books.set(t, book);
  // on disk for the next restart, at most every ten minutes per token
  if (Date.now() - (bookSaved.get(t) ?? 0) > 600_000) {
    bookSaved.set(t, Date.now());
    const b = book;
    keepSnap<BookSnap>(`ely-book-${t}`, { at: Date.now(), head: b.head, logs: b.logs, start: b.start, bal: [...b.bal].filter(([, v]) => v !== 0n).map(([a, v]) => [a, v.toString()]) });
  }
  while (books.size > BOOKS_MAX) books.delete(books.keys().next().value!);
  const bal = book.bal, logs = book.logs;
  const dec = Number(await c.readContract({ address: t as Address, abi: DEC, functionName: "decimals" }).catch(() => 18));
  const supply = [...bal.entries()].filter(([a]) => a !== ZERO).reduce((s, [, v]) => s + (v > 0n ? v : 0n), 0n);
  const poolSet = new Set([...pools.map((p) => p.toLowerCase()), ...Object.keys(ELY_MANAGERS)]);
  const rows = [...bal.entries()].filter(([a, v]) => a !== ZERO && v > 0n).sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
  const label = (a: string) => (a === DEAD ? "burned" : poolSet.has(a) ? ELY_MANAGERS[a] ? `${ELY_MANAGERS[a]} pool manager` : "pool" : null);
  const share = (v: bigint) => (supply > 0n ? Number((v * 1_000_000n) / supply) / 10_000 : 0);
  const top = rows.slice(0, 25).map(([a, v]) => ({ address: a, amount: Number(v) / 10 ** dec, share: share(v), label: label(a) }));
  const people = rows.filter(([a]) => !label(a));
  const v = {
    at: Date.now(), block: head, transfers: logs, holders: rows.length,
    top10People: people.slice(0, 10).reduce((s, [, x]) => s + share(x), 0),
    inPools: rows.filter(([a]) => poolSet.has(a)).reduce((s, [, x]) => s + share(x), 0),
    burned: share(bal.get(DEAD) ?? 0n),
    top,
  };
  holderCache.set(t, { at: Date.now(), v });
  if (holderCache.size > 300) holderCache.delete(holderCache.keys().next().value!);
  return v;
}

// ---------- radar: the newest pools ----------
let radarCache: { at: number; v: unknown } | null = null;
let radarRun: Promise<unknown> | null = null;
export async function elyRadar(pairs: DsPair[]) {
  if (radarCache && Date.now() - radarCache.at < 120_000) return radarCache.v;
  // an answer up to 15 minutes old goes out at once while a fresh read runs behind it
  if (radarCache && Date.now() - radarCache.at < 900_000) {
    radarRun ??= radarNow(pairs).finally(() => (radarRun = null));
    radarRun.catch(() => undefined);
    return radarCache.v;
  }
  radarRun ??= radarNow(pairs).finally(() => (radarRun = null));
  return radarRun;
}

async function radarNow(pairs: DsPair[]) {
  const listed = [...pairs].filter((p) => p.pairCreatedAt).sort((a, b) => (b.pairCreatedAt ?? 0) - (a.pairCreatedAt ?? 0)).slice(0, 60).map((p) => {
    const w = [ELYSIUM.wrapped, ZERO].includes(p.baseToken.address.toLowerCase());
    const tk = w ? p.quoteToken : p.baseToken;
    return { at: p.pairCreatedAt!, token: tk.address.toLowerCase(), symbol: tk.symbol, venue: /^0x[0-9a-f]{40}$/i.test(p.dexId) ? "other DEX" : p.dexId, pool: p.pairAddress, liquidity: p.liquidity?.usd ?? 0, volume: p.volume?.h24 ?? 0, buys: p.txns?.h24?.buys ?? 0, sells: p.txns?.h24?.sells ?? 0, listed: true };
  });
  // pools born on chain in the last ~12 hours on any v4 manager, before the market read lists them
  const fresh: { at: number; pool: string; venue: string; currency0: string; currency1: string; block: number }[] = [];
  try {
    const c = elyClient(), head = Number(await c.getBlockNumber());
    const logs = (await c.request({ method: "eth_getLogs", params: [{ address: Object.keys(ELY_MANAGERS), fromBlock: `0x${Math.max(0, head - 45_000).toString(16)}`, toBlock: "latest", topics: [T_INIT] }] } as never)) as { address: string; topics: string[]; blockNumber: string }[];
    const known = new Set(pairs.map((p) => p.pairAddress.toLowerCase()));
    for (const l of logs.slice(-80)) {
      if (known.has(l.topics[1]!.toLowerCase())) continue;
      const b = await c.getBlock({ blockNumber: BigInt(l.blockNumber) }).catch(() => null);
      fresh.push({ at: b ? Number(b.timestamp) * 1000 : 0, pool: l.topics[1]!, venue: ELY_MANAGERS[l.address.toLowerCase()] ?? "v4", currency0: `0x${l.topics[2]!.slice(26)}`, currency1: `0x${l.topics[3]!.slice(26)}`, block: Number(l.blockNumber) });
    }
  } catch (e) {
    console.error("[elysium] radar logs", redact(e));
  }
  const v = { at: Date.now(), listed, fresh: fresh.sort((a, b) => b.at - a.at).slice(0, 40) };
  radarCache = { at: Date.now(), v };
  return v;
}
