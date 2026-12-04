/**
 * Keeps the heavy reads warm for the tokens people ask about most: $CORBEL and the busiest tokens of the day. Every
 * twenty minutes it runs the verdict for each, one at a time, which fills the token check, the holders (kept on disk
 * too), the market and the creator dossier; a question then gets them at once instead of waiting a minute or more.
 */
import { verdict } from "./verdict";
import { runsJobs } from "@/lib/role";
import { internalRequest } from "./guard";

const CORBEL = "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1";
const BASES = new Set(["0x0000000000000000000000000000000000000000", "0x0bd7d308f8e1639fab988df18a8011f41eacad73", "0x5fc5360d0400a0fd4f2af552add042d716f1d168"]);
const EVERY = 20 * 60_000;
const TOP = 12;

async function busiest(): Promise<string[]> {
  try {
    const mod = await import("@/app/api/trending/route");
    const r = await mod.GET(internalRequest("/api/trending"));
    const j = (await r.json()) as { rows?: { token: string }[] };
    return (j.rows ?? []).map((x) => x.token.toLowerCase()).filter((t) => !BASES.has(t)).slice(0, TOP);
  } catch {
    return [];
  }
}

export function startWarmReads() {
  if (!runsJobs()) return; // a web process leaves this to the worker (lib/role)
  const G = globalThis as unknown as { __corbelWarmReads?: boolean };
  if (G.__corbelWarmReads || process.env.WARM_READS_OFF === "1") return;
  G.__corbelWarmReads = true;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    const t0 = Date.now();
    let done = 0;
    try {
      // while the nodes give about two reads a second (BG_MIN_MS floor on), thirteen full verdicts and a week of pool
      // flows every 20 minutes starve the tables people see and pushed the worker past its memory on the second pass
      // (2 Dec 2026): only the light part runs until a paid node is set (BG_MIN_MS=0)
      const light = Number(process.env.BG_MIN_MS ?? 600_000) > 0;
      for (const t of light ? [] : [...new Set([CORBEL, ...(await busiest())])]) {
        // background priority: a visitor's quote or check never waits behind a warm-up (2026-11-30)
        const { asBackground } = await import("@corbel/data/chain");
        if (!(process.env.CORBEL_OFF ?? "").includes("wr-verdict")) await asBackground(() => verdict(t)).catch(() => null);
        done++;
      }
      // liquidity in and out for every Earn pool and the creator-fee ledger: both read a week of logs, too slow to start
      // when a visitor opens them (2026-12-01: 15 s and 78 s cold)
      try {
        const { loadSnap } = await import("./snapshot");
        const snap = (globalThis as unknown as { __corbelEarn?: { snap: { rows: { pair: string; kind?: string }[] } | null } }).__corbelEarn?.snap ?? loadSnap<{ at: number; rows: { pair: string; kind?: string }[] }>("earn");
        const flows = await import("@/app/api/earn/flows/route");
        if (!light && !(process.env.CORBEL_OFF ?? "").includes("wr-flows")) for (const r of (snap?.rows ?? []).filter((x) => x.kind !== "v3")) await flows.GET(internalRequest(`/api/earn/flows?pair=${r.pair.toLowerCase()}`)).catch(() => null);
        const fees = await import("@/app/api/creator-fees/route");
        if (!(process.env.CORBEL_OFF ?? "").includes("wr-fees")) await fees.GET(internalRequest("/api/creator-fees")).catch(() => null);
      } catch {}
    } finally {
      busy = false;
      console.log("[warm reads]", { tokens: done, ms: Date.now() - t0 });
    }
  };
  setTimeout(() => void run(), Number(process.env.WARM_READS_FIRST_MS ?? 2 * 60_000)).unref();
  setInterval(() => void run(), EVERY).unref();
}
