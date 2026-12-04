/**
 * The app's map: tools grouped by what you want to do. A tool can have modes (sibling pages that answer the same
 * question in different ways); modes show as a switch in the tool's header, not as separate menu entries.
 */
export type Mode = { label: string; href: string };
export type Tool = {
  id: string;
  label: string;
  /** one sentence under the title: what it does */
  line: string;
  href: string;
  modes?: Mode[];
  /** money moves on this page: the full risk block stays under the tool */
  money?: boolean;
  /** the tool fills the screen: the header sits on one line */
  wide?: boolean;
  tag?: string;
  /** the frame of the tool: board (wide grid), terminal (edge to edge), report (centred column), ticket, ledger, studio, wallet */
  layout?: "board" | "terminal" | "report" | "ticket" | "ledger" | "studio" | "wallet";
};
export type Group = { id: string; label: string; tone?: string; tools: Tool[] };

export const GROUPS: Group[] = [
  {
    id: "home",
    label: "Home",
    tools: [
      { id: "overview", layout: "board", label: "Overview", line: "What happened on Robinhood Chain in the last hour.", href: "/app/overview" },
      { id: "desk", layout: "report", label: "Your desk", line: "Your tokens, checks, agents and paper trades in one place.", href: "/app/desk", tag: "soon" },
      { id: "portfolio", layout: "report", label: "Portfolio", line: "What a wallet holds, what it paid and what it is worth now.", href: "/app/portfolio" },
    ],
  },
  {
    id: "trade",
    label: "Trade",
    tools: [
      { id: "terminal", layout: "terminal", label: "Terminal", line: "Chart, trades, holders and a ticket that simulates first.", href: "/app/trade/terminal", wide: true },
      { id: "swap", layout: "ticket", label: "Swap", line: "Every route quoted and simulated at the latest block.", href: "/app/trade/quote", money: true },
      {
        id: "orders", layout: "ticket",
        label: "Orders",
        line: "Limit, stop and TWAP, or a big sell cut into parts.",
        href: "/app/trade/orders",
        money: true,
        modes: [
          { label: "Orders", href: "/app/trade/orders" },
          { label: "Sell in parts", href: "/app/trade/split" },
          { label: "Sell many", href: "/app/trade/many" },
          { label: "Filler desk", href: "/app/trade/filler" },
        ],
      },
      { id: "whales", layout: "ledger", label: "Big swaps", line: "The largest swaps of the day and the wallets behind them.", href: "/app/trade/whales" },
    ],
  },
  {
    id: "check",
    label: "Check",
    tools: [
      { id: "check", layout: "report", label: "Token check", line: "Seven reads of the live chain before you buy: can you sell, at what cost, and who can change it. No sign-in.", href: "/app/trust/check" },
      {
        id: "radar", layout: "board",
        label: "Radar",
        line: "Every new pool as it opens, and what the launch agent flags.",
        href: "/app/trust/radar",
        modes: [
          { label: "New pools", href: "/app/trust/radar" },
          { label: "Launchpads", href: "/app/trust/launches" },
        ],
      },
      {
        id: "address", layout: "report",
        label: "Address",
        line: "Who an address is, what it launched and what it moved.",
        href: "/app/trust/address",
        modes: [
          { label: "Any address", href: "/app/trust/address" },
          { label: "Creator", href: "/app/trust/creator" },
          { label: "Fair launch", href: "/app/trust/fair" },
        ],
      },
      { id: "replay", layout: "report", label: "Failed sell", line: "Paste a transaction that failed and see every call down to the one that refused.", href: "/app/trust/replay" },
    ],
  },
  {
    id: "stocks",
    label: "Stocks",
    tools: [
      { id: "market", layout: "board", label: "Stock market", line: "Stock tokens by volume, breadth, venues and pools.", href: "/app/stocks/market" },
      { id: "loan", layout: "ticket", label: "Loan calculator", line: "What a loan against a stock token can take, and where it breaks.", href: "/app/stocks/loan", money: true },
      { id: "stockdesk", layout: "report", label: "Stock tokens", line: "Is it the issuer's code or a lookalike.", href: "/app/stocks/desk" },
    ],
  },
  {
    id: "predict",
    label: "Predict",
    tools: [
      { id: "predict", layout: "board", label: "Markets", line: "Will a pool keep its liquidity? Stake YES or NO; the chain settles it.", href: "/app/predict", money: true },
    ],
  },
  {
    id: "earn",
    label: "Earn",
    tools: [
      {
        id: "pools", layout: "board",
        label: "Pool fees",
        line: "What liquidity providers kept after price moves, pool by pool.",
        href: "/app/account/pools",
        modes: [
          { label: "Pools", href: "/app/account/pools" },
          { label: "Your account", href: "/app/account/dashboard" },
        ],
      },
    ],
  },
  {
    id: "agents",
    label: "Agents",
    tools: [
      {
        id: "mandate", layout: "studio",
        label: "Mandate",
        line: "Rules a contract enforces on an agent, and the bond it loses for breaking one.",
        href: "/app/agents/strategies",
        money: true,
        modes: [
          { label: "Builder", href: "/app/agents/strategies" },
          { label: "Limits", href: "/app/agents/limits" },
        ],
      },
      { id: "guard", layout: "studio", label: "Guard", line: "The gates every agent trade passes before it is signed.", href: "/app/agents/guard" },
      {
        id: "arena", layout: "studio",
        label: "Arena",
        line: "Attack a live mandate, or put two agents on one market.",
        href: "/app/agents/break",
        modes: [
          { label: "Break it", href: "/app/agents/break" },
          { label: "Versus", href: "/app/agents/versus" },
        ],
      },
      { id: "x402", layout: "report", label: "x402", line: "Any AI agent pays for a tool call in USDG: no account, no key.", href: "/app/agents/x402" },
      { id: "log", layout: "ledger", label: "Decision log", line: "What the contract allowed and refused, block by block.", href: "/app/agents/log" },
    ],
  },
  {
    id: "compute",
    label: "AI & GPUs",
    tools: [
      { id: "chat", layout: "terminal", label: "Chat", line: "Talk to any model we run. Nothing you write is kept.", href: "/app/ai/chat", wide: true },
      {
        id: "models", layout: "board",
        label: "Models",
        line: "Every model and its price across providers.",
        href: "/app/ai/models",
        modes: [
          { label: "Compare", href: "/app/ai/models" },
          { label: "By task", href: "/app/ai/studio" },
        ],
      },
      { id: "gpus", layout: "board", label: "GPUs", line: "Rent a GPU by the hour, or free holder time.", href: "/app/ai/gpus" },
      { id: "credits", layout: "wallet", label: "Credits", line: "One balance for models and GPUs.", href: "/app/ai/credits", tag: "soon" },
    ],
  },
  {
    id: "launch",
    label: "Launch",
    tools: [
      { id: "launch", layout: "report", label: "Fair launch", line: "Window, fee split and refunds for a launch on Corbel.", href: "/app/launch/overview", tag: "soon" },
    ],
  },
  {
    id: "wallet",
    label: "Wallet",
    tools: [
      {
        id: "wallet", layout: "wallet",
        label: "Wallet",
        line: "Read any address the way others read it.",
        href: "/app/wallet/approvals",
        modes: [
          { label: "Approvals", href: "/app/wallet/approvals" },
          { label: "Before you sign", href: "/app/wallet/preview" },
          { label: "X-ray", href: "/app/wallet/xray" },
          { label: "Report", href: "/app/wallet/report" },
          { label: "Exposure", href: "/app/wallet/exposure" },
          { label: "Stress", href: "/app/wallet/stress" },
          { label: "Share", href: "/app/wallet/share" },
        ],
      },
      { id: "paper", layout: "board", label: "Paper account", line: "Trade pretend USDG at real fills.", href: "/app/wallet/paper" },
    ],
  },
];

