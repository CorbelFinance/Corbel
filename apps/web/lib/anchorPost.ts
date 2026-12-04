/**
 * One sender for every root Corbel writes on chain (the verdict ledger and the receipts of paid requests). The ledger
 * wallet (LEDGER_KEY on the server) sends a transaction to itself whose calldata is a mark, a number and a root; the
 * sends go out one after another, never two at once, so two records can never take the same nonce. Each send waits for
 * its block and counts only when the block says it succeeded.
 */
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhood } from "@corbel/data/chain";

const keyOf = () => {
  const k = process.env.LEDGER_KEY ?? "";
  return /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as Hex) : null;
};

/** The node the records go through: the first configured endpoint (the paid one), else RPC_URL. */
const nodeUrl = () => (process.env.RPC_URLS ?? "").split(",")[0]?.split("#")[0]?.trim() || process.env.RPC_URL || "";

/** The address that writes the records, or null when no ledger wallet is set. */
export function anchorAddress(): Hex | null {
  const k = keyOf();
  return k ? privateKeyToAccount(k).address : null;
}

let chain: Promise<unknown> = Promise.resolve();

/** Sends one record and waits for its block. Resolves to the transaction hash, or null when it could not be written. */
export function postAnchor(data: Hex): Promise<Hex | null> {
  const run = async (): Promise<Hex | null> => {
    const k = keyOf(), url = nodeUrl();
    if (!k || !url) return null;
    const account = privateKeyToAccount(k);
    const transport = http(url, { timeout: 30_000 });
    const w = createWalletClient({ account, chain: robinhood, transport });
    const p = createPublicClient({ chain: robinhood, transport });
    const tx = await w.sendTransaction({ to: account.address, value: 0n, data });
    const r = await p.waitForTransactionReceipt({ hash: tx, timeout: 60_000 });
    return r.status === "success" ? tx : null;
  };
  const next = chain.then(run, run);
  chain = next.catch(() => null);
  return next;
}

let gas: { at: number; eth: number | null } = { at: 0, eth: null };
/** What the ledger wallet holds for gas, read at most every 10 minutes. */
export async function anchorGas(): Promise<number | null> {
  const a = anchorAddress(), url = nodeUrl();
  if (!a || !url) return null;
  if (Date.now() - gas.at < 600_000) return gas.eth;
  try {
    const p = createPublicClient({ chain: robinhood, transport: http(url, { timeout: 15_000 }) });
    gas = { at: Date.now(), eth: Number(await p.getBalance({ address: a })) / 1e18 };
  } catch {
    gas = { at: Date.now(), eth: gas.eth };
  }
  return gas.eth;
}

/** Below this the page warns that records may stop (about two weeks of hourly records at today's gas). */
export const LOW_GAS_ETH = 0.0005;
