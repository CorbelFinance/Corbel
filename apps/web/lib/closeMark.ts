import { marketState } from "@/lib/marketHours";
import { keepSnap, loadSnap } from "@/lib/snapshot";

/**
 * Weekend summary (roadmap): what stock tokens did while the real market was closed. While New York's regular session
 * is open, every stock-market refresh records each token's dollar price as the close; once the session ends the same
 * refreshes track the last price and the high and low reached since. Facts only, from our own five-minute reads: a move
 * between two reads is not seen. Nothing is shown until a close has actually been recorded.
 */
type Row = { symbol: string; close: number; last: number; hi: number; lo: number };
export type CloseMark = { at: number; closeAt: number; open: boolean; rows: Record<string, Row> };

const G = globalThis as unknown as { __corbelClose?: { m: CloseMark | null } };
const box = (G.__corbelClose ??= { m: loadSnap<CloseMark>("stockclose") });

export function markClose(stocks: { token: string; symbol: string; price: number | null }[]) {
  const now = Date.now();
  const open = marketState(new Date(now)).id === "open";
  const priced = stocks.filter((s) => s.price !== null && s.price > 0);
  if (open) {
    const rows: Record<string, Row> = {};
    for (const s of priced) rows[s.token.toLowerCase()] = { symbol: s.symbol, close: s.price!, last: s.price!, hi: s.price!, lo: s.price! };
    box.m = { at: now, closeAt: now, open: true, rows };
  } else if (box.m) {
    const m = box.m;
    for (const s of priced) {
      const r = m.rows[s.token.toLowerCase()];
      if (!r) continue;
      // the first read after the bell starts the closed window from the recorded close
      if (m.open) Object.assign(r, { hi: r.close, lo: r.close });
      r.last = s.price!;
      r.hi = Math.max(r.hi, r.last);
      r.lo = Math.min(r.lo, r.last);
    }
    m.open = false;
    m.at = now;
  }
  keepSnap("stockclose", box.m);
}

/** The closed-window summary, or null while the session is open or before any close was recorded. */
export function sinceClose() {
  const m = box.m;
  if (!m || m.open) return null;
  const rows = Object.entries(m.rows)
    .map(([token, r]) => ({ token, ...r, change: r.last / r.close - 1 }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  return { closeAt: m.closeAt, at: m.at, rows: rows.slice(0, 40), up: rows.filter((r) => r.change > 0.005).length, down: rows.filter((r) => r.change < -0.005).length, all: rows.length };
}
