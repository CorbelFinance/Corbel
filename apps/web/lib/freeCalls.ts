/**
 * Free x402 calls won as a prize (paper league): a number of calls a wallet's Corbel keys make without paying, until a
 * date. A call takes from the grant that ends first. Calls through a key settle no payment on chain, so a free call
 * costs us only the read itself.
 */
import { store } from "./store";

const db = () => store("freecalls", "CREATE TABLE IF NOT EXISTS grants (wallet TEXT NOT NULL, ref TEXT NOT NULL, left INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (wallet, ref));");

/** Gives free calls once per ref. */
export function grantFreeCalls(wallet: string, calls: number, days: number, ref: string): boolean {
  const r = db()?.prepare("INSERT OR IGNORE INTO grants (wallet, ref, left, until) VALUES (?, ?, ?, ?)").run(wallet.toLowerCase(), ref, Math.max(0, Math.floor(calls)), Date.now() + days * 86_400_000);
  return !!r && Number(r.changes) > 0;
}

/** Free calls this wallet has left now. */
export function freeCallsLeft(wallet: string): number {
  return ((db()?.prepare("SELECT COALESCE(SUM(left), 0) AS n FROM grants WHERE wallet = ? AND until > ? AND left > 0").get(wallet.toLowerCase(), Date.now()) as { n: number } | undefined)?.n ?? 0);
}

/** Takes one free call if the wallet has one. True when the call is free. */
export function takeFreeCall(wallet: string): boolean {
  const d = db();
  if (!d) return false;
  const g = d.prepare("SELECT ref FROM grants WHERE wallet = ? AND until > ? AND left > 0 ORDER BY until ASC LIMIT 1").get(wallet.toLowerCase(), Date.now()) as { ref: string } | undefined;
  if (!g) return false;
  const r = d.prepare("UPDATE grants SET left = left - 1 WHERE wallet = ? AND ref = ? AND left > 0").run(wallet.toLowerCase(), g.ref);
  return Number(r.changes) > 0;
}
