/**
 * Creator fees on Robinhood Chain, from the creator-fee escrow's own events (roadmap "Creator fee ledger" and
 * "What a creator earned"). A launchpad's hook keeps each swap's creator fee, a keeper sweeps it about hourly into the
 * escrow as a credit to the creator, and the creator claims it from there. Four events tell all of it:
 *   Credited(recipient, depositor, amount)            ETH credited
 *   CreditedToken(recipient, token, depositor, amount) a token credited
 *   Claimed(recipient, amount) / ClaimedToken(recipient, token, amount)
 * Indexed in the background into a small local file: forward to the head every few minutes, and backward in history
 * until the escrow's first event. Read-only, public chain data only.
 */
import { bgEvery } from "@/lib/role";
import { getClient } from "@corbel/data/chain";
import { runsJobs } from "@/lib/role";
import type { PublicClient } from "viem";
import { store } from "./store";

export const ESCROW = "0xd3afeb2a57f70ef218aa82451c51b2fb0416ac9e";
const T = {
  credited: "0x4e45da441832cf53bdaa69235704fc0575e68210f459ee1562911024b12967d5",
  creditedToken: "0x5d104c62f50449fadfe6f4013c8f36588d32737f94b5ac9b83ddad33b3e1ffdf",
  claimed: "0xd8138f8a3f377c5259ca548e70e4c2de94f129f5a11036a15b69513cba2b426a",
  claimedToken: "0xdbc1ea3a8459e4c7e11fb385b52bbb5cc8c8ab85eec5d883ac9aa78c171f5141",
} as const;
const KIND: Record<string, "credit" | "claim"> = { [T.credited]: "credit", [T.creditedToken]: "credit", [T.claimed]: "claim", [T.claimedToken]: "claim" };
/** one query per window: 30k blocks is the node's usual range and answers fast (100k and 400k timed out, 2026-12-01) */
const WINDOW = 30_000n;
/** history is read back at most this far (about two months at ~9.5 blocks a second) */
const MAX_BACK = 50_000_000n;
const ETH = "eth";

const db = () =>
  store(
    "creatorfees",
    `CREATE TABLE IF NOT EXISTS ev (tx TEXT NOT NULL, li INTEGER NOT NULL, block INTEGER NOT NULL, at INTEGER, kind TEXT NOT NULL, recipient TEXT NOT NULL, token TEXT NOT NULL, depositor TEXT, amount TEXT NOT NULL, PRIMARY KEY (tx, li));
     CREATE INDEX IF NOT EXISTS ev_recipient ON ev (recipient);
     CREATE INDEX IF NOT EXISTS ev_block ON ev (block);
     CREATE TABLE IF NOT EXISTS prog (k TEXT PRIMARY KEY, v INTEGER NOT NULL);`,
  );

type Log = { topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
const addr = (t: string | undefined) => (t ? `0x${t.slice(26)}`.toLowerCase() : "");

function save(logs: Log[], blockTime: (b: number) => number) {
  const d = db();
  if (!d) return;
  const ins = d.prepare("INSERT OR IGNORE INTO ev (tx, li, block, at, kind, recipient, token, depositor, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const l of logs) {
    const t0 = l.topics[0]!;
    const kind = KIND[t0];
    if (!kind) continue;
    const block = Number(BigInt(l.blockNumber));
    const recipient = addr(l.topics[1]);
    const token = t0 === T.creditedToken || t0 === T.claimedToken ? addr(l.topics[2]) : ETH;
    const depositor = t0 === T.credited ? addr(l.topics[2]) : t0 === T.creditedToken ? addr(l.topics[3]) : null;
    const amount = BigInt(l.data.slice(0, 66)).toString();
    ins.run(l.transactionHash, Number(BigInt(l.logIndex)), block, blockTime(block), kind, recipient, token, depositor, amount);
  }
}

const prog = (k: string) => (db()?.prepare("SELECT v FROM prog WHERE k = ?").get(k) as { v: number } | undefined)?.v ?? null;
const setProg = (k: string, v: number) => db()?.prepare("INSERT INTO prog (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, v);

async function logs(client: PublicClient, from: bigint, to: bigint): Promise<Log[]> {
  return (await client.request({ method: "eth_getLogs", params: [{ address: ESCROW, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }] } as never)) as Log[];
}

/** Block time by a straight line between two known blocks: exact enough for hours and days. */
let clockAt: { at: number; fn: (b: number) => number } | null = null;
async function clock(client: PublicClient) {
  if (clockAt && Date.now() - clockAt.at < 6 * 3600_000) return clockAt.fn;
  const head = await client.getBlock();
  // a recent block: an old one is a slow read on the node (timed out every pass, 2026-12-01)
  const back = await client.getBlock({ blockNumber: head.number - 100_000n }).catch(() => null);
  if (!back) return (b: number) => Math.round((Number(head.timestamp) - (Number(head.number) - b) / 9.5) * 1000);
  const rate = Number(head.number - back.number) / Number(head.timestamp - back.timestamp);
  const fn = (b: number) => Math.round((Number(head.timestamp) - (Number(head.number) - b) / rate) * 1000);
  clockAt = { at: Date.now(), fn };
  return fn;
}

/** One pass: forward to the head, then a few windows back into history. */
export async function syncCreatorFees(client: PublicClient) {
  if (!db()) return;
  const head = (await client.getBlockNumber()) - 5n;
  const at = await clock(client);
  let hi = prog("high");
  if (hi === null) {
    hi = Number(head - WINDOW);
    setProg("high", hi);
    setProg("low", hi + 1);
  }
  for (let from = BigInt(hi) + 1n; from <= head; from += WINDOW) {
    const to = from + WINDOW - 1n < head ? from + WINDOW - 1n : head;
    const got = await logs(client, from, to).catch(() => null);
    if (!got) break; // the next pass picks up from here
    save(got, at);
    setProg("high", Number(to));
  }
  // history: up to 40 windows a pass; stops after the escrow's first event (20 empty windows in a row, about 17 hours)
  let low = prog("low")!, empty = prog("empty") ?? 0;
  for (let i = 0; i < 40 && empty < 20 && BigInt(low) > head - MAX_BACK; i++) {
    const to = BigInt(low) - 1n, from = to - WINDOW + 1n;
    const got = await logs(client, from, to).catch(() => null);
    if (!got) break;
    save(got, at);
    empty = got.length ? 0 : empty + 1;
    low = Number(from);
    setProg("low", low);
    setProg("empty", empty);
  }
}

export function startCreatorFees() {
  if (!runsJobs()) return; // a web process leaves this to the worker (lib/role)
  const G = globalThis as unknown as { __corbelCreatorFees?: boolean };
  if (G.__corbelCreatorFees) return;
  G.__corbelCreatorFees = true;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      const c = getClient(process.env.RPC_URL);
      // normal priority: a handful of calls every 5 minutes; as background work it waited behind the warm-ups for good
      if (c) await syncCreatorFees(c);
    } catch (e) {
      console.warn("[creator fees]", (e as Error).message?.slice(0, 160));
    } finally {
      busy = false;
    }
  };
  setTimeout(() => void run(), 90_000).unref();
  setInterval(() => void run(), bgEvery(5 * 60_000)).unref();
}

