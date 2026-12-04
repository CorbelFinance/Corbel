#!/usr/bin/env node
/**
 * Recount a $CORBEL holder vote yourself, from the chain only. No dependencies: Node 18+ and any Robinhood Chain RPC.
 *
 *   node scripts/vote-count.mjs <rpc url> <vote id> [extra excluded addresses, comma separated]
 *
 * What it does, the same way corbel.finance/vote counts:
 *  1. reads the vote from CorbelVote (0xf14fdd854925d01c975d8c0e8e93f79295cf1b7a): options, snapshot block, end;
 *  2. reads every Voted event of that vote; each wallet's last vote counts;
 *  3. finds the snapshot: the contract keeps an Ethereum (L1) block number, since a contract's block.number on this chain
 *     is the L1 one; the snapshot is the last Robinhood Chain block whose l1BlockNumber is not above it;
 *  4. weighs each voter by their $CORBEL balance at that block, summed from the token's own Transfer events since its
 *     first block (no archive node needed);
 *  5. leaves out the published excluded addresses (pools, lockers, the burn contract) and any you add;
 *  6. prints the count by weight and by wallets.
 */
const [rpc, idArg, extra = ""] = process.argv.slice(2);
if (!rpc || idArg === undefined) {
  console.error("usage: node scripts/vote-count.mjs <rpc url> <vote id> [excluded,addresses]");
  process.exit(1);
}
const VOTE = "0xf14fdd854925d01c975d8c0e8e93f79295cf1b7a";
const TOKEN = "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1";
const VOTE_FROM = 127_396_552n, TOKEN_FROM = 119_110_446n, STEP = 5_000_000n;
const EXCLUDED = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
  "0x8e649485f2800ec9cb8f1382c6b27c5cb7782f98", // Fee Burn
  "0xd0f7d8c6e9f6d80c297bebe4f7fd1b9c8125c32f", // HoodLock locker
  "0x267444d099b10fb5ed7c3cc7b7c767adca574952", // launchpad locker
  "0x736d76699c26d0d966744cae304c000d471f7f35", // launchpad locker (V1)
  ...extra.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean),
]);

let n = 0;
async function rpcCall(method, params) {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}
const hex = (v) => "0x" + BigInt(v).toString(16);
const pad = (a) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
// keccak256 of the event signatures, written out so the script needs no library
const TOPIC_VOTED = "0x094f80829c509370abb2d421a078ba5926755d3de25d021dacf7bbd19853f7a2"; // Voted(uint256,address,uint8)
const TOPIC_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

async function logs(address, topics, from, to) {
  const out = [];
  for (let a = from; a <= to; a += STEP) {
    const b = a + STEP - 1n < to ? a + STEP - 1n : to;
    out.push(...(await rpcCall("eth_getLogs", [{ address, topics, fromBlock: hex(a), toBlock: hex(b) }])));
  }
  return out;
}

const id = BigInt(idArg);
// proposal(uint256) -> (bytes32 title, uint8 options, uint64 snapshotBlock, uint64 endsAt)
const raw = await rpcCall("eth_call", [{ to: VOTE, data: "0x30326c17" + id.toString(16).padStart(64, "0") }, "latest"]);
const word = (i) => BigInt("0x" + raw.slice(2 + i * 64, 2 + (i + 1) * 64));
const options = Number(word(1)), snapshotL1 = word(2), endsAt = Number(word(3));
const head = BigInt(await rpcCall("eth_blockNumber", []));
const l1Of = async (b) => BigInt((await rpcCall("eth_getBlockByNumber", [hex(b), false])).l1BlockNumber);
// the last Robinhood Chain block whose Ethereum block number is not above the snapshot
let lo = VOTE_FROM, hi = head;
if ((await l1Of(hi)) <= snapshotL1) lo = hi;
while (lo < hi) {
  const mid = (lo + hi + 1n) / 2n;
  if ((await l1Of(mid)) <= snapshotL1) lo = mid;
  else hi = mid - 1n;
}
const snapshot = lo;

// every Voted event of this vote, oldest first; a later vote of the same wallet replaces its earlier one
const all = await logs(VOTE, [TOPIC_VOTED, pad(hex(id))], VOTE_FROM, head);
const last = new Map();
for (const l of all) last.set("0x" + l.topics[2].slice(26), Number(BigInt(l.data)));

async function balanceAt(who) {
  let sum = 0n;
  for (const l of await logs(TOKEN, [TOPIC_TRANSFER, null, pad(who)], TOKEN_FROM, snapshot)) sum += BigInt(l.data);
  for (const l of await logs(TOKEN, [TOPIC_TRANSFER, pad(who)], TOKEN_FROM, snapshot)) sum -= BigInt(l.data);
  return sum;
}

const byWeight = Array(options).fill(0n), byWallets = Array(options).fill(0);
for (const [voter, option] of last) {
  if (EXCLUDED.has(voter)) continue;
  const w = await balanceAt(voter);
  if (w <= 0n) continue;
  byWeight[option] += w;
  byWallets[option] += 1;
  console.log(`${voter}  ${String.fromCharCode(65 + option)}  ${(Number(w) / 1e18).toLocaleString("en-US")}`);
}
console.log(`\nvote ${id}: ${options} options, snapshot L1 ${snapshotL1} -> Robinhood Chain block ${snapshot}, ends ${new Date(endsAt * 1000).toISOString()}, ${all.length} votes cast`);
for (let i = 0; i < options; i++) console.log(`${String.fromCharCode(65 + i)}: ${(Number(byWeight[i]) / 1e18).toLocaleString("en-US")} $CORBEL, ${byWallets[i]} wallets`);
