import { asBackground, getClient, readHolders } from "@corbel/data/chain";
import { tokenPools } from "@corbel/indexer";
import { store } from "./store";

/**
 * One holders read per token, shared by /api/holders and the trust report (two minutes per token, one read at a
 * time). `brief` is what the Corbel score needs: shares of supply outside pools and burn.
 */
const BUSY = new Set(["0x0bd7d308f8e1639fab988df18a8011f41eacad73", "0x5fc5360d0400a0fd4f2af552add042d716f1d168"]);
const TTL = 30 * 60_000; // a full read takes up to a minute on a busy token; holders move slowly
const G = globalThis as unknown as { __corbelHolders?: { cache: Map<string, { at: number; body: Awaited<ReturnType<typeof readHolders>> }>; inflight: Map<string, ReturnType<typeof readHolders>> } };
const box = (G.__corbelHolders ??= { cache: new Map(), inflight: new Map() });

type Body = Awaited<ReturnType<typeof readHolders>>;
/** the last full read of each token, kept on disk: a restart serves it at once while a fresh one is read */
const disk = () => store("holderssnap", "CREATE TABLE IF NOT EXISTS snaps (token TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL);");
const DISK_MAX = 12 * 3_600_000;
const fromDisk = (key: string): { at: number; body: Body } | null => {
  try {
    const r = disk()?.prepare("SELECT at, body FROM snaps WHERE token = ?").get(key) as { at: number; body: string } | undefined;
    return r && Date.now() - r.at < DISK_MAX ? { at: r.at, body: JSON.parse(r.body, (_k, v) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v)) as Body } : null;
  } catch {
    return null;
  }
};
const toDisk = (key: string, at: number, body: Body) => {
  try {
    disk()?.prepare("INSERT OR REPLACE INTO snaps (token, at, body) VALUES (?, ?, ?)").run(key, at, JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? `${v}n` : v)));
  } catch {
    /* a full disk never breaks a read */
  }
};

/**
 * The fastest answer there is: memory, else the last read on disk (and a fresh read starts behind it), else a fresh read
 * if it finishes within `waitMs`; null when it does not (the read keeps going into the cache).
 */
export async function holdersFast(token: `0x${string}`, waitMs = 20_000): Promise<{ body: Body; at: number; stale: boolean } | null> {
  const key = token.toLowerCase();
  const hit = box.cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return { body: hit.body, at: hit.at, stale: false };
  const d = fromDisk(key);
  if (d) {
    box.cache.set(key, d);
    void holdersOf(token, true).catch(() => undefined);
    return { body: d.body, at: d.at, stale: true };
  }
  const p = holdersOf(token).then((body) => ({ body, at: Date.now(), stale: false }));
  return Promise.race([p, new Promise<null>((ok) => setTimeout(() => ok(null), waitMs))]).catch(() => null);
}

/** Tokens whose holders read failed lately: not read again for half an hour, so a refused token is not re-read on every visit. */
const failed = new Map<string, number>();
/** At most two holders reads at a time across all tokens: each can hold tens of MB while it reads. */
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(f: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((ok) => waiting.push(ok));
  running++;
  try {
    return await f();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export async function holdersOf(token: `0x${string}`, fresh = false) {
  const key = token.toLowerCase();
  const hit = box.cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.body;
  if (Date.now() - (failed.get(key) ?? 0) < TTL) throw new Error("holders: read failed lately, try later");
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("chain reads are paused");
  let p = box.inflight.get(key);
  if (!p) {
    const tp = tokenPools(key);
    const opts = { poolBlock: tp?.firstBlock ?? null, pools: tp?.pools ?? [], creator: tp?.launcher ?? null };
    // a busy token (stock tokens, popular memes) has more transfers than the node returns at once: the full read gave
    // up and the token showed an error for half an hour (3 Dec 2026). It is read again over the recent windows only,
    // marked incomplete, and remembered as busy so the next read starts there.
    p = slot(() =>
      asBackground(() =>
        readHolders(client, token, { ...opts, windows: BUSY.has(key) ? 6 : undefined }).catch((e: unknown) => {
          if (String(e).includes("base asset") || BUSY.has(key)) throw e;
          BUSY.add(key);
          return readHolders(client, token, { ...opts, windows: 4 });
        }),
      ),
    );
    p.catch(() => {
      failed.set(key, Date.now());
      if (failed.size > 500) failed.delete(failed.keys().next().value!);
    });
    box.inflight.set(key, p);
  }
  try {
    const body = await p;
    if (box.cache.size > 300) box.cache.delete(box.cache.keys().next().value!);
    const at = Date.now();
    box.cache.set(key, { at, body });
    toDisk(key, at, body);
    return body;
  } finally {
    box.inflight.delete(key);
  }
}

/** The part of a holders read the score uses; null when the read is missing or partial. */
export function holdersBrief(h: Awaited<ReturnType<typeof readHolders>> | null) {
  if (!h || !h.complete) return null;
  const people = h.top.filter((x) => !x.tags.includes("pool") && !x.tags.includes("burn") && !x.tags.includes("contract"));
  return { top10: h.summary.top10, insiders: h.summary.insiders, creator: h.summary.creator, holders: h.holders, largest: people[0]?.share ?? 0 };
}

/** A holders read already kept (no chain read), as the small summary lists show; null when none is fresh. */
export function peekHolders(token: string) {
  const hit = box.cache.get(token.toLowerCase());
  if (!hit || Date.now() - hit.at > 2 * TTL || !hit.body.complete) return null;
  const s = hit.body.summary;
  return { top10: s.top10, creator: s.creator, snipers: s.snipers, sniperCount: s.sniperCount, bundle: s.bundle, bundleCount: s.bundleCount, insiders: s.insiders, holders: hit.body.holders };
}
