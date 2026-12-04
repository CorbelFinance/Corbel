import { getClient, parseAddress, redact } from "@corbel/data/chain";
import { guardWait, internalRequest } from "@/lib/guard";
import type { QBody } from "@/lib/rhSwap";
import { planSellBatch } from "@/lib/sellBatch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEMO_WALLET = "0x00000000000000000000000000000000c0be1001";

/**
 * POST /api/swap/sell-many  { wallet, slippage, items: [{ token, amount }] }   (amount in the token's own units)
 * Quotes each token into ETH at the latest block, runs each sale on its own as if signed from the wallet, and returns one
 * Universal Router call for the ones that pass, the approvals still needed and the Permit2 batch to sign (lib/sellBatch.ts).
 * Robinhood Chain; up to 12 tokens. { demo: true } runs the same for a stand-in wallet given the tokens, for people with no wallet.
 */
async function handle(req: Request) {
  const b = (await req.json().catch(() => null)) as { wallet?: string; demo?: boolean; slippage?: number; items?: { token?: string; amount?: string }[] } | null;
  // demo: no wallet needed; a stand-in that exists nowhere is given the tokens inside the run (nothing can be signed)
  const demo = b?.demo === true;
  const wallet = demo ? DEMO_WALLET : parseAddress(String(b?.wallet ?? "").trim());
  if (!wallet) return Response.json({ error: "Connect a wallet first." }, { status: 400 });
  const items = (b?.items ?? []).filter((x) => /^0x[0-9a-fA-F]{40}$/.test(String(x.token ?? "")) && /^\d{1,30}(\.\d{1,30})?$/.test(String(x.amount ?? "")) && Number(x.amount) > 0).slice(0, 12);
  if (!items.length) return Response.json({ error: "Pick at least one token." }, { status: 400 });
  const slippage = Math.min(0.2, Math.max(0.001, Number(b?.slippage ?? 0.03) || 0.03));
  const client = getClient(process.env.RPC_URL);
  if (!client) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
  const mod = await import("@/app/api/quote/route");
  const quotes: (QBody & { error?: string })[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const k = next++;
      const it = items[k]!;
      try {
        const r = await mod.GET(internalRequest(`/api/quote?from=${it.token}&to=ETH&amount=${it.amount}`));
        const j = (await r.json()) as QBody & { error?: string };
        quotes[k] = r.ok && !j.error ? j : ({ from: { address: it.token!, symbol: it.token!.slice(0, 8), decimals: 18 }, to: { address: "0x0000000000000000000000000000000000000000", symbol: "ETH", decimals: 18 }, amountIn: "0", block: "0", routes: [], best: null, error: j.error ?? "No quote." } as QBody & { error?: string });
      } catch {
        quotes[k] = { from: { address: it.token!, symbol: it.token!.slice(0, 8), decimals: 18 }, to: { address: "0x0000000000000000000000000000000000000000", symbol: "ETH", decimals: 18 }, amountIn: "0", block: "0", routes: [], best: null, error: "The quote did not answer." };
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  try {
    const chainId = client.chain?.id ?? (await client.getChainId());
    return Response.json({ ...(await planSellBatch(client, quotes, wallet, slippage, chainId, { demo })), demo });
  } catch (e) {
    console.error("[api/swap/sell-many]", redact(e));
    return Response.json({ error: "The chain did not answer while planning the sale. Try again." }, { status: 502 });
  }
}

/** The demo wallet's holdings: CORBEL and USDG sell, Paper's only pool is one the router refuses (shown left out, with why). */
const DEMO_ITEMS = [
  { token: "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1", amount: "5000000" },
  { token: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", amount: "25" },
  { token: "0xcb711bc07df8cca490af9fcc0110c0dd5b3a36ab", amount: "1000000" },
];

/**
 * GET /api/swap/sell-many?demo=1: the demo sale of an example wallet, ready at once. Served from the last run (up to
 * 30 min old) while the next runs behind it (lib/swr.ts); the server keeps it warm (instrumentation.ts).
 */
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get("demo") !== "1") return Response.json({ error: "POST a sale, or GET ?demo=1." }, { status: 400 });
  const { swr } = await import("@/lib/swr");
  const { asRequester } = await import("@/lib/guard");
  const got = await swr("sell-demo", "default", 60_000, 30 * 60_000, () =>
    asRequester(req, async () => {
      const r = await handle(new Request(req.url, { method: "POST", headers: req.headers, body: JSON.stringify({ demo: true, slippage: 0.03, items: DEMO_ITEMS }) }));
      return r.ok ? ((await r.json()) as object) : null;
    }),
    { waitMs: 2_500 },
  );
  if (!got.body && got.pending) return Response.json({ pending: true }, { status: 202 });
  return got.body ? Response.json({ ...(got.body as object), age: Math.round(got.age / 1000) }) : Response.json({ error: "The demo did not run. Try again in a minute." }, { status: 502 });
}

export async function POST(req: Request) {
  const { asRequester } = await import("@/lib/guard");
  return asRequester(req, async () => {
    const g = await guardWait(req, "quote", 30_000);
    if ("blocked" in g) return g.blocked;
    try {
      return await handle(req);
    } finally {
      g.release();
    }
  });
}
