import { bgEvery } from "@/lib/role";
import { getClient, readEthUsd, redact } from "@corbel/data/chain";
import { isAddress, type Address } from "viem";
import { ESCROW, earnedBy, ledger } from "@/lib/creatorFees";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/creator-fees                → the creator fee ledger: wallets by ETH credited in the last 7 days and all time
 * GET /api/creator-fees?wallet=0x…     → what one wallet earned as a creator: credited, claimed, and what waits now
 * From the creator-fee escrow's events (lib/creatorFees); "waits now" is read live from the escrow's balances.
 */
const BAL = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "balanceOfToken", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
] as const;
const ERC20 = [
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;
const cache = new Map<string, { at: number; body: unknown }>();

const inflight = new Map<string, Promise<Response>>();

/** The last answer at once; an answer older than a minute is read again in the background (no visitor waits for it). */
export async function GET(req: Request) {
  const w = (new URL(req.url).searchParams.get("wallet") ?? "").trim().toLowerCase();
  const key = w || "ledger";
  const hit = cache.get(key);
  if (hit) {
    if (Date.now() - hit.at >= (key === "ledger" ? bgEvery(60_000) : 60_000) && !inflight.has(key)) inflight.set(key, read(w, key).catch(() => Response.json({})).finally(() => inflight.delete(key)));
    return Response.json(hit.body);
  }
  const running = inflight.get(key);
  if (running) return (await running).clone();
  const p = read(w, key).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return (await p).clone();
}

async function read(w: string, key: string): Promise<Response> {
  const client = getClient(process.env.RPC_URL);
  const ethUsd = client ? await readEthUsd(client).catch(() => null) : null;
  if (!w) {
    const week = ledger(7 * 86_400_000), all = ledger(10 * 365 * 86_400_000);
    if (!week || !all) return Response.json({ error: "The ledger is not open right now." }, { status: 503 });
    const body = { escrow: ESCROW, ethUsd, covered: all.covered, week: week.wallets, all: all.wallets };
    cache.set(key, { at: Date.now(), body });
    return Response.json(body);
  }
  if (!isAddress(w)) return Response.json({ error: "Pass wallet=<0x address>." }, { status: 400 });
  const e = earnedBy(w);
  if (!e) return Response.json({ error: "The ledger is not open right now." }, { status: 503 });
  try {
    // what waits in the escrow now, per currency, with each token's symbol and decimals
    const rows = await Promise.all(
      e.sums.map(async (s) => {
        const eth = s.token === "eth";
        const waiting = client
          ? await (eth
              ? client.readContract({ address: ESCROW as Address, abi: BAL, functionName: "balanceOf", args: [w as Address] })
              : client.readContract({ address: ESCROW as Address, abi: BAL, functionName: "balanceOfToken", args: [w as Address, s.token as Address] })
            ).catch(() => null)
          : null;
        const symbol = eth ? "ETH" : client ? await client.readContract({ address: s.token as Address, abi: ERC20, functionName: "symbol" }).catch(() => null) : null;
        const decimals = eth ? 18 : client ? Number(await client.readContract({ address: s.token as Address, abi: ERC20, functionName: "decimals" }).catch(() => 18)) : 18;
        return { ...s, symbol, decimals, waiting: waiting === null ? null : waiting.toString() };
      }),
    );
    const body = { wallet: w, escrow: ESCROW, ethUsd, currencies: rows.sort((a, b) => (a.token === "eth" ? -1 : b.token === "eth" ? 1 : b.credits - a.credits)), depositors: e.depositors };
    cache.set(key, { at: Date.now(), body });
    return Response.json(body);
  } catch (err) {
    console.error("[api/creator-fees]", redact(err));
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  }
}
