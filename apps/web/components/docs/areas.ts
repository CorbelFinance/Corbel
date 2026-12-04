/**
 * The docs split by area: a tab per area over every docs page, a sidebar that lists only the
 * current area, and the docs home as one card per area. Overview holds the pages that are about Corbel as a whole.
 */
import { blockTone } from "@corbel/config";
import { TOOL_PARTS } from "./toolGuide";

/** One line per area for the docs home cards: what the reader finds in it. */
const DESC: Record<string, string> = {
  check: "Can you sell it again? Token checks, new launches, failed sells and the API behind them.",
  trade: "The terminal, swap quotes, selling in parts, big swaps, orders and the everyday calculators.",
  stocks: "Stock tokens: the market, the real issuer tokens, reserves, loans and baskets.",
  earn: "What pools really paid their providers, and everything one address holds.",
  agents: "Rules an AI agent cannot break, tested live, and agents that pay per call.",
  ai: "AI models and GPU time, priced live and paid from one credit balance.",
  wallet: "Who can move your tokens, what a wallet is really worth, and safe ways to share it.",
};

export type Area = { id: string; name: string; icon: string; desc: string; groups: readonly string[]; first: string };

export const AREAS: Area[] = [
  {
    id: "overview",
    name: "Overview",
    icon: "overview",
    desc: "What Corbel is, the screen, every layer, the API and what can go wrong.",
    groups: ["Start", "Layers", "Reference", "Safety"],
    first: "/docs/overview",
  },
  ...TOOL_PARTS.map((p) => ({
    id: p.id,
    name: p.name,
    icon: p.id === "ai" ? "compute" : p.id,
    desc: DESC[p.id] ?? p.intro,
    groups: [`${p.name} tools`],
    first: `/docs/${p.tools[0]!.slug}`,
  })),
];

/** The layer colour of an area, as in the app menu; Overview stays white. */
export const toneOf = (icon: string) => blockTone(icon) ?? "#f2f4f3";
/** Use case categories mapped to their layer colour. */
export const CAT_TONE: Record<string, string> = { Check: toneOf("check"), Trade: toneOf("trade"), Stocks: toneOf("stocks"), Earn: toneOf("earn"), Wallet: toneOf("wallet"), Agents: toneOf("agents"), AI: toneOf("compute") };

export const areaOfGroup = (g: string) => AREAS.find((a) => a.groups.includes(g)) ?? AREAS[0]!;
