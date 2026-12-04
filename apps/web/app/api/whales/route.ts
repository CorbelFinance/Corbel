import { guardWait } from "@/lib/guard";
import { followSnap, keepSnap, loadSnap } from "@/lib/snapshot";
import { follows } from "@/lib/role";
import { asBackground, getClient } from "@corbel/data/chain";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/whales?min=100 → the largest single swaps of the last 24 hours in the tokens Corbel reads swap by
 * swap (the busiest trending tokens and stock leaders, kept warm by /api/market). No chain reads of its own:
 * once a minute it collects the swaps already in that cache into a 24-hour store, kept on disk across restarts.
 */
type Trade = {
  t: number;
  side: "buy" | "sell";
  price: number;
  token: number;
  base: number;
  tx: string;
  who: string;
};
type Body = {
  none?: boolean;
  token?: { address: string; symbol: string };
  base?: { usd: number };
  trades?: Trade[];
};
/** The chain's base assets by address (their contracts do not always answer a symbol read), else a short address. */
const KNOWN: Record<string, string> = {
  "0x0000000000000000000000000000000000000000": "ETH",
  "0x0bd7d308f8e1639fab988df18a8011f41eacad73": "WETH",
  "0x5fc5360d0400a0fd4f2af552add042d716f1d168": "USDG",
};
const nameOf = (address: string, symbol: string | undefined) =>
  KNOWN[address.toLowerCase()] ??
  (symbol && symbol !== "?" && symbol.trim() ? symbol : `${address.slice(0, 6)}…${address.slice(-4)}`);
type Row = {
  token: string;
  symbol: string;
  t: number;
  side: "buy" | "sell";
  usd: number;
  amount: number;
  price: number;
  who: string;
  tx: string;
  from?: string;
  nonce?: number;
};
type Store = { at: number; rows: Row[]; tokens: string[] };

const DAY = 86_400;
/** Swaps under this are not kept at all: the store holds the big ones. */
const FLOOR = 25;
const G = globalThis as unknown as {
  __corbelMarketCache?: Map<string, { at: number; body: unknown }>;
  __corbelWhales?: {
    store: Map<string, Row>;
    tokens: Set<string>;
    timer: ReturnType<typeof setInterval> | null;
    saved: number;
  };
};
const W = (G.__corbelWhales ??= (() => {
  const s = loadSnap<Store>("whales");
  return {
    store: new Map(
      (s?.rows ?? []).map((r) => [
        `${r.tx}:${r.token.toLowerCase()}:${r.side}:${r.amount.toPrecision(9)}`,
        r,
      ]),
    ),
    tokens: new Set(s?.tokens ?? []),
    timer: null,
    saved: Date.now(),
  };
})());

function collect() {
  if (follows()) {
    const s = followSnap<Store>("whales");
    if (s) {
      W.store = new Map(s.rows.map((r) => [`${r.tx}:${r.token.toLowerCase()}:${r.side}:${r.amount.toPrecision(9)}`, r]));
      W.tokens = new Set(s.tokens ?? []);
    }
    return;
  }
  const cache = G.__corbelMarketCache;
  if (cache) {
    for (const v of cache.values()) {
      const b = v.body as Body;
      const k = b?.base?.usd || 0;
      if (!b || b.none || !b.token || !b.trades || !k) continue;
      W.tokens.add(b.token.address);
      for (const x of b.trades) {
        const usd = x.base * k;
        if (usd < FLOOR) continue;
        // one swap read in two windows gets slightly different estimated times: the key leaves time out
        const key = `${x.tx}:${b.token.address.toLowerCase()}:${x.side}:${x.token.toPrecision(9)}`;
        if (!W.store.has(key))
          W.store.set(key, {
            token: b.token.address,
            symbol: nameOf(b.token.address, b.token.symbol),
            t: x.t,
            side: x.side,
            usd,
            amount: x.token,
            price: x.price * k,
            who: x.who,
            tx: x.tx,
          });
      }
    }
  }
  const cut = Date.now() / 1000 - DAY;
  for (const [key, r] of W.store) if (r.t < cut) W.store.delete(key);
  if (Date.now() - W.saved > 60_000) {
    W.saved = Date.now();
    const snap: Store = { at: Date.now(), rows: [...W.store.values()], tokens: [...W.tokens] };
    keepSnap("whales", snap);
  }
}

