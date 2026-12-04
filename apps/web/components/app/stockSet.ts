/**
 * The set of stock-token addresses, read once per page and shared: several panels on one page each need it for
 * their avatars, and separate reads ran into the request limit (3 Dec 2026). A failed read is retried on the next ask.
 */
let cached: { at: number; p: Promise<Set<string>> } | null = null;

export function stockSet(): Promise<Set<string>> {
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.p;
  const p = fetch("/api/stockmarket")
    .then((r) => {
      if (r.status !== 200) throw new Error(String(r.status));
      return r.json() as Promise<{ stocks?: { token: string }[] }>;
    })
    .then((j) => new Set((j.stocks ?? []).map((s) => s.token.toLowerCase())));
  cached = { at: Date.now(), p };
  p.catch(() => {
    if (cached?.p === p) cached = null;
  });
  return p;
}
