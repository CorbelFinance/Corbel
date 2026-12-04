import { parseAddress } from "@corbel/data/chain";
import { guardWait } from "@/lib/guard";
import { batches, closeBatch, coverage, outcomes, postBacklog, proofsFor } from "@/lib/ledger";
import { anchorReceipts, receiptCoverage } from "@/lib/receipts";
import { anchorAddress, anchorGas, LOW_GAS_ETH } from "@/lib/anchorPost";
import { runsJobs } from "@/lib/role";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SCHEME = "leaf = keccak256(utf8(token|block|results)); pairs hashed in sorted order; root on chain in a transaction from the ledger wallet to itself, calldata = utf8('corbel-ledger') + batch id (8 bytes) + root";

/**
 * GET /api/ledger → the verdict batches (Merkle roots, how many verdicts each, on chain or not, when written), how
 * much of the last week is on chain, the ledger wallet and its gas, and the outcomes of verdicts a week old.
 * GET /api/ledger?token=0x… → that token's committed verdicts, each with the exact leaf text and its proof.
 * The background process closes a batch once an hour and writes it; a web process only reads.
 */
export async function GET(req: Request) {
  const g = await guardWait(req, "launches");
  if ("blocked" in g) return g.blocked;
  try {
    if (runsJobs()) {
      closeBatch();
      void postBacklog();
      void anchorReceipts();
    }
    const t = new URL(req.url).searchParams.get("token");
    if (t !== null) {
      const a = parseAddress(t);
      if (!a) return Response.json({ error: "Pass a token address." }, { status: 400 });
      return Response.json({ token: a, verdicts: proofsFor(a), wallet: anchorAddress(), scheme: SCHEME });
    }
    const cov = coverage(7), rc = receiptCoverage(7), gas = await anchorGas();
    // a record is overdue when the newest batch closed more than two hours ago, or a closed batch is still off chain
    const overdue = !!anchorAddress() && cov.closed > cov.posted;
    return Response.json(
      {
        batches: batches(),
        outcomes: outcomes(),
        poster: !!anchorAddress(),
        wallet: anchorAddress(),
        gas: gas === null ? null : { eth: gas, low: gas < LOW_GAS_ETH },
        week: { verdicts: cov, receipts: rc },
        overdue,
        scheme: SCHEME,
      },
      { headers: { "cache-control": "public, max-age=60" } },
    );
  } finally {
    g.release();
  }
}
