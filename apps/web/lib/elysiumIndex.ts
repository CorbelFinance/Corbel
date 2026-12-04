/**
 * Elysium's launch index: every pool created on the three v4 pool managers (Uniswap v4, the elyspump launchpad,
 * Kleos), read from their Initialize events, with the wallet that signed each creation. The first read walks the
 * chain once; every later read adds the blocks since. Kept on disk next to the other snapshots, so a restart does
 * not read the chain again. Launch analytics and the creator dossier answer from it on Elysium.
 */
import { type Address, type PublicClient } from "viem";
import { ELYSIUM, elyClient, elyPairs } from "./elysium";
import { ELY_MANAGERS } from "./elysiumDeep";
import { keepSnap, loadSnap } from "./snapshot";

const T_INIT = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
const NATIVE = "0x0000000000000000000000000000000000000000";
const BASES = new Set([NATIVE, ELYSIUM.wrapped]);

export type ElyPool = { id: string; manager: string; venue: string; currency0: string; currency1: string; hooks: string | null; block: number; tx: string; launcher: string | null };
type Snap = { at: number; head: number; pools: ElyPool[] };

const G = globalThis as unknown as { __corbelElyIndex?: { snap: Snap; running: Promise<void> | null } };
const box = (G.__corbelElyIndex ??= { snap: loadSnap<Snap>("ely-index") ?? { at: 0, head: 0, pools: [] }, running: null });
void import("./memWatch").then(({ memSizer }) => memSizer("elyIndexPools", () => box.snap.pools.length));

type Log = { topics: string[]; data: string; blockNumber: string; transactionHash: string; address: string };

async function logs(c: PublicClient, from: number, to: number): Promise<Log[]> {
  try {
    return (await c.request({ method: "eth_getLogs", params: [{ address: Object.keys(ELY_MANAGERS), topics: [T_INIT], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }] } as never)) as Log[];
  } catch (e) {
    if (to - from < 1_000) {
      console.error("[elysium index] logs", from, to, e instanceof Error ? e.message.slice(0, 200) : String(e));
      throw e;
    }
    const mid = Math.floor((from + to) / 2);
    return [...(await logs(c, from, mid)), ...(await logs(c, mid + 1, to))];
  }
}

/** Reads the blocks since the last read; then fills in, a few at a time, the wallet behind each new pool. */
export function elyIndexRefresh(): Promise<void> {
  box.running ??= (async () => {
    const c = elyClient();
    const head = Number(await c.getBlockNumber());
    const from = box.snap.head ? box.snap.head + 1 : 0;
    if (head > from) {
      const step = 100_000;
      const got: ElyPool[] = [];
      for (let a = from; a <= head; a += step) {
        for (const l of await logs(c, a, Math.min(head, a + step - 1))) {
          const word = (i: number) => l.data.slice(2 + i * 64, 2 + (i + 1) * 64);
          const hooks = `0x${word(2).slice(24)}`.toLowerCase();
          got.push({ id: l.topics[1]!.toLowerCase(), manager: l.address.toLowerCase(), venue: ELY_MANAGERS[l.address.toLowerCase()] ?? "v4", currency0: `0x${l.topics[2]!.slice(26)}`.toLowerCase(), currency1: `0x${l.topics[3]!.slice(26)}`.toLowerCase(), hooks: hooks === NATIVE ? null : hooks, block: Number(l.blockNumber), tx: l.transactionHash, launcher: null });
        }
      }
      const seen = new Set(box.snap.pools.map((p) => p.id));
      box.snap = { at: Date.now(), head, pools: [...box.snap.pools, ...got.filter((p) => !seen.has(p.id))] };
      console.log("[elysium index]", { pools: box.snap.pools.length, head });
      // kept on disk at once: a restart during the slower naming pass below does not lose the scan
      keepSnap("ely-index", box.snap);
    }
    // the creator of each pool: the signer of the transaction that made it. One read per transaction (a launch often
    // makes several pools), a hundred per request, four requests at a time, up to 20,000 per pass
    const want = new Map<string, ElyPool[]>();
    for (const p of box.snap.pools) if (!p.launcher) (want.get(p.tx) ?? want.set(p.tx, []).get(p.tx)!).push(p);
    const txs = [...want.keys()].slice(0, 20_000);
    const url = (process.env.ELYSIUM_RPC_URLS ?? process.env.ELYSIUM_RPC ?? "").split(",").map((x) => x.trim()).filter(Boolean)[0] || "https://rpc.elysium.kinetiq.xyz";
    const batch = async (hs: string[]) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(hs.map((h, i) => ({ jsonrpc: "2.0", id: i, method: "eth_getTransactionByHash", params: [h] }))), signal: AbortSignal.timeout(30_000) });
      const j = (await r.json()) as { id: number; result?: { from?: string } | null }[] | { error?: { message?: string } };
      if (!Array.isArray(j)) {
        console.error("[elysium index] batch", hs.length, JSON.stringify(j).slice(0, 160));
        return;
      }
      for (const x of j) {
        const from = x.result?.from?.toLowerCase();
        if (from) for (const p of want.get(hs[x.id]!) ?? []) p.launcher = from;
      }
    };
    // the public node takes batches of a few dozen calls: 25 per request, four requests at a time
    for (let i = 0; i < txs.length; i += 100) await Promise.all([0, 25, 50, 75].map((o) => txs.slice(i + o, i + o + 25)).filter((x) => x.length).map((x) => batch(x).catch((e: unknown) => console.error("[elysium index] batch", e instanceof Error ? e.message.slice(0, 120) : String(e)))));
    box.snap = { ...box.snap, at: Date.now() };
    keepSnap("ely-index", box.snap);
  })().finally(() => (box.running = null));
  return box.running;
}

