/**
 * Checks a Corbel record without trusting Corbel: the leaf is hashed here from its own fields, the proof is folded here
 * up to a root, and the root is read from the transaction on Robinhood Chain through the chain's public node, not from
 * Corbel's server. Runs in the browser and in Node (scripts/verify-record.mjs does the same with no Corbel code).
 */
import { concatHex, keccak256, stringToHex, toHex, type Hex } from "viem";

/** The chain's own public node (it answers browsers directly). */
export const PUBLIC_NODE = "https://rpc.mainnet.chain.robinhood.com";

const pair = (a: Hex, b: Hex): Hex => (a.toLowerCase() < b.toLowerCase() ? keccak256(concatHex([a, b])) : keccak256(concatHex([b, a])));
export const foldProof = (leaf: Hex, proof: Hex[]): Hex => proof.reduce((h, p) => pair(h, p), leaf);

export const verdictLeaf = (token: string, block: string | null, raw: string): Hex => keccak256(toHex(`${token.toLowerCase()}|${block ?? ""}|${raw}`));
export const receiptLeaf = (s: { id: number; wallet: string; kind: string; usd: number; at: number }): Hex =>
  keccak256(stringToHex(`corbel-receipt v1|${s.id}|${s.wallet.toLowerCase()}|${s.kind}|${s.usd.toFixed(6)}|${s.at}`));

/** The calldata a record carries: the mark, an 8-byte number (batch id, or the hour in seconds) and the root. */
export const recordData = (mark: "corbel-ledger" | "corbel-receipts", n: number, root: Hex): Hex =>
  `${toHex(mark)}${n.toString(16).padStart(16, "0")}${root.slice(2)}`.toLowerCase() as Hex;

export type Step = { label: string; ok: boolean; detail: string };

/** Reads a transaction and its receipt from the public node. */
async function readTx(hash: string, node = PUBLIC_NODE) {
  const call = async (method: string) => {
    const r = await fetch(node, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [hash] }), signal: AbortSignal.timeout(20_000) });
    return ((await r.json()) as { result?: Record<string, string> | null }).result ?? null;
  };
  const [tx, rc] = await Promise.all([call("eth_getTransactionByHash"), call("eth_getTransactionReceipt")]);
  return tx ? { from: tx.from!.toLowerCase(), to: (tx.to ?? "").toLowerCase(), input: tx.input!.toLowerCase(), block: Number(tx.blockNumber ?? 0), ok: rc?.status === "0x1" } : null;
}

/**
 * The four checks of one record: the leaf from its fields, the proof up to the root, the transaction on chain from the
 * ledger wallet to itself, and the root in that transaction's calldata.
 */
export async function checkRecord(r: { leafGiven: Hex; leafMine: Hex; proof: Hex[]; root: Hex; tx: string | null; wallet: string | null; data: Hex }, node = PUBLIC_NODE): Promise<Step[]> {
  const steps: Step[] = [];
  const leafOk = r.leafMine.toLowerCase() === r.leafGiven.toLowerCase();
  steps.push({ label: "Leaf hashed here from the record's own fields", ok: leafOk, detail: r.leafMine });
  const top = foldProof(r.leafMine, r.proof);
  steps.push({ label: `Proof of ${r.proof.length} step${r.proof.length === 1 ? "" : "s"} folds to the root`, ok: top.toLowerCase() === r.root.toLowerCase(), detail: top });
  if (!r.tx) {
    steps.push({ label: "Root on chain", ok: false, detail: "not written yet: this batch is still waiting for its transaction" });
    return steps;
  }
  const t = await readTx(r.tx, node).catch(() => null);
  if (!t) {
    steps.push({ label: "Transaction read from the chain's public node", ok: false, detail: "the node did not answer; try again" });
    return steps;
  }
  const w = (r.wallet ?? "").toLowerCase();
  steps.push({ label: "Transaction is from the ledger wallet to itself and succeeded", ok: t.ok && t.from === t.to && (!w || t.from === w), detail: `${t.from} · block ${t.block.toLocaleString("en-US")}` });
  steps.push({ label: "The transaction carries this root", ok: t.input === r.data.toLowerCase(), detail: t.input.length > 2 ? `${t.input.slice(0, 42)}…` : "no calldata" });
  return steps;
}
