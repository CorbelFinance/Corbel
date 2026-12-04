/**
 * Log reads in windows. The nodes refuse a log query over 10M blocks, one that matches more than 10,000 logs, and the
 * limiter refuses an answer over RPC_MAX_ANSWER (3 MB): the range is read in windows, and a refused window is split in
 * two and read again, down to a floor. Oldest first.
 */
import type { PublicClient } from "viem";

const START = 5_000_000n;
const FLOOR = 2_000n;

export async function logsInWindows<T>(read: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint, step = START, maxCalls = 0): Promise<T[]> {
  const out: T[] = [];
  let lo = from;
  let w = step;
  let calls = 0;
  while (lo <= to) {
    // a slow node makes every window fail and split again: a cap keeps one read from turning into thousands of calls
    if (maxCalls && ++calls > maxCalls) throw new Error("log read gave up: too many windows");
    const hi = lo + w - 1n > to ? to : lo + w - 1n;
    try {
      out.push(...(await read(lo, hi)));
      lo = hi + 1n;
      w = step;
    } catch (e) {
      // a 429 is the node being busy, not the window being too big: the caller retries later
      if (/429|too many requests/i.test(String((e as Error)?.message ?? e))) throw e;
      if (w <= FLOOR) throw e;
      w = w / 2n;
    }
  }
  return out;
}

/** The head minus a few blocks: the official node can lag the head another node reported. */
export const safeHead = async (c: PublicClient) => (await c.getBlockNumber()) - 5n;
