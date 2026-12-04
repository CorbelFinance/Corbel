/**
 * The paper account shared by the Paper account page and the terminal's Paper mode: 10,000 pretend USDG in this
 * browser, real fills (each order is a quote simulated at the latest block, so pool fees and price impact are real).
 * Same storage key as PaperBook.tsx, so a trade made in the terminal shows in the paper book and the other way round.
 */
type Pos = { token: string; symbol: string; qty: number; cost: number; last: number };
type Fill = { at: number; token: string; symbol: string; side: "buy" | "sell"; qty: number; usdg: number; impact: number | null };
export type PaperBookData = { cash: number; start: number; pos: Record<string, Pos>; fills: Fill[]; curve: { at: number; eq: number }[] };

export const PAPER_KEY = "corbel.paper";
export const PAPER_START = 10_000;
const fresh = (): PaperBookData => ({ cash: PAPER_START, start: PAPER_START, pos: {}, fills: [], curve: [] });

export function loadPaper(): PaperBookData {
  try {
    const b = JSON.parse(localStorage.getItem(PAPER_KEY) ?? "null") as PaperBookData | null;
    return b && typeof b.cash === "number" ? b : fresh();
  } catch {
    return fresh();
  }
}

function savePaper(b: PaperBookData) {
  try {
    localStorage.setItem(PAPER_KEY, JSON.stringify(b));
    window.dispatchEvent(new Event("corbel-paper"));
  } catch {
    // storage off: the book lives for this visit only
  }
}

/** buy: amount in USDG; sell: amount in the token. Returns what happened, in words, or why not. */
export async function paperTrade(token: string, symbol: string, side: "buy" | "sell", amount: number): Promise<{ ok: boolean; text: string }> {
  const b = loadPaper();
  const k = token.toLowerCase();
  if (!(amount > 0)) return { ok: false, text: "Type an amount above zero." };
  if (side === "buy" && amount > b.cash) return { ok: false, text: `Only ${b.cash.toLocaleString("en-US", { maximumFractionDigits: 2 })} paper USDG left.` };
  const pos = b.pos[k];
  if (side === "sell" && !(pos && pos.qty >= amount * 0.999999)) return { ok: false, text: `The paper account holds ${(pos?.qty ?? 0).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${symbol}.` };
  const qty = side === "sell" ? Math.min(amount, pos!.qty) : 0;
  const url = side === "buy" ? `/api/quote?from=USDG&to=${token}&amount=${Number(amount.toPrecision(10))}` : `/api/quote?from=${token}&to=USDG&amount=${Number(qty.toPrecision(10))}`;
  const res = await fetch(url).catch(() => null);
  if (!res) return { ok: false, text: "The quote did not answer. Try again." };
  const q = (await res.json().catch(() => ({}))) as { routes?: { amountOut: string | null }[]; best?: number | null; impact?: number | null; to?: { decimals: number }; error?: string };
  const best = q.best != null && q.routes ? q.routes[q.best] : null;
  if (!best?.amountOut || !q.to) return { ok: false, text: q.error ?? "No route fills this order at the latest block." };
  const out = Number(best.amountOut) / 10 ** q.to.decimals;
  const next = loadPaper();
  const p = next.pos[k] ?? { token, symbol, qty: 0, cost: 0, last: 0 };
  if (side === "buy") {
    next.cash -= amount;
    p.qty += out;
    p.cost += amount;
    p.last = amount / out;
    next.fills.unshift({ at: Date.now(), token, symbol, side, qty: out, usdg: amount, impact: q.impact ?? null });
  } else {
    const frac = qty / p.qty;
    next.cash += out;
    p.cost -= p.cost * frac;
    p.qty -= qty;
    p.last = out / qty;
    next.fills.unshift({ at: Date.now(), token, symbol, side, qty, usdg: out, impact: q.impact ?? null });
  }
  next.pos[k] = p;
  next.fills = next.fills.slice(0, 200);
  savePaper(next);
  const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return { ok: true, text: `Paper ${side === "buy" ? "bought" : "sold"} ${n(side === "buy" ? out : qty)} ${symbol} for ${n(side === "buy" ? amount : out)} USDG${q.impact != null ? `, impact ${(q.impact * 100).toFixed(2)}%` : ""}.` };
}
