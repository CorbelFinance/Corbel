/**
 * Memory watch for the web process. Every minute it reads the process's memory; it logs a line every ten minutes, and
 * every minute while memory is high, with the size of each registered cache, so a crash leaves a trail that names
 * what grew. Above the relief line it asks every registered cache to drop what it can rebuild (oldest first), well
 * before the service's hard limit kills the process.
 *
 *   MEM_LOG_MB      log every minute above this (default 1200)
 *   MEM_RELIEF_MB   ask caches to shrink above this (default 2200; the service limit is 3072)
 */
type Sizer = () => number;
type Relief = () => void;
const G = globalThis as unknown as { __corbelMem?: { sizers: Map<string, Sizer>; reliefs: Map<string, Relief>; started: boolean; lastRelief: number } };
const box = (G.__corbelMem ??= { sizers: new Map(), reliefs: new Map(), started: false, lastRelief: 0 });

/** A cache tells the watch how many entries it holds (or any number that grows with it). */
export function memSizer(name: string, fn: Sizer) {
  box.sizers.set(name, fn);
}

/** A cache tells the watch how to drop what it can rebuild. */
export function memRelief(name: string, fn: Relief) {
  box.reliefs.set(name, fn);
}

const mb = (n: number) => Math.round(n / 1048576);

function sizes() {
  const out: Record<string, number> = {};
  for (const [k, f] of box.sizers) {
    try {
      out[k] = f();
    } catch {
      out[k] = -1;
    }
  }
  return out;
}

export function startMemWatch() {
  if (box.started) return;
  box.started = true;
  const LOG = Number(process.env.MEM_LOG_MB ?? 1200), RELIEF = Number(process.env.MEM_RELIEF_MB ?? 2200);
  let tick = 0;
  const run = async () => {
    tick++;
    // what the chain was asked this minute and how it answered (operator log only)
    try {
      const r = (await import("@corbel/data/chain")).rpcStats?.();
      if (r) console.log("[rpc]", JSON.stringify(r));
    } catch {
      // the log line is optional
    }
    const m = process.memoryUsage();
    const rss = mb(m.rss);
    if (rss < LOG && tick % 10 !== 1) return;
    let gate: unknown = null;
    try {
      gate = (await import("@corbel/data/chain")).gateState?.() ?? null;
    } catch {
      gate = null;
    }
    const g = gate as { inflight?: number; queued?: number } | null;
    console.log("[mem]", JSON.stringify({ rss, heap: mb(m.heapUsed), heapTotal: mb(m.heapTotal), external: mb(m.external), buffers: mb(m.arrayBuffers), rpcInflight: g?.inflight ?? null, rpcQueued: g?.queued ?? null, caches: sizes() }));
    if (rss >= RELIEF && Date.now() - box.lastRelief > 60_000) {
      box.lastRelief = Date.now();
      for (const [k, f] of box.reliefs) {
        try {
          f();
        } catch (e) {
          console.error("[mem] relief", k, (e as Error).message);
        }
      }
      console.log("[mem] relief ran", JSON.stringify({ rssBefore: rss, caches: sizes() }));
    }
  };
  const t = setInterval(() => void run(), 60_000);
  t.unref?.();
  void run();
}