/** The index now; a first call starts the read and waits up to `wait` ms for it. */
export async function elyIndex(wait = 20_000): Promise<Snap> {
  const run = elyIndexRefresh().catch((e: unknown) => console.error("[elysium index]", e instanceof Error ? e.message.slice(0, 200) : String(e)));
  if (!box.snap.head) await Promise.race([run, new Promise((ok) => setTimeout(ok, wait))]);
  return box.snap;
}

const tokenOf = (p: { currency0: string; currency1: string }) => (BASES.has(p.currency0) ? p.currency1 : p.currency0);
const baseOf = (p: { currency0: string; currency1: string }, stables: Set<string>) => {
  const s = new Set([p.currency0, p.currency1]);
  return s.has(NATIVE) ? "HYPE" : s.has(ELYSIUM.wrapped) ? "WHYPE" : [...s].some((x) => stables.has(x)) ? "USD" : "other";
};

/** Liquidity now, by pool id, from the market read of Elysium: > 0 trading, 0 emptied, missing = not listed. */
async function liveness() {
  const pairs = await elyPairs().catch(() => []);
  return new Map(pairs.map((p) => [p.pairAddress.toLowerCase(), p.liquidity?.usd ?? 0]));
}

/** /api/launches on Elysium, in the shape of Robinhood Chain's launch statistics. */
export async function elyLaunchesBody(bps: number) {
  const s = await elyIndex();
  const live = await liveness();
  const { elyTokens } = await import("./elysium");
  const stables = new Set((await elyTokens()).rows.filter((r) => /^(USDC|USDT0?|USDH|USDe)$/i.test(r.symbol)).map((r) => r.address));
  const bph = Math.round(bps * 3600);
  const hours = Array.from({ length: 48 }, (_, i) => ({ ago: i, v2: 0, v4: 0 }));
  const venue = new Map<string, number>(), hooks = new Map<string, number>();
  const by = new Map<string, { n: number; dead: number; known: number; last: number }>();
  let funded = 0, drained = 0, v4Live = 0;
  for (const p of s.pools) {
    const h = Math.floor((s.head - p.block) / bph);
    if (h >= 0 && h < 48) hours[h]!.v4++;
    const label = `${p.venue} · ${baseOf(p, stables)}${p.hooks ? " · hook" : ""}`;
    venue.set(label, (venue.get(label) ?? 0) + 1);
    if (p.hooks) hooks.set(p.hooks, (hooks.get(p.hooks) ?? 0) + 1);
    const liq = live.get(p.id);
    const dead = liq === undefined ? null : liq > 1 ? 0 : 1;
    if (dead !== null) funded++;
    if (dead === 1) drained++;
    if (dead === 0) v4Live++;
    if (p.launcher) {
      const l = by.get(p.launcher) ?? { n: 0, dead: 0, known: 0, last: 0 };
      l.n++;
      if (dead !== null) l.known++;
      if (dead === 1) l.dead++;
      l.last = Math.max(l.last, p.block);
      by.set(p.launcher, l);
    }
  }
  const buckets = [
    { label: "1 launch", min: 1, max: 1, pools: 0, wallets: 0 },
    { label: "2–5", min: 2, max: 5, pools: 0, wallets: 0 },
    { label: "6–20", min: 6, max: 20, pools: 0, wallets: 0 },
    { label: "21–100", min: 21, max: 100, pools: 0, wallets: 0 },
    { label: "100+", min: 101, max: Infinity, pools: 0, wallets: 0 },
  ];
  for (const l of by.values()) {
    const b = buckets.find((x) => l.n >= x.min && l.n <= x.max)!;
    b.pools += l.n;
    b.wallets++;
  }
  return {
    chain: "elysium",
    head: s.head,
    low: s.pools.reduce((m, p) => Math.min(m, p.block), s.head),
    pools: s.pools.length,
    launchers: by.size,
    hours,
    venues: [...venue.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n),
    concentration: buckets.map(({ label, pools, wallets }) => ({ label, pools, wallets })),
    topLaunchers: [...by.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 12).map(([address, l]) => ({ address, ...l })),
    topHooks: [...hooks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([address, n]) => ({ address, n })),
    liveness: { v2Known: 0, v2Dead: 0, v4Live, funded, drained, empty: s.pools.length - funded },
    bps,
    named: s.pools.filter((p) => p.launcher).length,
  };
}

