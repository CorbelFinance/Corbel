/**
 * Media jobs that finish on the server (roadmap "Background jobs", 2026-12-02): the the GPU host job record, the one place a
 * finished job is settled, and the sweep that finishes jobs no page is waiting on. Used by /api/media (the site) and
 * /api/v1/media (a model key, for agents and MCP).
 */
import { createHash } from "node:crypto";
import { runsJobs } from "@/lib/role";
import { charge } from "./credits";
import { markupOf } from "./markup";
import { mediaDb } from "./mediaStore";
import { mediaStatus } from "./mediaUpstream";
import { rpStatus } from "./hostedMedia";
import { store } from "./store";

const db = mediaDb;
const today = () => new Date().toISOString().slice(0, 10);
/** The id a wallet's media jobs are kept under (a hash, never the address). */
export const mediaWho = (address: string) => createHash("sha256").update(`corbel-media:${address.toLowerCase()}`).digest("hex").slice(0, 32);
export const rpDb = () => store("rpjobs", "CREATE TABLE IF NOT EXISTS rp (id TEXT PRIMARY KEY, wallet TEXT NOT NULL, model TEXT NOT NULL, free INTEGER NOT NULL, most REAL NOT NULL, charged REAL, at INTEGER NOT NULL);");


/**
 * Settles one the GPU host job whose file is ready: the wallet pays what the GPU host charged plus its markup, once, and the file is
 * kept for it. Used by the page's own polling and by the sweep below; both run in this one process and the check and
 * the write sit together with no await between them, so a job is never charged twice.
 */
export function settleRp(id: string, st: { file: string; type: string; cost: number | null }) {
  const row = rpDb()?.prepare("SELECT wallet, model, free, most, charged FROM rp WHERE id = ?").get(id) as { wallet: string; model: string; free: number; most: number; charged: number | null } | undefined;
  if (row && row.charged == null) {
    const cost = st.cost ?? row.most;
    const paid = row.free ? 0 : charge(row.wallet, "model", cost * (1 + markupOf(row.wallet)), { ref: `media:${row.model}` });
    rpDb()?.prepare("UPDATE rp SET charged = ? WHERE id = ?").run(paid, id);
    db()?.prepare("INSERT INTO spend (day, tokens) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET tokens = tokens + excluded.tokens").run(today(), cost);
  }
  db()?.prepare("UPDATE jobs SET file = ?, type = ? WHERE id = ?").run(st.file, st.type, id);
}

/**
 * Background jobs (roadmap): every 30 s the server finishes the jobs of the last hour that no page is waiting on, so a
 * closed tab neither loses its file nor leaves a provider charge unpaid; a job that fails is never charged.
 */
const SWEEP = globalThis as unknown as { __corbelMediaSweep?: boolean };
export function startMediaSweep() {
  if (!runsJobs()) return; // a web process leaves this to the worker (lib/role)
  if (SWEEP.__corbelMediaSweep) return;
  SWEEP.__corbelMediaSweep = true;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      const jobs = (db()?.prepare("SELECT id, chat FROM jobs WHERE file IS NULL AND at > ?").all(Date.now() - 60 * 60_000) ?? []) as { id: string; chat: string }[];
      for (const j of jobs) {
        try {
          if (j.chat.startsWith("rp|")) {
            const r = rpDb()?.prepare("SELECT charged FROM rp WHERE id = ?").get(j.id) as { charged: number | null } | undefined;
            if (r && r.charged != null) continue; // failed earlier: nothing to fetch, nothing to charge
            const st = await rpStatus(j.chat.slice(3));
            if (st.state === "done") settleRp(j.id, st);
            else if (st.state === "failed") rpDb()?.prepare("UPDATE rp SET charged = 0 WHERE id = ? AND charged IS NULL").run(j.id);
          } else {
            const st = await mediaStatus(j.chat);
            if (st.state === "done") db()?.prepare("UPDATE jobs SET file = ?, type = ? WHERE id = ? AND file IS NULL").run(st.file, st.type, j.id);
          }
        } catch {
          // the provider did not answer: the next pass tries again
        }
      }
    } finally {
      busy = false;
    }
  };
  setInterval(() => void run(), 30_000).unref();
}
