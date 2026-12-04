/**
 * Stale-while-revalidate for slow reads: a visitor never waits on the chain for an answer the server already has.
 *  - fresh (younger than freshMs): returned as is;
 *  - stale (younger than maxMs): returned at once, and one rebuild starts in the background;
 *  - missing or too old: built now (one build per key at a time; everyone asking joins it).
 * Answers that failed are not kept. The store lives on globalThis so every route bundle shares it.
 */
type Entry<T> = { at: number; body: T };
const G = globalThis as unknown as { __corbelSwr?: Map<string, Map<string, Entry<unknown>>>; __corbelSwrRun?: Map<string, Promise<unknown>> };
const stores = (G.__corbelSwr ??= new Map());
const runs = (G.__corbelSwrRun ??= new Map());

export function swrStore<T>(name: string): Map<string, Entry<T>> {
  let s = stores.get(name);
  if (!s) stores.set(name, (s = new Map()));
  return s as Map<string, Entry<T>>;
}

/** build returns null when there is nothing worth keeping (an error); the caller then answers that error itself. */
export async function swr<T>(name: string, key: string, freshMs: number, maxMs: number, build: () => Promise<T | null>, opts?: { max?: number; waitMs?: number }): Promise<{ body: T | null; age: number; stale: boolean; pending?: boolean }> {
  const store = swrStore<T>(name);
  const hit = store.get(key);
  const now = Date.now();
  const run = () => {
    const id = `${name}\u0000${key}`;
    let p = runs.get(id) as Promise<T | null> | undefined;
    if (!p) {
      p = build()
        .then((body) => {
          if (body !== null) {
            store.delete(key);
            store.set(key, { at: Date.now(), body });
            const max = opts?.max ?? 300;
            while (store.size > max) store.delete(store.keys().next().value!);
          }
          return body;
        })
        .catch(() => null)
        .finally(() => runs.delete(id));
      runs.set(id, p);
    }
    return p;
  };
  if (hit && now - hit.at < freshMs) return { body: hit.body, age: now - hit.at, stale: false };
  if (hit && now - hit.at < maxMs) {
    void run();
    return { body: hit.body, age: now - hit.at, stale: true };
  }
  // nothing to show yet: wait at most waitMs, then say it is being read (the page asks again) instead of hanging
  const p = run();
  const body = opts?.waitMs ? await Promise.race([p, new Promise<"wait">((ok) => setTimeout(() => ok("wait"), opts.waitMs))]) : await p;
  if (body === "wait") return { body: hit?.body ?? null, age: hit ? now - hit.at : 0, stale: !!hit, pending: !hit };
  return { body: body ?? hit?.body ?? null, age: body ? 0 : hit ? now - hit.at : 0, stale: !body && !!hit };
}
