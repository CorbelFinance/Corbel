import { asVisitor, getClient, readNet } from "@corbel/data/chain";

export const dynamic = "force-dynamic";

/**
 * The header's block and gas: one RPC read per 10 s for all visitors, and never more than one at a time. A visitor
 * gets the last value at once while a fresh one is read in the background; only the very first ask waits, and at most
 * 5 s. The browser never talks to the RPC itself. (Each visitor used to start their own read when the node was slow,
 * and the queue behind a busy node grew without end.)
 */
type Body = { block: string; gasPriceGwei: string } | null;
const G = globalThis as unknown as { __corbelNet?: { at: number; body: Body; reading: Promise<void> | null } };
const box = (G.__corbelNet ??= { at: 0, body: null, reading: null });
const TTL = 10_000;

function refresh(): Promise<void> {
  if (box.reading) return box.reading;
  box.reading = asVisitor(() => readNet(getClient(process.env.RPC_URL)))
    .then((snap) => {
      // a failed read keeps the last good value; the header shows it until the node answers again
      if (snap) box.body = { block: snap.block.toString(), gasPriceGwei: (Number(snap.gasPriceWei) / 1e9).toFixed(3) };
      box.at = Date.now();
    })
    .catch(() => {
      box.at = Date.now();
    })
    .finally(() => {
      box.reading = null;
    });
  return box.reading;
}

export async function GET() {
  if (Date.now() - box.at > TTL) {
    const r = refresh();
    if (!box.body) await Promise.race([r, new Promise((ok) => setTimeout(ok, 5_000))]);
  }
  // no data (RPC down) is a normal state for the header, not an error
  return Response.json(box.body ?? { block: null }, {
    status: 200,
    headers: { "cache-control": "public, max-age=5" },
  });
}
