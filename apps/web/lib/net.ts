/**
 * The network a visitor works on. One switch in the header sets it for the whole app: every tool keeps its page and
 * asks the same API, and the API answers from that network. Kept in a cookie so server reads see it too; `?net=`
 * on an API call overrides it (links, agents).
 */
export type Net = "robinhood" | "elysium";
export const NET_COOKIE = "corbel_net";
export const NETS: Net[] = ["robinhood", "elysium"];

const parse = (v: string | null | undefined): Net | null => (v === "elysium" || v === "robinhood" ? v : null);

/**
 * Elysium while it is closed to the public (ELY_HIDDEN=1): only the addresses in ELY_ALLOW_IPS (the visitor's address
 * from CLIENT_IP_HEADER, set by the front server) and the server's own in-process calls get it; everyone else reads
 * Robinhood Chain. Server side only; the list lives in the server's environment, never in the code.
 */
export function elyAllowed(h: Headers): boolean {
  if (process.env.ELY_HIDDEN !== "1") return true;
  const own = (globalThis as unknown as { __corbelInternal?: string }).__corbelInternal;
  if (own && h.get("x-corbel-internal") === own) return true;
  const name = process.env.CLIENT_IP_HEADER;
  const ip = name ? h.get(name)?.split(",")[0]?.trim() : null;
  if (!ip) return process.env.ELY_ALLOW_LOCAL === "1";
  return (process.env.ELY_ALLOW_IPS ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(ip);
}

/** The network of an API request: ?net= first, then the cookie, Robinhood Chain when neither says (or when Elysium is closed to this visitor). */
export function netOf(req: Request): Net {
  const q = parse(new URL(req.url).searchParams.get("net"));
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${NET_COOKIE}=([a-z]+)`));
  const n = q ?? parse(m?.[1]) ?? "robinhood";
  return n === "elysium" && !elyAllowed(req.headers) ? "robinhood" : n;
}

/** Tools that read Elysium when it is chosen. Every other tool says it runs on Robinhood Chain only. */
export const ELY_TOOLS = new Set<string>([
  "/app/elysium",
  "/app/trade/terminal",
  "/app/trade/quote",
  "/app/trade/split",
  "/app/trade/many",
  "/app/trade/whales",
  "/app/trust/check",
  "/app/trust/radar",
  "/app/trust/address",
  "/app/trust/replay",
  "/app/portfolio",
  "/app/trust/launches",
  "/app/trust/creator",
  "/app/wallet/approvals",
  "/app/wallet/xray",
  "/app/wallet/paper",
  "/app/wallet/exposure",
  "/app/wallet/stress",
  "/app/wallet/report",
  "/app/trade/orders",
  "/app/trade/noeth",
  "/app/agents/guard",
  "/app/agents/console",
  "/app/agents/limits",
  "/app/agents/strategies",
  "/app/agents/overview",
  "/app/account/pools",
  "/app/pool",
  // AI and GPUs read no chain: they work the same on either network
  "/app/ai/chat",
  "/app/ai/studio",
  "/app/ai/models",
  "/app/ai/gpus",
  "/app/ai/credits",
]);
// pages end in a slash (trailingSlash), links may not: both forms match
export const onElysium = (href: string) => {
  const h = href.replace(/\/(?=$|[?#])/, "");
  return [...ELY_TOOLS].some((p) => h === p || h.startsWith(`${p}?`) || h.startsWith(`${p}#`));
};
