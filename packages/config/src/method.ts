/**
 * How public figures are counted. When a rule changes, its version and date change here, the pages that show the
 * figure say so, and the changelog gets an entry the same day. A figure published under an older rule is never
 * silently replaced.
 */
/** How a wallet's tokens are valued at spot (Account, X-ray and the wallet pages that read /api/portfolio). */
export const WALLET_PRICE_RULE = {
  version: 2,
  since: "3 Dec 2026",
  text: "Each token is valued at the spot price of its deepest pool against ETH, WETH or USDG, now including v3 pools as well as V2 and v4.",
  before: "Until 3 Dec 2026 v3 pools were not read: a token that trades only in v3 showed no price, and a token whose deepest pool is v3 was valued on a shallower one.",
} as const;

export const DRAIN_RULE = {
  version: 2,
  since: "22 Nov 2026",
  text: "A pool counts as drained only if it once had liquidity and lost it. A pair that never got liquidity is empty, not drained.",
  before: "Until 22 Nov 2026 pairs that never got liquidity were counted as drained too, so earlier figures were much higher.",
} as const;
