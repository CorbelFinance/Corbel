/**
 * The Earn list (/api/earn), read once per page and shared by every panel that shows it. Separate reads from three
 * panels ran into the request limit, and a refused read made the pool map say no pool had paid fees (3 Dec 2026).
 * A refused or failed read is tried again a few times with a pause; the answer is kept 30 s.
 */
type Body = { rows?: unknown[]; at?: number; hidden?: number } & Record<string, unknown>;
let cached: { at: number; p: Promise<Body> } | null = null;

async function read(): Promise<Body> {
  for (let i = 0; ; i++) {
    const r = await fetch("/api/earn").catch(() => null);
    if (r && r.status === 200) {
      const j = (await r.json()) as Body;
      if (j.rows) return j;
    }
    if (i >= 4) throw new Error(r ? String(r.status) : "network");
    await new Promise((ok) => setTimeout(ok, [1500, 3000, 5000, 8000][i]));
  }
}

export function earnData<T = Body>(): Promise<T> {
  if (cached && Date.now() - cached.at < 30_000) return cached.p as Promise<T>;
  const p = read();
  cached = { at: Date.now(), p };
  p.catch(() => {
    if (cached?.p === p) cached = null;
  });
  return p as Promise<T>;
}
