/**
 * Receipts for paid requests (roadmap "Receipts on chain", 2 Dec 2026).
 *
 * Every spend of Credits (a model call, a picture, GPU minutes, a tool paid with a key) is a row in the credits ledger.
 * Each closed UTC hour becomes one batch: every spend of that hour is a leaf
 *   keccak256(utf8("corbel-receipt v1|<id>|<wallet>|<kind>|<usd to 6 places>|<at ms>"))
 * and the batch root is a Merkle root over the leaves in id order, each pair hashed in sorted order (the common
 * on-chain verifier rule). The hourly anchor transaction carries the root, so a wallet can prove any one of its spends
 * against a value on the chain without anyone else's spends being shown: the public list has only the hour, the count
 * and the root.
 */
import { keccak256, stringToHex, concatHex, toHex, type Hex } from "viem";
import { postAnchor } from "./anchorPost";
import { creditsDb } from "./credits";
import { store } from "./store";

export type Spend = { id: number; wallet: string; kind: string; usd: number; at: number };
export type Batch = { hour: number; n: number; root: Hex; tx?: string | null; postedAt?: number | null };

const HOUR = 3_600_000;

export function leafOf(s: Spend): Hex {
  return keccak256(stringToHex(`corbel-receipt v1|${s.id}|${s.wallet.toLowerCase()}|${s.kind}|${s.usd.toFixed(6)}|${s.at}`));
}

const pair = (a: Hex, b: Hex): Hex => keccak256(a.toLowerCase() < b.toLowerCase() ? concatHex([a, b]) : concatHex([b, a]));

/** Merkle levels from the leaves up; an odd node is carried up as it is. */
function levels(leaves: Hex[]): Hex[][] {
  const out: Hex[][] = [leaves];
  while (out.at(-1)!.length > 1) {
    const cur = out.at(-1)!;
    const next: Hex[] = [];
    for (let i = 0; i < cur.length; i += 2) next.push(i + 1 < cur.length ? pair(cur[i]!, cur[i + 1]!) : cur[i]!);
    out.push(next);
  }
  return out;
}

export function rootOf(leaves: Hex[]): Hex | null {
  return leaves.length ? levels(leaves).at(-1)![0]! : null;
}

export function proofOf(leaves: Hex[], index: number): Hex[] {
  const proof: Hex[] = [];
  let i = index;
  for (const lvl of levels(leaves).slice(0, -1)) {
    const sib = i % 2 === 0 ? i + 1 : i - 1;
    if (sib < lvl.length) proof.push(lvl[sib]!);
    i = Math.floor(i / 2);
  }
  return proof;
}

export function verify(leaf: Hex, proof: Hex[], root: Hex): boolean {
  return proof.reduce((h, p) => pair(h, p), leaf).toLowerCase() === root.toLowerCase();
}

function spendsOf(hour: number): Spend[] {
  const d = creditsDb();
  if (!d) return [];
  return d.prepare("SELECT id, wallet, kind, usd, at FROM spends WHERE at >= ? AND at < ? ORDER BY id").all(hour, hour + HOUR) as Spend[];
}

/** One closed hour's batch, or null for an hour with no paid request (and for the hour still open). */
export function batchOf(hour: number, now = Date.now()): Batch | null {
  const h = Math.floor(hour / HOUR) * HOUR;
  if (h + HOUR > now) return null;
  const s = spendsOf(h);
  const root = rootOf(s.map(leafOf));
  return root ? { hour: h, n: s.length, root } : null;
}

/** Posted roots: one row per closed hour that had paid requests, with the transaction that carries it once posted. */
const anchorDb = () => store("receipts", "CREATE TABLE IF NOT EXISTS anchors (hour INTEGER PRIMARY KEY, root TEXT NOT NULL, n INTEGER NOT NULL, tx TEXT, at INTEGER NOT NULL);");
const txOf = (hour: number) => (anchorDb()?.prepare("SELECT tx FROM anchors WHERE hour = ?").get(hour) as { tx: string | null } | undefined)?.tx ?? null;

/** "corbel-receipts" then the hour (8 bytes, seconds) and the root: the calldata of a posting, readable by anyone. */
const MARK = toHex("corbel-receipts");
let anchoring = false;

/**
 * Posts closed hours' roots on chain, oldest first, a few per run (lib/anchorPost: one transaction from the ledger
 * wallet to itself whose calldata is MARK, the hour and the root). Runs only when LEDGER_KEY is set on the server; until
 * then every batch says "not posted". An hour that failed is tried again on the next run; hours up to a week back are
 * caught up, each marked with when it was written.
 */
export async function anchorReceipts(now = Date.now(), max = 3) {
  const d = anchorDb();
  if (anchoring || !d || !process.env.LEDGER_KEY) return;
  anchoring = true;
  try {
    let sent = 0;
    for (const b of recentBatches(7 * 24, now).reverse()) {
      if (sent >= max) break;
      if (txOf(b.hour)) continue;
      d.prepare("INSERT OR IGNORE INTO anchors (hour, root, n, at) VALUES (?, ?, ?, ?)").run(b.hour, b.root, b.n, now);
      sent++;
      const tx = await postAnchor(`${MARK}${Math.floor(b.hour / 1000).toString(16).padStart(16, "0")}${b.root.slice(2)}` as Hex);
      if (tx) d.prepare("UPDATE anchors SET tx = ?, at = ? WHERE hour = ?").run(tx, Date.now(), b.hour);
    }
  } catch (e) {
    console.error("[receipts] post failed", (e as Error).message?.slice(0, 120));
  } finally {
    anchoring = false;
  }
}

/** Of the closed hours with paid requests in the last `days` days, how many are on chain. */
export function receiptCoverage(days = 7, now = Date.now()): { closed: number; posted: number } {
  const all = recentBatches(days * 24, now);
  return { closed: all.length, posted: all.filter((b) => b.tx).length };
}

const postedAtOf = (hour: number) => (anchorDb()?.prepare("SELECT at FROM anchors WHERE hour = ? AND tx IS NOT NULL").get(hour) as { at: number } | undefined)?.at ?? null;

/** Closed hours with paid requests, newest first. */
export function recentBatches(hours = 48, now = Date.now()): Batch[] {
  const last = Math.floor(now / HOUR) * HOUR - HOUR;
  const out: Batch[] = [];
  for (let h = last; h > last - hours * HOUR; h -= HOUR) {
    const b = batchOf(h, now);
    if (b) out.push({ ...b, tx: txOf(b.hour), postedAt: postedAtOf(b.hour) });
  }
  return out;
}

/** The receipt of one spend for its own wallet: the leaf's fields, the proof and the batch root. */
export function receiptOf(id: number, wallet: string, now = Date.now()) {
  const d = creditsDb();
  const row = d?.prepare("SELECT id, wallet, kind, usd, at FROM spends WHERE id = ?").get(id) as Spend | undefined;
  if (!row || row.wallet.toLowerCase() !== wallet.toLowerCase()) return null;
  const h = Math.floor(row.at / HOUR) * HOUR;
  if (h + HOUR > now) return { pending: true as const, spend: row, closesAt: h + HOUR };
  const all = spendsOf(h);
  const leaves = all.map(leafOf);
  const i = all.findIndex((s) => s.id === row.id);
  return { pending: false as const, spend: row, leaf: leaves[i]!, proof: proofOf(leaves, i), root: rootOf(leaves)!, hour: h, n: all.length, tx: txOf(h) };
}