/**
 * The wallet behind a swap is the transaction's signer, not the address the pool paid (on v4 that is the router).
 * Read once per transaction for swaps of $500 and up, a few per minute in the background, kept with the row.
 */
const FROM_MIN = 500;
/** built answers per (size, bots), kept 20 s */
const RESP = ((
  globalThis as unknown as { __corbelWhalesResp?: Map<string, { at: number; body: unknown }> }
).__corbelWhalesResp ??= new Map());
let resolving = false;
async function resolveSigners() {
  if (resolving) return;
  const client = getClient(process.env.RPC_URL);
  if (!client) return;
  resolving = true;
  try {
    const todo = [...W.store.values()]
      .filter((r) => !r.from && r.usd >= FROM_MIN)
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 25);
    const byTx = new Map<string, string>();
    const nonces = new Map<string, number>();
    for (const r of todo) {
      if (!byTx.has(r.tx)) {
        const tx = await asBackground(() => client.getTransaction({ hash: r.tx as `0x${string}` })).catch(
          () => null,
        );
        if (tx) {
          byTx.set(r.tx, tx.from.toLowerCase());
          nonces.set(r.tx, tx.nonce);
        }
      }
      const f = byTx.get(r.tx);
      if (f) r.from = f;
      if (nonces.has(r.tx)) r.nonce = nonces.get(r.tx);
    }
  } finally {
    resolving = false;
  }
}

// the market warm-up calls this after each cycle, so the store fills even when nobody has this page open
(globalThis as unknown as { __corbelWhalesCollect?: () => void }).__corbelWhalesCollect = collect;