/** /api/creator on Elysium: every pool this wallet created on a v4 manager, by token, and what became of each. */
export async function elyCreatorBody(addr: string) {
  const a = addr.toLowerCase();
  const s = await elyIndex();
  const live = await liveness();
  const { elyTokens } = await import("./elysium");
  const meta = new Map((await elyTokens()).rows.map((r) => [r.address, r]));
  const mine = s.pools.filter((p) => p.launcher === a);
  const by = new Map<string, { token: string; symbol: string | null; name: string | null; pad: string | null; block: number; pools: number; state: "trading" | "drained" | "unknown" | "curve"; alive: number; dead: number }>();
  for (const p of mine) {
    const t = tokenOf(p);
    const cur = by.get(t) ?? { token: t, symbol: meta.get(t)?.symbol ?? null, name: meta.get(t)?.name ?? null, pad: /pump/i.test(p.venue) ? "elyspump" : null, block: p.block, pools: 0, state: "unknown" as const, alive: 0, dead: 0 };
    cur.pools++;
    cur.block = Math.min(cur.block, p.block);
    const liq = live.get(p.id);
    if (liq !== undefined) liq > 1 ? cur.alive++ : cur.dead++;
    by.set(t, cur);
  }
  const tokens = [...by.values()].map(({ alive, dead, ...t }) => ({ ...t, state: (alive > 0 ? "trading" : dead > 0 ? "drained" : "unknown") as "trading" | "drained" | "unknown" })).sort((x, y) => y.block - x.block);
  const count = (st: string) => tokens.filter((t) => t.state === st).length;
  return { chain: "elysium", address: a, head: s.head, at: Date.now(), bulk: mine.length > 50, total: tokens.length, trading: count("trading"), drained: count("drained"), curve: 0, unknown: count("unknown"), tokens, named: s.pools.filter((p) => p.launcher).length, of: s.pools.length };
}

export type { Address };

/** currency0/currency1 of v4 pools by id, from the index as it stands (the wallet report's pool lookup). */
export function elyPoolsByIds(ids: string[]) {
  const want = new Set(ids.map((x) => x.toLowerCase()));
  return new Map(box.snap.pools.filter((p) => want.has(p.id)).map((p) => [p.id, { token0: p.currency0, token1: p.currency1 }]));
}
