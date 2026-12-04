import { createWalletClient, http, isAddress, parseAbi, recoverTypedDataAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { asVisitor, getClient, robinhood } from "@corbel/data/chain";
import { VOTE_CONTRACT, VOTE_EXCLUDED, VOTE_QUORUM, VOTES, voteText } from "@corbel/config";
import { sameOrigin } from "@/lib/auth";
import { guardWait } from "@/lib/guard";
import { nonceOf, tallies, voteTyped, weightIn } from "@/lib/holderVote";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Holder votes on chain (CorbelVote).
 *   GET  /api/proposals                    every vote with its live count, the drafts not yet opened, who is excluded
 *   GET  /api/proposals?id=&voter=0x…      that wallet's weight in the vote and the nonce to sign with
 *   POST /api/proposals {id, option, voter, deadline, signature}
 *        a vote signed without gas: checked here first, then sent by our relayer (VOTE_RELAY_KEY), which only pays gas.
 *        The contract checks the signature again; the relayer cannot change the option or vote for anyone.
 */
const ABI = parseAbi(["function voteBySig(uint256 id, uint8 option, address voter, uint256 deadline, uint8 v, bytes32 r, bytes32 s)", "error NoSuchVote()", "error VoteEnded()", "error BadOption()", "error Expired()", "error BadSignature()"]);
const relayKey = () => (/^0x[0-9a-fA-F]{64}$/.test(process.env.VOTE_RELAY_KEY ?? "") ? (process.env.VOTE_RELAY_KEY as Hex) : null);
const recent = new Map<string, number>();
const box = (globalThis as unknown as { __corbelProposals?: { at: number; body: unknown; inflight: Promise<void> | null; started?: number } }).__corbelProposals ??= { at: 0, body: null, inflight: null };
/** A refresh that fails or hangs never freezes the page on an old answer (2026-12-02: a new vote stayed hidden until a restart). */
const refresh = () => {
  box.started = Date.now();
  // the page waits on this read: it goes ahead of background chain work, which on a cold start held it past 90 s
  box.inflight = Promise.race([asVisitor(build), new Promise<void>((_, no) => setTimeout(() => no(new Error("vote read timed out")), 90_000))])
    .catch((e) => console.warn("[proposals] refresh", e instanceof Error ? e.message : e))
    .finally(() => (box.inflight = null));
  return box.inflight;
};
async function build() {
  const votes = await tallies();
  const opened = new Set(votes.map((v) => v.id));
  box.body = { contract: VOTE_CONTRACT, gasless: !!relayKey(), quorum: VOTE_QUORUM, excluded: VOTE_EXCLUDED, votes, drafts: VOTES.filter((v) => !opened.has(v.id)).map((v) => ({ ...v, text: voteText(v) })) };
  box.at = Date.now();
}

export async function GET(req: Request) {
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    const u = new URL(req.url).searchParams;
    const voter = (u.get("voter") ?? "").toLowerCase();
    if (u.get("id") !== null && isAddress(voter)) {
      const id = Number(u.get("id"));
      const [weight, nonce] = await Promise.all([weightIn(id, voter as Address), nonceOf(voter as Address)]);
      return Response.json({ id, voter, weight, nonce }, { headers: { "cache-control": "no-store" } });
    }
    // the last answer at once, refreshed behind it every 30 s: chain reads can take seconds, a visitor never waits on them
    if (box.body && Date.now() - box.at >= 30_000 && (!box.inflight || Date.now() - (box.started ?? 0) > 120_000)) void refresh();
    if (!box.body) await (box.inflight ?? refresh());
    if (!box.body) throw new Error("no vote data");
    return Response.json(box.body, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The chain did not answer. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}

export async function POST(req: Request) {
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
    const k = relayKey();
    if (!k) return Response.json({ error: "Voting without gas is not open yet. Vote with a transaction instead." }, { status: 503 });
    const b = (await req.json().catch(() => null)) as { id?: unknown; option?: unknown; voter?: unknown; deadline?: unknown; signature?: unknown } | null;
    const id = Number(b?.id), option = Number(b?.option), deadline = Number(b?.deadline);
    const voter = String(b?.voter ?? "").toLowerCase(), sig = String(b?.signature ?? "");
    if (!Number.isInteger(id) || !Number.isInteger(option) || !isAddress(voter) || !/^0x[0-9a-fA-F]{130}$/.test(sig) || !(deadline > Date.now() / 1000)) return Response.json({ error: "Sign the vote again." }, { status: 400 });
    // one relayed vote per wallet a minute: changing your mind is allowed, spamming the relayer is not
    if (Date.now() - (recent.get(voter) ?? 0) < 60_000) return Response.json({ error: "One vote a minute. Try again shortly." }, { status: 429 });
    const nonce = await nonceOf(voter as Address);
    const signer = await recoverTypedDataAddress({ ...voteTyped(id, option, nonce, deadline), signature: sig as Hex });
    if (signer.toLowerCase() !== voter) return Response.json({ error: "The signature is not from this wallet." }, { status: 400 });
    const r = `0x${sig.slice(2, 66)}` as Hex, s = `0x${sig.slice(66, 130)}` as Hex, v = parseInt(sig.slice(130, 132), 16);
    const args = [BigInt(id), option, voter as Address, BigInt(deadline), v < 27 ? v + 27 : v, r, s] as const;
    const pub = getClient(process.env.RPC_URL);
    if (!pub) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
    const acc = privateKeyToAccount(k);
    // run it first: a vote the contract would refuse (ended, bad option) costs no gas
    try {
      await pub.simulateContract({ account: acc, address: VOTE_CONTRACT as Address, abi: ABI, functionName: "voteBySig", args });
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      return Response.json({ error: /VoteEnded/.test(m) ? "This vote has ended." : /BadOption/.test(m) ? "No such option." : /NoSuchVote/.test(m) ? "No such vote." : "The contract refused this vote." }, { status: 400 });
    }
    recent.set(voter, Date.now());
    const w = createWalletClient({ account: acc, chain: robinhood, transport: http(process.env.RPC_URL) });
    const tx = await w.writeContract({ address: VOTE_CONTRACT as Address, abi: ABI, functionName: "voteBySig", args });
    return Response.json({ ok: true, tx }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The vote did not go through. Try again in a minute." }, { status: 502 });
  } finally {
    g.release();
  }
}
