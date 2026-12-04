/**
 * Paper hands board (roadmap): every wallet report read on Robinhood Chain joins a public board of what its sales would
 * be worth at today's price. The same rule as the report's own Paper hands block: up to eight sold tokens, the largest
 * sales first, today's pool price times the base coin's dollar price. Worked out on the server from the report itself,
 * so a number on the board cannot be sent in from a browser. Facts, not advice.
 */
import { store } from "./store";
import { internalRequest } from "./guard";

type Row = { kind: string; token: string; symbol: string; amount: number; usd: number | null };
export type PaperScan = { wallet: string; missed: number; got: number; worth: number; tokens: number; top: string | null; at: number };

const db = () => store("paperhands", "CREATE TABLE IF NOT EXISTS scans (wallet TEXT PRIMARY KEY, missed REAL NOT NULL, got REAL NOT NULL, worth REAL NOT NULL, tokens INTEGER NOT NULL, top TEXT, at INTEGER NOT NULL);");
const team = () => new Set(`${process.env.TEAM_WALLETS ?? ""},${process.env.ADMIN_WALLETS ?? ""},${process.env.NO_POINTS_WALLETS ?? ""}`.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));

async function priceNow(token: string): Promise<number | null> {
  try {
    const m = await import("@/app/api/market/route");
    const r = await m.GET(internalRequest(`/api/market?token=${token}&w=4&auto=1`));
    if (!r.ok) return null;
    const j = (await r.json()) as { price?: number; base?: { usd?: number } };
    return j.price && j.base?.usd ? j.price * j.base.usd : null;
  } catch {
    return null;
  }
}

/** Scores one finished report and keeps the latest result per wallet. Wallets with no priced sale are left out. */
export async function scorePaperHands(wallet: string, rows: Row[]): Promise<void> {
  const w = wallet.toLowerCase();
  if (team().has(w)) return;
  const sold = new Map<string, { symbol: string; qty: number; got: number }>();
  for (const r of rows) {
    if (r.kind !== "sell" || r.usd === null) continue;
    const k = r.token.toLowerCase();
    const s = sold.get(k) ?? { symbol: r.symbol, qty: 0, got: 0 };
    s.qty += Math.abs(r.amount);
    s.got += r.usd;
    sold.set(k, s);
  }
  const list = [...sold.entries()].sort((a, b) => b[1].got - a[1].got).slice(0, 8);
  if (!list.length) return;
  let got = 0, worth = 0, n = 0, best: { symbol: string; missed: number } | null = null;
  for (const [k, s] of list) {
    const p = await priceNow(k);
    if (p === null) continue;
    const v = s.qty * p;
    got += s.got;
    worth += v;
    n++;
    if (!best || v - s.got > best.missed) best = { symbol: s.symbol, missed: v - s.got };
  }
  if (!n) return;
  db()?.prepare("INSERT INTO scans (wallet, missed, got, worth, tokens, top, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET missed = excluded.missed, got = excluded.got, worth = excluded.worth, tokens = excluded.tokens, top = excluded.top, at = excluded.at")
    .run(w, worth - got, got, worth, n, best?.symbol ?? null, Date.now());
}

/** The board: most left on the table first, then the count of wallets scanned. */
export function paperBoard(limit = 20): { rows: PaperScan[]; scanned: number } {
  const d = db();
  if (!d) return { rows: [], scanned: 0 };
  const rows = d.prepare("SELECT wallet, missed, got, worth, tokens, top, at FROM scans ORDER BY missed DESC LIMIT ?").all(limit) as PaperScan[];
  const scanned = (d.prepare("SELECT COUNT(*) AS n FROM scans").get() as { n: number }).n;
  return { rows: rows.filter((r) => !team().has(r.wallet)), scanned };
}
