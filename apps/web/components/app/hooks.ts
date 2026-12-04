/**
 * Names for Uniswap v4 hooks people meet on Robinhood Chain, read from the chain: the launchpad hook is the one every
 * pool it opens carries (CORBEL's pool among them, checked 2026-11-28). Any other hook is shown by its address. The quote
 * is simulated with the hook in place, so whatever a hook takes is already inside the amount shown.
 */
const KNOWN: Record<string, string> = {
  "0xe5e702641ea86f4ae6cc3cdaed2b886f976be044": "Pons launchpad",
};

export const hookName = (addr: string) => KNOWN[addr.toLowerCase()] ?? `hook ${addr.slice(0, 6)}…${addr.slice(-4)}`;
export const hookKnown = (addr: string) => !!KNOWN[addr.toLowerCase()];
