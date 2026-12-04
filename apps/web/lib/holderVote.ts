/**
 * Holder votes read from CorbelVote (packages/config votes.ts). Everything comes from the chain: the proposals, every
 * Voted event (the last one per wallet counts), and each voter's weight, which is their $CORBEL balance at the
 * snapshot block summed from the token's own Transfer events from its first block. No archive node is needed, so the
 * public script (scripts/vote-count.mjs) gets the same numbers. Excluded wallets: VOTE_EXCLUDED, the v4 pool manager
 * and the team's wallets from the server's lists.
 */
import { keccak256, parseAbi, parseAbiItem, toBytes, type Address, type Hex } from "viem";
import { getClient, RH } from "@corbel/data/chain";
import { VOTE_CONTRACT, VOTE_EXCLUDED, VOTE_FROM_BLOCK, VOTE_QUORUM, VOTES, voteText } from "@corbel/config";
import { store } from "./store";

const TOKEN = "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1" as Address;
const TOKEN_FROM = BigInt(process.env.CORBEL_TOKEN_FROM ?? "119110446");
const ABI = parseAbi([
  "function count() view returns (uint256)",
  "function proposal(uint256 id) view returns ((bytes32 title, uint8 options, uint64 snapshotBlock, uint64 endsAt))",
  "function nonces(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
]);
const VOTED = parseAbiItem("event Voted(uint256 indexed id, address indexed voter, uint8 option)");
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

const list = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter((x) => /^0x[0-9a-f]{40}$/.test(x));
/** Wallets that never vote: the published list, the pool manager, and the team's wallets. */
export function excluded(): Set<string> {
  return new Set([
    ...VOTE_EXCLUDED.map((x) => x.address.toLowerCase()),
    RH.V4_POOL_MANAGER.toLowerCase(),
    ...list(process.env.TEAM_WALLETS),
    ...list(process.env.ADMIN_WALLETS),
    ...list(process.env.NO_POINTS_WALLETS),
    ...list(process.env.VOTE_EXCLUDE),
  ]);
}

type PubClient = NonNullable<ReturnType<typeof getClient>>;
const l2Cache = new Map<string, bigint>();
const snapDb = () => store("votesnap", "CREATE TABLE IF NOT EXISTS snap (l1 TEXT PRIMARY KEY, l2 TEXT NOT NULL);");
/** A call to a busy node: a few tries with a growing wait before it gives up. */
async function retry<T>(f: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
    }
  }
}
/**
 * The Robinhood Chain block a vote's snapshot points to. The contract stores an Ethereum (L1) block number, because on
 * this chain a contract's block.number is the L1 one; the weight is read at the last Robinhood Chain block whose
 * l1BlockNumber is not above it.
 */
export async function l2At(client: PubClient, l1: bigint): Promise<bigint> {
  const hit = l2Cache.get(String(l1));
  if (hit !== undefined) return hit;
  const disk = snapDb()?.prepare("SELECT l2 FROM snap WHERE l1 = ?").get(String(l1)) as { l2: string } | undefined;
  if (disk) {
    l2Cache.set(String(l1), BigInt(disk.l2));
    return BigInt(disk.l2);
  }
  // a busy node answers 429 now and then: each step tries again after a short wait instead of failing the whole count
  const l1Of = async (n: bigint): Promise<bigint> => {
    for (let i = 0; ; i++) {
      try {
        return BigInt(((await client.request({ method: "eth_getBlockByNumber" as never, params: [`0x${n.toString(16)}`, false] as never })) as { l1BlockNumber: string }).l1BlockNumber);
      } catch (e) {
        if (i >= 4) throw e;
        await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
      }
    }
  };
  let lo = BigInt(VOTE_FROM_BLOCK), hi = await client.getBlockNumber();
  if ((await l1Of(hi)) <= l1) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if ((await l1Of(mid)) <= l1) lo = mid;
    else hi = mid - 1n;
  }
  l2Cache.set(String(l1), lo);
  snapDb()?.prepare("INSERT OR REPLACE INTO snap (l1, l2) VALUES (?, ?)").run(String(l1), String(lo));
  return lo;
}

const weightCache = new Map<string, bigint>();
/** A wallet's $CORBEL at the end of `block`, from every Transfer in and out since the token's first block. */
async function balanceAt(client: NonNullable<ReturnType<typeof getClient>>, who: Address, block: bigint): Promise<bigint> {
  const k = `${who.toLowerCase()}:${block}`;
  const hit = weightCache.get(k);
  if (hit !== undefined) return hit;
  let sum = 0n;
  for (let a = TOKEN_FROM; a <= block; a += 5_000_000n) {
    const b = a + 4_999_999n < block ? a + 4_999_999n : block;
    const [inn, out] = await Promise.all([
      client.getLogs({ address: TOKEN, event: TRANSFER, args: { to: who }, fromBlock: a, toBlock: b }),
      client.getLogs({ address: TOKEN, event: TRANSFER, args: { from: who }, fromBlock: a, toBlock: b }),
    ]);
    for (const l of inn) sum += l.args.value ?? 0n;
    for (const l of out) sum -= l.args.value ?? 0n;
  }
  weightCache.set(k, sum);
  return sum;
}

export type Tally = {
  id: number;
  text: { question: string; options: string[]; details: string[]; payout?: { now: number; locked: number; days: number }[]; withdrawn?: string } | null;
  textMatches: boolean;
  options: number;
  /** the Ethereum block number written in the contract, and the Robinhood Chain block it points to */
  snapshotL1: number;
  snapshotBlock: number;
  endsAt: number;
  open: boolean;
  byWeight: number[];
  byWallets: number[];
  weight: number;
  quorum: { needed: number; reached: boolean };
  votes: { voter: string; option: number; weight: number; tx: string; block: number; excluded: boolean }[];
};

