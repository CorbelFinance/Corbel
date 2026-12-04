#!/usr/bin/env node
/**
 * Checks a Corbel verdict on your own machine, trusting nothing but Robinhood Chain.
 *
 *   npm i viem
 *   node verify-record.mjs <token address>
 *
 * 1. Fetches the token's newest committed verdict from https://corbel.finance/api/ledger?token=… (the record only).
 * 2. Hashes the leaf from the record's own fields: keccak256(utf8("<token>|<block>|<results>")).
 * 3. Folds the proof up to a root: each step hashes the pair in sorted order.
 * 4. Reads the transaction from Robinhood Chain's public node and checks it is from the ledger wallet to itself, it
 *    succeeded, and its calldata is utf8("corbel-ledger") + the batch id (8 bytes) + that root.
 * Every step prints what it saw. Exit code 0 only if all four pass.
 */
import { concatHex, keccak256, toHex } from "viem";

const SITE = process.env.CORBEL_SITE ?? "https://corbel.finance";
const NODE = process.env.RH_NODE ?? "https://rpc.mainnet.chain.robinhood.com";
const token = (process.argv[2] ?? "").trim();
if (!/^0x[0-9a-fA-F]{40}$/.test(token)) {
  console.error("usage: node verify-record.mjs <token address>");
  process.exit(2);
}

const pair = (a, b) => (a.toLowerCase() < b.toLowerCase() ? keccak256(concatHex([a, b])) : keccak256(concatHex([b, a])));
const rpc = async (method, params) => {
  const r = await fetch(NODE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return (await r.json()).result;
};
let failed = 0;
const step = (n, label, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${n}. ${label}\n      ${detail}`);
};

const rec = await (await fetch(`${SITE}/api/ledger?token=${token}`)).json();
const v = rec.verdicts?.[0];
if (!v) {
  console.log("No committed verdict for this token yet.");
  process.exit(1);
}
console.log(`Verdict of ${v.day}, batch #${v.batch}, ledger wallet ${rec.wallet ?? "(not given)"}\n`);

const leaf = keccak256(toHex(`${token.toLowerCase()}|${v.block ?? ""}|${v.raw}`));
step(1, "leaf hashed from the record's fields", leaf === v.leaf, leaf);

const top = v.proof.reduce((h, p) => pair(h, p), leaf);
step(2, `proof of ${v.proof.length} steps folds to the root`, top.toLowerCase() === v.root.toLowerCase(), top);

if (!v.tx) {
  step(3, "root written on chain", false, "this batch has no transaction yet");
  process.exit(1);
}
const [tx, rc] = await Promise.all([rpc("eth_getTransactionByHash", [v.tx]), rpc("eth_getTransactionReceipt", [v.tx])]);
const from = tx?.from?.toLowerCase(), to = tx?.to?.toLowerCase();
const wallet = (rec.wallet ?? from ?? "").toLowerCase();
step(3, "transaction from the ledger wallet to itself, succeeded", !!tx && rc?.status === "0x1" && from === to && from === wallet, `${v.tx} · from ${from} · block ${Number(tx?.blockNumber ?? 0)}`);

const want = `${toHex("corbel-ledger")}${v.batch.toString(16).padStart(16, "0")}${v.root.slice(2)}`.toLowerCase();
step(4, "the transaction carries this root", tx?.input?.toLowerCase() === want, tx?.input ?? "no transaction");

console.log(failed ? `\n${failed} check(s) failed.` : "\nAll four checks passed.");
process.exit(failed ? 1 : 0);
