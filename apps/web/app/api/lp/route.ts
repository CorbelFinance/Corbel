import { getClient, parseAddress, redact } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { loadSnap } from "@/lib/snapshot";
import { v3Positions } from "@/lib/v3Lp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/lp?address=0x… → the address's LP positions in the pools on Earn: its LP tokens in each V2 pair,
 * the share of the pool they are, what that share holds in dollars, and its cut of the last day's fees.
 * Pools come from the Earn snapshot; two reads per pool at the latest block. Read-only.
 */
const ERC20 = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
] as const;
type Row = { token: string; symbol: string; base: string; pair: string; kind?: string; liquidity: number; fees: number; hours: number; apr: number | null };
const cache = new Map<string, { at: number; body: unknown }>();
const TTL = 30_000;

async function handle(req: Request) {
  const address = parseAddress((new URL(req.url).searchParams.get("address") ?? "").trim());
  if (!address) return Response.json({ error: "Paste a 0x address." }, { status: 400 });
  const key = address.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Response.json(hit.body);
  const rows = (globalThis as unknown as { __corbelEarn?: { snap: { rows: Row[] } | null } }).__corbelEarn?.snap?.rows ?? loadSnap<{ at: number; rows: Row[] }>("earn")?.rows ?? [];
  if (!rows.length) return Response.json({ warming: true, positions: [] }, { status: 202 });
  const client = getClient(process.env.RPC_URL);
  if (!client) return Response.json({ error: "Chain reads are paused. Try again later." }, { status: 503 });
  try {
    // V2 pairs are ERC-20s and read by balance; v3 positions are NFTs of the position manager (lib/v3Lp). Since the
    // v3 pools joined Earn a balanceOf on a v3 pool reverted and took the whole read down (3 Dec 2026): each pool now
    // fails on its own, and the answer is an error only when nothing could be read.
    const v2 = rows.filter((r) => /^0x[0-9a-fA-F]{40}$/.test(r.pair) && (r.kind ?? "v2") === "v2");
    const [settled, v3] = await Promise.all([
      Promise.allSettled(v2.map(async (r) => {
        const pair = r.pair as `0x${string}`;
        const [bal, supply] = await Promise.all([client.readContract({ address: pair, abi: ERC20, functionName: "balanceOf", args: [address] }), client.readContract({ address: pair, abi: ERC20, functionName: "totalSupply" })]);
        if (bal === 0n || supply === 0n) return null;
        const share = Number((bal * 1_000_000_000n) / supply) / 1e9;
        return { token: r.token, symbol: r.symbol, base: r.base, pair: r.pair, kind: "v2", share, value: share * r.liquidity, feesDay: share * r.fees * (24 / Math.max(1, r.hours)), apr: r.apr };
      })),
      Promise.race([
        v3Positions(client, address, rows).then((x) => ({ ok: true as const, x }), (e: unknown) => ({ ok: false as const, e })),
        new Promise<{ ok: false; e: unknown }>((r) => setTimeout(() => r({ ok: false, e: new Error("v3 read over 20 s") }), 20_000)),
      ]),
    ]);
    const failed = settled.filter((s) => s.status === "rejected").length + (v3.ok ? 0 : 1);
    if (failed) console.error("[api/lp] partial:", failed, "of", v2.length + 1, v3.ok ? "" : redact(v3.e));
    if (failed === v2.length + 1) throw v3.ok ? new Error("all reads failed") : v3.e;
    const got = [...settled.map((s) => (s.status === "fulfilled" ? s.value : null)), ...(v3.ok ? v3.x : [])];
    const positions = got.filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.value - a.value);
    const body = { address, positions, total: positions.reduce((s, p) => s + p.value, 0), feesDay: positions.reduce((s, p) => s + p.feesDay, 0), pools: rows.length, partial: failed > 0, moreV3: v3.ok ? (v3.x.more ?? 0) : 0 };
    if (cache.size > 300) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), body });
    return Response.json(body);
  } catch (e) {
    console.error("[api/lp]", redact(e));
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const g = await guardWait(req, "wallet");
  if ("blocked" in g) return g.blocked;
  try {
    // Elysium: liquidity sits in Uniswap v4 positions, NFTs of the position manager (lib/elysiumLp.ts)
    if ((await import("@/lib/net")).netOf(req) === "elysium") {
      const a = (await import("@corbel/data/chain")).parseAddress((new URL(req.url).searchParams.get("address") ?? "").trim());
      if (!a) return Response.json({ error: "Paste a 0x address." }, { status: 400 });
      try {
        return Response.json(await (await import("@/lib/elysiumLp")).elyLpBody(a));
      } catch {
        return Response.json({ error: "Elysium did not answer. Try again in a minute." }, { status: 502 });
      }
    }
    return await handle(req);
  } finally {
    g.release();
  }
}