const cache = new Map<number, { at: number; t: Tally }>();

/** Every vote on the contract, newest first, with its live count (cached 30 s). */
export async function tallies(): Promise<Tally[]> {
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("chain reads are paused");
  const n = Number(await client.readContract({ address: VOTE_CONTRACT as Address, abi: ABI, functionName: "count" }));
  const out: Tally[] = [];
  for (let id = n - 1; id >= 0; id--) out.push(await tally(id));
  return out;
}

export async function tally(id: number): Promise<Tally> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 30_000) return hit.t;
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("chain reads are paused");
  const p = await retry(() => client.readContract({ address: VOTE_CONTRACT as Address, abi: ABI, functionName: "proposal", args: [BigInt(id)] }));
  const known = VOTES.find((v) => v.id === id);
  if (known?.withdrawn) {
    const t: Tally = {
      id,
      text: { question: known.question, options: known.options, details: known.details, payout: known.payout, withdrawn: known.withdrawn },
      textMatches: keccak256(toBytes(voteText(known))) === (p.title as Hex),
      options: p.options,
      snapshotL1: Number(p.snapshotBlock),
      snapshotBlock: 0,
      endsAt: Number(p.endsAt),
      open: false,
      byWeight: Array.from({ length: p.options }, () => 0),
      byWallets: Array.from({ length: p.options }, () => 0),
      weight: 0,
      quorum: { needed: 0, reached: false },
      votes: [],
    };
    cache.set(id, { at: Date.now() + 10 * 60_000, t });
    return t;
  }
  const head = (await client.getBlockNumber()) - 5n;
  const logs = [];
  for (let a = BigInt(VOTE_FROM_BLOCK); a <= head; a += 200_000n) {
    const b = a + 199_999n < head ? a + 199_999n : head;
    logs.push(...(await retry(() => client.getLogs({ address: VOTE_CONTRACT as Address, event: VOTED, args: { id: BigInt(id) }, fromBlock: a, toBlock: b }))));
  }
  // the last vote of each wallet counts
  const last = new Map<string, { option: number; tx: string; block: number }>();
  for (const l of logs) last.set(l.args.voter!.toLowerCase(), { option: Number(l.args.option), tx: l.transactionHash, block: Number(l.blockNumber) });
  const ex = excluded();
  const snap = await l2At(client, BigInt(p.snapshotBlock));
  const votes = [];
  for (const [voter, v] of last) {
    const w = await balanceAt(client, voter as Address, snap);
    votes.push({ voter, option: v.option, weight: Number(w) / 1e18, tx: v.tx, block: v.block, excluded: ex.has(voter) });
  }
  const byWeight = Array.from({ length: p.options }, () => 0), byWallets = Array.from({ length: p.options }, () => 0);
  for (const v of votes) {
    if (v.excluded || v.weight <= 0) continue;
    byWeight[v.option]! += v.weight;
    byWallets[v.option]! += 1;
  }
  const supply = Number(await client.readContract({ address: TOKEN, abi: ABI, functionName: "totalSupply" })) / 1e18;
  const weight = byWeight.reduce((a, b) => a + b, 0);
  const text = VOTES.find((v) => v.id === id) ?? null;
  const t: Tally = {
    id,
    text: text && { question: text.question, options: text.options, details: text.details, payout: text.payout, withdrawn: text.withdrawn },
    textMatches: !!text && keccak256(toBytes(voteText(text))) === (p.title as Hex),
    options: p.options,
    snapshotL1: Number(p.snapshotBlock),
    snapshotBlock: Number(snap),
    endsAt: Number(p.endsAt),
    open: Date.now() / 1000 < Number(p.endsAt),
    byWeight,
    byWallets,
    weight,
    quorum: { needed: supply * VOTE_QUORUM, reached: weight >= supply * VOTE_QUORUM },
    votes: votes.sort((a, b) => b.weight - a.weight),
  };
  cache.set(id, { at: Date.now(), t });
  return t;
}

/** The next nonce a wallet signs a gasless vote with. */
export async function nonceOf(voter: Address): Promise<number> {
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("chain reads are paused");
  return Number(await client.readContract({ address: VOTE_CONTRACT as Address, abi: ABI, functionName: "nonces", args: [voter] }));
}

/** A wallet's weight in a vote (its balance at that vote's snapshot block), for the page before it signs. */
export async function weightIn(id: number, voter: Address): Promise<number> {
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("chain reads are paused");
  const p = await client.readContract({ address: VOTE_CONTRACT as Address, abi: ABI, functionName: "proposal", args: [BigInt(id)] });
  return excluded().has(voter.toLowerCase()) ? 0 : Number(await balanceAt(client, voter, await l2At(client, BigInt(p.snapshotBlock)))) / 1e18;
}

/** The EIP-712 data a voter signs: the same domain the contract builds. */
export const voteTyped = (id: number, option: number, nonce: number, deadline: number) => ({
  domain: { name: "Corbel holder vote", version: "1", chainId: 4663, verifyingContract: VOTE_CONTRACT as Address },
  types: { Vote: [{ name: "id", type: "uint256" }, { name: "option", type: "uint8" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
  primaryType: "Vote" as const,
  message: { id: BigInt(id), option, nonce: BigInt(nonce), deadline: BigInt(deadline) },
});
