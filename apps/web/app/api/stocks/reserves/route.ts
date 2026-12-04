import { erc20Abi, formatUnits, type Hex } from "viem";
import { asBackground, getClient, redact } from "@corbel/data/chain";
import { FACTS, STOCK_TOKEN_FILING } from "@corbel/config";
import { keepWarm, refresh, state } from "@/lib/stockDesk";
import { followSnap, keepSnap, loadSnap } from "@/lib/snapshot";
import { follows } from "@/lib/role";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/stocks/reserves → what the issuer's stock tokens on Robinhood Chain are worth now, token by token: the
 * supply read from each contract at the latest block times the chain price, next to what the issuer's own filing says
 * backs them (dated, linked). The two are not the same measure: the filing is one date and covers every public stock
 * token, the chain figure is now and covers this chain.
 *
 * Read in the background, never on a visitor's request. The server recomputes every 10 minutes and answers at once from the
 * last result, kept on disk across restarts; decimals never change, so they are read once per token.
 */
type Row = { address: string; symbol: string; name: string; issuer?: string; price?: number | null; market?: { price: number } | null };
type Body = { block: string; at: number; onChain: { tokens: number; priced: number; value: number }; filing: unknown; rows: unknown[] };
const EVERY = 600_000;
const G = globalThis as unknown as { __corbelReserves?: { body: Body | null; running: Promise<void> | null; timer: ReturnType<typeof setInterval> | null; dec: Map<string, number> } };
const box = (G.__corbelReserves ??= { body: loadSnap<Body>("reserves"), running: null, timer: null, dec: new Map() });

function compute(): Promise<void> {
  if (follows()) {
    const s = followSnap<Body>("reserves");
    if (s) box.body = s;
    return Promise.resolve();
  }
  if (box.running) return box.running;
  box.running = (async () => {
    const c = getClient(process.env.RPC_URL);
    keepWarm();
    if (!state.snap) await Promise.race([refresh(), new Promise((res) => setTimeout(res, 60_000))]);
    const snap = state.snap as unknown as { at: number; rows: Row[] } | null;
    if (!c || !snap?.rows?.length) return;
    const issuer = snap.rows.filter((r) => r.issuer === "Robinhood");
    const block = await c.getBlockNumber();
    const rows: { token: string; symbol: string; name: string; supply: number; price: number | null; value: number | null }[] = [];
    for (let i = 0; i < issuer.length; i += 16) {
      const part = await Promise.all(
        issuer.slice(i, i + 16).map(async (r) => {
          const a = r.address as Hex;
          const k = a.toLowerCase();
          const known = box.dec.get(k);
          const [sup, dec] = await Promise.all([
            c.readContract({ address: a, abi: erc20Abi, functionName: "totalSupply", blockNumber: block }).catch(() => null),
            known !== undefined ? Promise.resolve(known) : c.readContract({ address: a, abi: erc20Abi, functionName: "decimals" }).catch(() => null),
          ]);
          if (sup === null || dec === null) return null;
          box.dec.set(k, Number(dec));
          const supply = Number(formatUnits(sup, Number(dec)));
          const price = r.price ?? r.market?.price ?? null;
          return { token: k, symbol: r.symbol, name: r.name, supply, price, value: price !== null ? supply * price : null };
        }),
      );
      for (const x of part) if (x) rows.push(x);
    }
    if (!rows.length) return;
    rows.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const priced = rows.filter((r) => r.value !== null);
    box.body = {
      block: block.toString(),
      at: Date.now(),
      onChain: { tokens: rows.length, priced: priced.length, value: priced.reduce((s, r) => s + (r.value ?? 0), 0) },
      filing: { issuer: FACTS.stockTokenIssuer.value, backing: FACTS.stockTokenBacking.value, asOf: FACTS.stockTokenBacking.asOf, says: FACTS.stockTokenBacking.source, url: STOCK_TOKEN_FILING },
      rows,
    };
    keepSnap("reserves", box.body);
  })()
    .catch((e) => console.error("[api/stocks/reserves]", redact(e)))
    .finally(() => {
      box.running = null;
    });
  return box.running;
}

export async function GET() {
  if (!box.timer) {
    box.timer = setInterval(() => void asBackground(() => compute()), EVERY);
    box.timer.unref?.();
  }
  if (box.body) {
    if (Date.now() - box.body.at > EVERY) void asBackground(() => compute());
    return Response.json(box.body);
  }
  // the very first read after a deploy: wait a little, then tell the page to ask again (it retries on its own)
  const p = asBackground(() => compute());
  await Promise.race([p, new Promise((res) => setTimeout(res, 2_500))]);
  if (box.body) return Response.json(box.body);
  return Response.json({ warming: true, error: "Reading every token's supply. This page fills in by itself." }, { status: 202 });
}
