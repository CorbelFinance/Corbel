/**
 * Snapshots of the slow, shared reads (trending, stock market, pool fees) kept on disk next to the database,
 * so a restart serves the last good answer at once and refreshes it in the background instead of making the
 * first visitors wait for a full chain scan.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const DIR = process.env.CORBEL_DB ? join(dirname(resolve(/*turbopackIgnore: true*/ process.env.CORBEL_DB)), "snapshots") : resolve(/*turbopackIgnore: true*/ process.cwd(), "..", "..", "data", "snapshots");
const saved = new Map<string, number>();

export function loadSnap<T extends { at: number }>(name: string): T | null {
  try {
    const f = join(DIR, `${name}.json`);
    if (!existsSync(f)) return null;
    const v = JSON.parse(readFileSync(f, "utf8")) as T;
    saved.set(name, v.at);
    return v;
  } catch {
    return null;
  }
}

/** Writes the snapshot when it changed since the last write. Cheap to call on every request. */
export function keepSnap<T extends { at: number }>(name: string, snap: T | null) {
  if (!snap || saved.get(name) === snap.at) return;
  saved.set(name, snap.at);
  try {
    if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
    const f = join(DIR, `${name}.json`);
    writeFileSync(`${f}.tmp`, JSON.stringify(snap));
    renameSync(`${f}.tmp`, f);
  } catch {
    // a lost snapshot only costs one slow first read
  }
}

const seenM = new Map<string, number>();
/**
 * For a web process (lib/role): the snapshot the worker last wrote, or null when the file did not change since the
 * last call (one stat per call, the file is read only when it changed). The caller keeps what it already holds.
 */
export function followSnap<T extends { at: number }>(name: string): T | null {
  try {
    const m = statSync(join(DIR, `${name}.json`)).mtimeMs;
    if (seenM.get(name) === m) return null;
    const v = loadSnap<T>(name);
    if (v) seenM.set(name, m);
    return v;
  } catch {
    return null;
  }
}
