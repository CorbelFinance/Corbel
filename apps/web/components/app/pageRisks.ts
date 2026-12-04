/**
 * What can go wrong on each page of the app, for the status bar at the bottom. Layer pages take their layer's list from @corbel/config.
 */
import { layerById } from "@corbel/config";

export const AI_RISKS = [
  "Prices are list prices from public catalogues and change without notice.",
  "A model can be slow, down or wrong. Check what it tells you before you act on it.",
  "Credits are spent only: what you top up or burn for them never comes back. Burned $CORBEL is gone for good.",
];
export const WALLET_RISKS = [
  "Anything on chain is public for good. These tools show it, they cannot hide it.",
  "Spot values come from pools and can be far from what a sale pays.",
  "A paper result says nothing about a real one: real trades move first.",
];
export const OVERVIEW_RISKS = [
  "A clean check is not a guarantee. It reads the chain; it can't read intent.",
  "Figures come from Corbel's own index and can lag the chain by a few blocks.",
  "Volume made of a few swaps is not a market: rows marked few swaps are mostly one or two wallets.",
];
const PREDICT_RISKS = [
  "Nothing here takes a stake yet: what you see is a preview with the live price.",
  "A market settles from the chain's own data; a pool can change before it settles.",
  "Short rounds move fast: a price can cross the line in the last block.",
];
const PORTFOLIO_RISKS = [
  "Values are spot prices from pools and can be far from what a sale pays.",
  "A token Corbel cannot price is shown without a value, not as zero.",
  "Watching an address only reads it: Corbel never asks to sign.",
];

export function risksFor(path: string): string[] {
  if (path.startsWith("/app/ai")) return AI_RISKS;
  if (path.startsWith("/app/wallet")) return WALLET_RISKS;
  if (path.startsWith("/app/overview")) return OVERVIEW_RISKS;
  if (path.startsWith("/app/predict")) return PREDICT_RISKS;
  if (path.startsWith("/app/portfolio")) return PORTFOLIO_RISKS;
  const m = path.match(/^\/app\/([a-z-]+)\//);
  return (m && layerById(m[1]!)?.risks) || [];
}