export async function GET(req: Request) {
  const g = await guardWait(req, "token");
  if ("blocked" in g) return g.blocked;
  try {
    if ((await import("@/lib/net")).netOf(req) === "elysium") {
      const { elyWhalesBody } = await import("@/lib/elyAdapt");
      const min = Math.max(0, Math.min(1e7, Number(new URL(req.url).searchParams.get("min") ?? 100) || 0));
      return Response.json(await elyWhalesBody(min), {
        headers: { "cache-control": "private, max-age=20", vary: "cookie" },
      });
    }
    if (!W.timer) {
      W.timer = setInterval(() => {
        collect();
        void resolveSigners();
      }, (await import("@/lib/role")).bgEvery(60_000));
      W.timer.unref?.();
    }
    const min = Math.max(0, Math.min(1e7, Number(new URL(req.url).searchParams.get("min") ?? 100) || 0));
    // one build per 20 s per (size, bots) for everyone: the store holds about a hundred thousand swaps, and building
    // the labels and the moves for each visitor's poll kept the server busy for everyone else
    const rkey = `${min}:${new URL(req.url).searchParams.get("bots") === "0" ? 0 : 1}`;
    const memo = (RESP.get(rkey) ?? null) as { at: number; body: unknown } | null;
    if (memo && Date.now() - memo.at < 20_000)
      return Response.json(memo.body, { headers: { "cache-control": "public, max-age=20" } });
    collect();
    void resolveSigners();
    const all = [...W.store.values()];
    // a loop, not Math.min(...all): the store holds over a hundred thousand swaps, too many arguments for one call
    const since = all.length ? all.reduce((m, r) => (r.t < m ? r.t : m), Infinity) : null;
    // what the price did after each swap: the first later swap of the same token at or after +5 min and +1 h (within a
    // window, else unknown); read from the same store, no chain reads
    const byToken = new Map<string, Row[]>();
    for (const r of all) {
      const k = r.token.toLowerCase();
      (byToken.get(k) ?? byToken.set(k, []).get(k)!).push(r);
    }
    for (const list of byToken.values()) list.sort((a, b) => a.t - b.t);
    const priceAt = (token: string, t: number, within: number) => {
      const list = byToken.get(token.toLowerCase()) ?? [];
      let lo = 0,
        hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid]!.t < t) lo = mid + 1;
        else hi = mid;
      }
      const x = list[lo];
      return x && x.t - t <= within && x.price > 0 ? x.price : null;
    };
    // each wallet over the whole day in the store: how many big swaps, bought and sold, and whether it turned a token around
    const wal = new Map<
      string,
      { n: number; b: number; s: number; buys: Set<string>; sells: Set<string>; nonce: number | null }
    >();
    for (const r of all) {
      if (r.usd < 500) continue;
      const k = (r.from ?? r.who).toLowerCase();
      const x = wal.get(k) ?? {
        n: 0,
        b: 0,
        s: 0,
        buys: new Set<string>(),
        sells: new Set<string>(),
        nonce: null,
      };
      x.n++;
      if (r.side === "buy") {
        x.b += r.usd;
        x.buys.add(r.token.toLowerCase());
      } else {
        x.s += r.usd;
        x.sells.add(r.token.toLowerCase());
      }
      if (r.nonce !== undefined) x.nonce = x.nonce === null ? r.nonce : Math.min(x.nonce, r.nonce);
      wal.set(k, x);
    }
    // ?bots=0 leaves out wallets with 40+ big swaps a day (a bot or a router) before the biggest are picked
    const noBots = new URL(req.url).searchParams.get("bots") === "0";
    const isBot = (r: Row) => (wal.get((r.from ?? r.who).toLowerCase())?.n ?? 0) >= 40;
    const sized = all.filter((r) => r.usd >= min);
    const kept = noBots ? sized.filter((r) => !isBot(r)) : sized;
    const rows = kept
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 400)
      .sort((a, b) => b.t - a.t);
    const tagsOf = (r: Row) => {
      const x = wal.get((r.from ?? r.who).toLowerCase());
      const tags: string[] = [];
      if (!r.from) tags.push("via a contract");
      // dozens of big swaps a day both ways is a bot or a router, not a whale: one plain label, no others
      if (x && x.n >= 40) return [...tags, "bot-like"];
      if (x?.nonce !== null && x?.nonce !== undefined && x.nonce < 10) tags.push("fresh wallet");
      if (x && x.n >= 3) tags.push("repeat whale");
      if (x && x.buys.has(r.token.toLowerCase()) && x.sells.has(r.token.toLowerCase())) tags.push("flipped");
      return tags;
    };
    const move = (r: Row, sec: number, within: number) => {
      const p = priceAt(r.token, r.t + sec, within);
      return p === null || !(r.price > 0) ? null : p / r.price - 1;
    };
    // the wallet shown is the signer when known; the pool's counterparty otherwise
    const body = {
      rows: rows.map((r) => {
        const x = wal.get((r.from ?? r.who).toLowerCase());
        const { token, t, side, usd, amount, price, tx } = r;
        return {
          token,
          t,
          side,
          usd,
          amount,
          price,
          tx,
          symbol: nameOf(r.token, r.symbol),
          who: r.from ?? r.who,
          signer: !!r.from,
          after5: move(r, 300, 900),
          after60: move(r, 3600, 2 * 3600),
          tags: tagsOf(r),
          day: x ? { n: x.n, b: Math.round(x.b), s: Math.round(x.s) } : null,
        };
      }),
      tokens: W.tokens.size,
      since,
      botsHidden: sized.length - kept.length,
      kept: all.length,
      min,
    };
    RESP.set(rkey, { at: Date.now(), body });
    return Response.json(body, { headers: { "cache-control": "public, max-age=20" } });
  } finally {
    g.release();
  }
}
