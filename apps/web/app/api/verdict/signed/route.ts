import { parseAddress, redact } from "@corbel/data/chain";
import { creatorRecord } from "@corbel/indexer";
import { privateKeyToAccount } from "viem/accounts";
import { briefOf, score, type Check, type HoldersIn, type MarketIn } from "@/components/app/score";
import { holdersFast } from "@/lib/holdersOf";
import { sellCount } from "@/lib/failedSells";
import { guardWait, internalRequest } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/verdict/signed?token=0x… → a token verdict signed for the CorbelVerdicts contract, ready for anyone to post
 * on chain with postVerdict (or check with `check` without posting):
 *   score    the Corbel score as the check page shows it (checks, holders, market depth), 0 to 90
 *   result   1 pass, 2 warn, 3 fail: fail when any check failed, warn when any warned or could not be read
 *   failed   one bit per failed check (honeypot 1, tax 2, exit 4, owner 8, liquidity 16, creator 64, failed sells 128,
 *            simulation and real blocks disagree 256)
 *   checkedBlock, issuedAt, and the signature v, r, s
 * GET /api/verdict/signed?creator=0x… → a creator record (launches, drained) signed the same way, for postCreator.
 * EIP-712 domain {name "Corbel verdicts", version "1", chainId 4663, verifyingContract CORBEL_VERDICTS}.
 * Off until the score key and CORBEL_VERDICTS are set on the server.
 */
const BITS: Record<string, number> = { honeypot: 1, tax: 2, exit: 4, owner: 8, liquidity: 16, creator: 64 };
const FAILED_SELLS = 128, SIM_SPLIT = 256;
const TYPES = {
  Verdict: [
    { name: "token", type: "address" },
    { name: "score", type: "uint8" },
    { name: "result", type: "uint8" },
    { name: "failed", type: "uint32" },
    { name: "checkedBlock", type: "uint64" },
    { name: "issuedAt", type: "uint64" },
  ],
  Creator: [
    { name: "creator", type: "address" },
    { name: "launches", type: "uint32" },
    { name: "drained", type: "uint32" },
    { name: "issuedAt", type: "uint64" },
  ],
} as const;

type Report = { checks: Check[]; meta?: { block?: string | number } | null; holders?: HoldersIn | null; market?: MarketIn | null };

/** The same report the check page shows (its cache, its queue), so signing never starts a second read of the chain. */
async function report(token: string, waitMs = 80_000): Promise<Report | null> {
  const run = async () => {
    const mod = await import("@/app/api/token/route");
    for (let i = 0; i < 12; i++) {
      const res = await mod.GET(internalRequest(`/api/token?q=${token}`));
      const j = (await res.json().catch(() => null)) as (Report & { warming?: boolean; pending?: boolean }) | null;
      if (res.status === 202 || j?.warming || j?.pending || (res.ok && !j?.checks)) {
        await new Promise((ok) => setTimeout(ok, 5_000));
        continue;
      }
      return res.ok && j?.checks ? j : null;
    }
    return null;
  };
  return Promise.race([run(), new Promise<null>((ok) => setTimeout(() => ok(null), waitMs))]).catch(() => null);
}

const split = (sig: string) => ({ r: `0x${sig.slice(2, 66)}`, s: `0x${sig.slice(66, 130)}`, v: parseInt(sig.slice(130, 132), 16) });

export async function GET(req: Request) {
  const key = process.env.VERDICT_KEY || process.env.SCORE_KEY;
  const book = parseAddress(process.env.CORBEL_VERDICTS ?? "");
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key) || !book) return Response.json({ error: "Signed verdicts are not open yet." }, { status: 503 });
  const u = new URL(req.url);
  const account = privateKeyToAccount(key as `0x${string}`);
  const domain = { name: "Corbel verdicts", version: "1", chainId: 4663, verifyingContract: book } as const;
  const issuedAt = Math.floor(Date.now() / 1000);

  const creator = parseAddress(u.searchParams.get("creator") ?? "");
  if (creator) {
    const rec = creatorRecord(creator.toLowerCase());
    if (!rec) return Response.json({ error: "No launches on record for this wallet." }, { status: 404 });
    const sig = await account.signTypedData({ domain, types: TYPES, primaryType: "Creator", message: { creator, launches: rec.total, drained: rec.drained, issuedAt: BigInt(issuedAt) } });
    return Response.json({ contract: book, creator, launches: rec.total, drained: rec.drained, issuedAt, signer: account.address, ...split(sig) });
  }

  const token = parseAddress(u.searchParams.get("token") ?? "");
  if (!token) return Response.json({ error: "Pass token=<address> or creator=<address>." }, { status: 400 });
  const g = await guardWait(req, "quote", 40_000);
  if ("blocked" in g) return g.blocked;
  try {
    const rep = await report(token);
    if (!rep) return Response.json({ error: "The check is still running. Try again in a minute." }, { status: 503 });
    const checks = rep.checks;
    // the same score the check page shows: the seven checks, the holders and the market depth
    const holders = rep.holders ?? (await holdersFast(token, 20_000).then((h) => (h ? briefOf(h.body as never) : null)).catch(() => null));
    const total = Math.max(0, Math.min(90, Math.round(score(checks, holders, rep.market ?? null).total)));
    let failed = checks.reduce((m, ch) => (ch.result === "fail" ? m | (BITS[ch.id] ?? 0) : m), 0);
    // real sells in real blocks, from the routers' own record
    const fs = sellCount(token, 24);
    const many = fs.failed >= 3 && fs.failedWallets >= 2 && fs.sells > 0 && fs.failed / fs.sells >= 0.3;
    if (many) failed |= FAILED_SELLS;
    if (many && checks.find((ch) => ch.id === "honeypot")?.result === "pass") failed |= SIM_SPLIT;
    const result = failed || checks.some((ch) => ch.result === "fail") ? 3 : checks.some((ch) => ch.result === "warn" || ch.result === "unknown") ? 2 : 1;
    const checkedBlock = BigInt(rep.meta?.block ?? "0");
    const sig = await account.signTypedData({ domain, types: TYPES, primaryType: "Verdict", message: { token, score: total, result, failed, checkedBlock, issuedAt: BigInt(issuedAt) } });
    return Response.json({ contract: book, token, score: total, result, failed, checkedBlock: checkedBlock.toString(), issuedAt, signer: account.address, ...split(sig), failedSells: fs.on ? { sells: fs.sells, failed: fs.failed } : null });
  } catch (e) {
    console.error("[api/verdict/signed]", redact(e));
    return Response.json({ error: "The chain did not answer." }, { status: 502 });
  } finally {
    g.release();
  }
}