/** Under the menu, smaller: the rest of the product. */
export const MORE: Tool[] = [
  { id: "tools", layout: "board", label: "Every tool", line: "The whole app on one screen.", href: "/app/tools" },
  { id: "api", layout: "report", label: "API and MCP", line: "The same reads as plain GET requests.", href: "/app/trust/api" },
  { id: "transparency", layout: "report", label: "Transparency", line: "Contracts, roles and where funds sit.", href: "/app/account/transparency" },
  { id: "mcp", layout: "report", label: "Agent tools (MCP)", line: "Checks, quotes and the radar for any agent.", href: "/docs/mcp" },
  { id: "doc-predict", layout: "report", label: "How settlement works", line: "Stakes, timing weight, the chain as the judge.", href: "/docs/predict" },
  { id: "doc-earn", layout: "report", label: "How fees are counted", line: "Fee yield, impermanent loss, net.", href: "/docs/earn" },
];

const ALL = [...GROUPS.flatMap((g) => g.tools.map((t) => ({ t, g }))), ...MORE.map((t) => ({ t, g: { id: "more", label: "More", tools: [] } as Group }))];

/** The tool a path belongs to: its own page or one of its modes. */
export function toolOf(path: string): { tool: Tool; group: Group } | null {
  const p = path.replace(/\/$/, "");
  for (const { t, g } of ALL) {
    if (t.href === p || t.modes?.some((m) => m.href === p)) return { tool: t, group: g };
  }
  return null;
}

/** Everything the command menu can open. */
export function searchable() {
  const out: { label: string; hint: string; href: string; group: string }[] = [];
  for (const { t, g } of ALL) {
    out.push({ label: t.label, hint: t.line, href: t.href, group: g.label });
    for (const m of t.modes ?? []) if (m.href !== t.href) out.push({ label: `${t.label}: ${m.label}`, hint: t.line, href: m.href, group: g.label });
  }
  return out;
}
