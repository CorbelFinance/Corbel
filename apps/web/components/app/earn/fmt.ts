/** Number formats shared by the Earn panels. */
export const usd = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}K` : `${s}$${a.toFixed(a < 10 ? 2 : 0)}`;
};
export const pct = (v: number, d = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`;
export const rate = (v: number) => `${(v * 100).toFixed(v >= 1 ? 0 : 1)}%`;
/** One colour per pool for charts that put pools side by side; the rest in grey. */
export const POOL_COL = ["#f4c152", "#6fe7a8", "#9b86e4", "#6cc0d0", "#ff8fa3", "#c9d86b"];
export const REST_COL = "#3a3f47";

/** Ask the board to select a pool (from a chart or a card) and bring the planner into view. */
export function pickPool(pair: string) {
  window.dispatchEvent(new CustomEvent("earn:pick", { detail: pair }));
}