export type Sum = { token: string; credited: string; claimed: string; credits: number; lastCredit: number | null };

/** What one wallet was credited and has claimed, per currency, from the index. */
export function earnedBy(wallet: string) {
  const d = db();
  if (!d) return null;
  const rows = d
    .prepare("SELECT token, kind, amount, at FROM ev WHERE recipient = ?")
    .all(wallet.toLowerCase()) as { token: string; kind: string; amount: string; at: number | null }[];
  const by = new Map<string, Sum>();
  const deps = new Map<string, number>();
  for (const r of rows) {
    const x = by.get(r.token) ?? { token: r.token, credited: "0", claimed: "0", credits: 0, lastCredit: null };
    if (r.kind === "credit") {
      x.credited = (BigInt(x.credited) + BigInt(r.amount)).toString();
      x.credits++;
      x.lastCredit = Math.max(x.lastCredit ?? 0, r.at ?? 0) || null;
    } else x.claimed = (BigInt(x.claimed) + BigInt(r.amount)).toString();
    by.set(r.token, x);
  }
  for (const r of d.prepare("SELECT depositor, COUNT(*) n FROM ev WHERE recipient = ? AND depositor IS NOT NULL GROUP BY depositor ORDER BY n DESC LIMIT 5").all(wallet.toLowerCase()) as { depositor: string; n: number }[]) deps.set(r.depositor, r.n);
  return { sums: [...by.values()], depositors: [...deps.entries()].map(([address, credits]) => ({ address, credits })) };
}

/** The ledger: wallets by ETH credited in a window (ms back from now), with their token credits counted. */
export function ledger(sinceMs: number, limit = 50) {
  const d = db();
  if (!d) return null;
  const since = Date.now() - sinceMs;
  // summed in SQLite, not in JS: the escrow has close to a million events, and loading them all every minute (twice,
  // week and all time) took the worker past 3 GB (found 2 Dec 2026 by switching jobs off one by one). Sums of wei are
  // REAL here: exact to about 15 digits, far below what is shown.
  const rows = d
    .prepare(
      `SELECT recipient AS wallet,
              TOTAL(CASE WHEN kind = 'credit' AND token = ? THEN CAST(amount AS REAL) END) AS eth,
              TOTAL(CASE WHEN kind <> 'credit' AND token = ? THEN CAST(amount AS REAL) END) AS claimedEth,
              SUM(kind = 'credit') AS credits,
              COUNT(DISTINCT CASE WHEN kind = 'credit' AND token <> ? THEN token END) AS tokens,
              MAX(CASE WHEN kind = 'credit' THEN at END) AS last
         FROM ev WHERE at >= ?
        GROUP BY recipient HAVING credits > 0
        ORDER BY eth DESC, credits DESC LIMIT ?`,
    )
    .all(ETH, ETH, ETH, since, limit) as { wallet: string; eth: number; claimedEth: number; credits: number; tokens: number; last: number | null }[];
  const wei = (x: number) => BigInt(Math.round(x)).toString();
  const lowB = prog("low"), hiB = prog("high");
  return {
    covered: { from: lowB, to: hiB },
    wallets: rows.map((x) => ({ wallet: x.wallet, eth: wei(x.eth), claimedEth: wei(x.claimedEth), credits: x.credits, tokens: x.tokens, last: x.last ?? 0 })),
  };
}
