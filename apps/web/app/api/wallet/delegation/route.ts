import { getClient, parseAddress, redact } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/wallet/delegation?a=0x… → whether a wallet has handed its account to a contract (EIP-7702, roadmap
 * "Delegation check"). A delegated account carries the code 0xef0100 followed by the contract it runs; that contract
 * can move everything the wallet holds whenever the wallet signs for it. Plain wallets have no code; a contract
 * address has code of its own and is not a wallet at all.
 */
export async function GET(req: Request) {
  const a = parseAddress((new URL(req.url).searchParams.get("a") ?? "").trim());
  if (!a) return Response.json({ error: "Paste an address (0x…)." }, { status: 400 });
  const g = await guardWait(req, "wallet", 10_000);
  if ("blocked" in g) return g.blocked;
  try {
    const ely = (await import("@/lib/net")).netOf(req) === "elysium";
    const client = ely ? (await import("@/lib/elysium")).elyClient() : getClient(process.env.RPC_URL);
    if (!client) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
    const code = ((await client.getCode({ address: a })) ?? "0x").toLowerCase();
    if (code === "0x" || code === "0x0") return Response.json({ address: a, kind: "plain", delegate: null });
    if (code.startsWith("0xef0100") && code.length === 48) {
      const to = `0x${code.slice(8)}`;
      const own = ((await client.getCode({ address: to as `0x${string}` }).catch(() => "0x")) ?? "0x").length > 2;
      return Response.json({ address: a, kind: "delegated", delegate: to, delegateHasCode: own });
    }
    return Response.json({ address: a, kind: "contract", delegate: null });
  } catch (e) {
    console.error("[api/wallet/delegation]", redact(e));
    return Response.json({ error: "The chain did not answer. Try again." }, { status: 502 });
  } finally {
    g.release();
  }
}
