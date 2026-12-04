import { bgEvery } from "@/lib/role";
import { followSnap, keepSnap, loadSnap } from "@/lib/snapshot";
import { follows } from "@/lib/role";
import { getClient, readStockDesk, redact, type StockDesk } from "@corbel/data/chain";
import { stockCandidates, v4PoolsBetween } from "@corbel/indexer";
import { byToken, dsTokens } from "@/lib/pairs";

/**
 * The stock desk snapshot (issuer stock tokens, simulated price, market figures), shared by /api/stocks and
 * /api/stocks/reserves. Moved here from the route so the reserves page reads and warms the same list on its own:
 * before, only the desk route refreshed it, and with the desk closed the reserves page waited on a stale or missing
 * file.
 */
export const TTL = bgEvery(180_000);
const G = globalThis as unknown as { __corbelDesk?: { snap: StockDesk | null; running: Promise<void> | null; err: string | null; timer: ReturnType<typeof setInterval> | null } };
// the last desk is kept on disk too: a restart serves it at once (marked stale) while a fresh one is read
export const state = (G.__corbelDesk ??= { snap: loadSnap<StockDesk>("stocks"), running: null, err: null, timer: null });

export function refresh() {
  if (follows()) {
    const s = followSnap<StockDesk>("stocks");
    if (s) state.snap = s;
    return Promise.resolve();
  }
  if (state.running) return state.running;
  const client = getClient(process.env.RPC_URL);
  const candidates = stockCandidates();
  if (!client || !candidates) {
    state.err = !client ? "Chain reads are paused. Try again later." : "The index is not available yet.";
    return Promise.resolve();
  }
  const t0 = Date.now();
  // a read that hangs must not hold the desk forever: before this the list stayed 8 hours old with no error (2 Dec 2026)
  const cap = new Promise<never>((_, no) => setTimeout(() => no(new Error("stock desk read over 15 min")), 900_000).unref?.());
  state.running = Promise.race([cap, readStockDesk(client, candidates, { v4PoolsBetween })])
    .then(async (snap) => {
      // all venues on the chain (the pairs index): market price, liquidity and 24h volume per issuer token
      const ds = byToken(await dsTokens(snap.rows.map((r) => r.address.toLowerCase())));
      const rows = snap.rows
        .map((r) => {
          const d = ds.get(r.address.toLowerCase());
          return { ...r, market: d ? { price: d.price, liquidity: d.liquidity, volume: d.volume, change: d.change } : null };
        })
        .sort((a, b) => (b.market?.volume ?? 0) - (a.market?.volume ?? 0) || (b.market?.liquidity ?? 0) - (a.market?.liquidity ?? 0));
      state.snap = { ...snap, rows } as typeof snap;
      state.err = null;
      keepSnap("stocks", state.snap);
      console.log(`[api/stocks] desk ${rows.length} rows in ${Date.now() - t0} ms`);
    })
    .catch((e) => {
      console.error("[api/stocks]", redact(e));
      state.err = "The chain did not answer. Try again in a minute.";
    })
    .finally(() => {
      state.running = null;
    });
  return state.running;
}

/** Keeps the snapshot warm: once anyone has asked, it refreshes itself on the TTL, so visitors never wait. */
export function keepWarm() {
  if (state.timer) return;
  state.timer = setInterval(() => void refresh(), TTL);
  state.timer.unref?.();
}

