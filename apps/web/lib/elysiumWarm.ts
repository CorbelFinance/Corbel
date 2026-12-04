/**
 * Keeps Elysium's heavy reads warm for its busiest tokens: every five minutes, one token at a time, the holders (only
 * the blocks since the last read after the first pass) and the last day of swaps. A visitor who opens one of them gets
 * the chart, the tape and the holders at once instead of waiting for the chain.
 */
import { bgEvery } from "@/lib/role";
import { elyPairsOf, elyReady, elyTokens } from "./elysium";
import { runsJobs } from "@/lib/role";
import { elyHolders } from "./elysiumDeep";
import { elyTrades } from "./elysiumTrades";

const EVERY = bgEvery(5 * 60_000);
const TOP = 10;

export function startElyWarm() {
  if (!runsJobs()) return; // a web process leaves this to the worker (lib/role)
  const G = globalThis as unknown as { __corbelElyWarm?: boolean };
  if (G.__corbelElyWarm || process.env.WARM_READS_OFF === "1") return;
  G.__corbelElyWarm = true;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    const t0 = Date.now();
    let done = 0;
    try {
      if (!(await elyReady())) return;
      // the radar first: its fresh pools need a block read each, the slowest cold answer on the network
      await import("./elysiumDeep").then(async (m) => m.elyRadar(await (await import("./elysium")).elyPairs())).catch(() => null);
      // the launch index runs beside the token reads: its first pass walks the whole chain and must not hold them up
      void import("./elysiumIndex").then((m) => m.elyIndexRefresh()).catch(() => null);
      const rows = (await elyTokens()).rows.slice(0, TOP);
      for (const r of rows) {
        await elyTrades(r.address).catch(() => null);
        const pools = (await elyPairsOf(r.address).catch(() => [])).map((p) => p.pairAddress).filter((p) => p.length === 42);
        await elyHolders(r.address, pools).catch(() => null);
        done++;
      }
      // pool fees last: hook pools take their fee from the swaps just read
      await import("./elyAdapt").then((m) => m.elyEarnBody()).catch(() => null);
    } finally {
      busy = false;
      console.log("[elysium warm]", { tokens: done, ms: Date.now() - t0 });
    }
  };
  setTimeout(() => void run(), 90_000).unref();
  setInterval(() => void run(), EVERY).unref();
}
