/**
 * Pay per call (x402, "exact" scheme in USDG). An agent with no account and no key calls /api/x402/<tool>; without a
 * payment it gets 402 and what to sign; it signs USDG's ReceiveWithAuthorization (EIP-3009) for the price and sends it
 * base64 in X-PAYMENT. We check the signature and terms here, settle it on chain from our own facilitator wallet (the
 * payee, so nobody can front-run the signature), then answer. No middleman, no fee on top.
 *
 * Off until X402_KEY (the facilitator wallet that receives the payments and pays the gas) is set on the server. The
 * USDG domain below was checked on chain: its DOMAIN_SEPARATOR matches name "Global Dollar", version "1", chain 4663.
 */
import { BRAND, X402_HOLDER } from "@corbel/config";
import { createPublicClient, createWalletClient, http, recoverTypedDataAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhood } from "@corbel/data/chain";
import { store } from "./store";
import { tierOf } from "./tiers";

export const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as const;
export const NETWORK = "eip155:4663";
/** Price per call in USDG (6 decimals). A proposal until the owner sets prices. */
export const PRICES: Record<string, number> = { token: 0.01, preview: 0.01, replay: 0.01, ledger: 0.005, whales: 0.005, radar: 0.005, swap: 0.01 };
/**
 * The price of one call for this payer: the list price, less the holder share for the wallet's tier (X402_HOLDER), never
 * under the floor that covers the gas of settling it. Without a payer, or for a wallet with no tier, the list price.
 */
export function priceFor(tool: string, payer?: string | null): { usdg: number; list: number; off: number; tier: string | null } {
  const list = PRICES[tool] ?? 0;
  const t = payer && /^0x[0-9a-fA-F]{40}$/.test(payer) ? tierOf(payer) : null;
  const off = t ? (X402_HOLDER.off[t.id] ?? 0) : 0;
  const usdg = Math.round(Math.max(list * (1 - off), Math.min(list, X402_HOLDER.floor)) * 1e6) / 1e6;
  return { usdg, list, off: list > 0 ? Math.round((1 - usdg / list) * 1000) / 1000 : 0, tier: t?.id ?? null };
}
/** Every tier's price for every tool, for the list at /api/x402 and the page. */
export const holderPrices = () =>
  Object.fromEntries(Object.keys(PRICES).map((tool) => [tool, Object.fromEntries(Object.entries(X402_HOLDER.off).map(([tier, off]) => {
    const list = PRICES[tool]!;
    return [tier, Math.round(Math.max(list * (1 - off), Math.min(list, X402_HOLDER.floor)) * 1e6) / 1e6];
  }))])) as Record<string, Record<string, number>>;

/** What each paid tool answers, for the list at /api/x402. */
export const TOOLS: Record<string, { method: "GET" | "POST"; ask: string; what: string }> = {
  token: { method: "GET", ask: "/api/x402/token?q=<token address>", what: "The seven token checks, with where and when each was read." },
  preview: { method: "POST", ask: "/api/x402/preview  {from, to, value?, data?}", what: "Every balance a transaction would move, before it is signed." },
  replay: { method: "GET", ask: "/api/x402/replay?tx=<hash>", what: "A failed transaction read back call by call: what refused, where and why." },
  ledger: { method: "GET", ask: "/api/x402/ledger?token=<address>", what: "A token's sealed verdicts with their proofs." },
  // roadmap "Feeds for bots": the big-swaps tape and the new-pool radar as paid reads for bots and agents
  whales: { method: "GET", ask: "/api/x402/whales", what: "Big swaps on Robinhood Chain in the last 24 hours: token, side, dollars, the wallet, the price after." },
  radar: { method: "GET", ask: "/api/x402/radar?limit=<1-50>", what: "The newest pools on Robinhood Chain, with the launcher's pool count and whether the pool was drained." },
  // roadmap "Best route as a call" (2026-12-02): the swap plan, already run as if signed, for an agent's own wallet
  swap: { method: "GET", ask: "/api/x402/swap?from=<token>&to=<token>&amount=<units>&wallet=<0x>&slippage=<0.01>", what: "The best signable route at the latest block: the approvals still needed and the swap, run as if signed, returned unsigned." },
};
const MAX_WINDOW_S = 120;

export const DOMAIN = { name: "Global Dollar", version: "1", chainId: 4663, verifyingContract: USDG } as const;
const AUTH_FIELDS = [
  { name: "from", type: "address" },
  { name: "to", type: "address" },
  { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" },
  { name: "validBefore", type: "uint256" },
  { name: "nonce", type: "bytes32" },
] as const;
export const TYPES = { ReceiveWithAuthorization: AUTH_FIELDS } as const;
/**
 * Standard x402 clients sign TransferWithAuthorization (2026-12-02: outside agents would fail on Receive only). Both are
 * accepted; USDG takes both (checked on chain). With Transfer anyone may submit the signature, but the payee is in the
 * signed message, so it can only ever pay us.
 */
export const TYPES_TRANSFER = { TransferWithAuthorization: AUTH_FIELDS } as const;

export type Authorization = { from: Hex; to: Hex; value: string; validAfter: string; validBefore: string; nonce: Hex };
export type PaymentHeader = { x402Version: number; scheme: string; network: string; payload: { signature: Hex; authorization: Authorization }; kind?: "receive" | "transfer"; accepted?: { scheme?: string; network?: string } };

const key = () => (/^0x[0-9a-fA-F]{64}$/.test(process.env.X402_KEY ?? "") ? (process.env.X402_KEY as Hex) : null);
export const payTo = () => (key() ? privateKeyToAccount(key()!).address.toLowerCase() : null);
export const paymentsOpen = () => !!key();
const raw = (usdg: number) => BigInt(Math.round(usdg * 1e6));

// gas: wei our wallet spent settling the payment (gasUsed x effective price), so the burn counts net revenue
const db = () =>
  store("x402", "CREATE TABLE IF NOT EXISTS paid (nonce TEXT PRIMARY KEY, payer TEXT NOT NULL, tool TEXT NOT NULL, value TEXT NOT NULL, tx TEXT, at INTEGER NOT NULL);", (d) => {
    try {
      d.exec("ALTER TABLE paid ADD COLUMN gas TEXT");
    } catch {
      /* already there */
    }
  });
export const x402Db = db;

/** The 402 body: what to sign for this call. */
/** The public address of a paid call: agents compare it with what they asked, so never the server's own localhost. */
function publicResource(resource: string) {
  try {
    const u = new URL(resource);
    return `https://${BRAND.domains.site}${u.pathname}${u.search}`;
  } catch {
    return resource;
  }
}

/** The 402 body. With the payer's wallet (?payer= or X-PAYER) the amount is that wallet's holder price. */
export function requirements(tool: string, resourceIn: string, payer?: string | null) {
  const resource = publicResource(resourceIn);
  const p = priceFor(tool, payer);
  return {
    x402Version: 1,
    error: "Payment required",
    accepts: [{ scheme: "exact", network: NETWORK, maxAmountRequired: raw(p.usdg).toString(), resource, description: p.tier ? `Corbel ${tool}, holder price (${p.tier}, ${Math.round(p.off * 100)}% off $${p.list})` : `Corbel ${tool}. Holders pay less: send ?payer=<your wallet> to see your price.`, mimeType: "application/json", payTo: payTo(), maxTimeoutSeconds: MAX_WINDOW_S, asset: USDG, extra: { name: DOMAIN.name, version: DOMAIN.version, primaryType: "ReceiveWithAuthorization", listPrice: p.list, holderTier: p.tier } }],
  };
}

/** Checks a payment header against the price and the payee, without touching the chain. Returns the reason it fails, or null. */
export async function verify(h: PaymentHeader, tool: string, to: string, now = Math.floor(Date.now() / 1000)): Promise<string | null> {
  if (h?.scheme !== "exact" || h.network !== NETWORK) return "Wrong scheme or network.";
  const a = h.payload?.authorization;
  if (!a || !h.payload.signature) return "No authorization.";
  if (a.to.toLowerCase() !== to.toLowerCase()) return "Pays the wrong address.";
  if (!(tool in PRICES)) return "Unknown tool.";
  // the price is the signer's own: a holder's lower price only for a payment signed by the holding wallet
  if (BigInt(a.value) < raw(priceFor(tool, a.from).usdg)) return "Pays less than the price.";
  const after = Number(a.validAfter), before = Number(a.validBefore);
  if (after > now || before <= now + 5) return "Outside its valid time.";
  if (before - Math.max(after, now) > MAX_WINDOW_S) return `Valid for longer than ${MAX_WINDOW_S} s.`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(a.nonce)) return "Bad nonce.";
  if (db()?.prepare("SELECT 1 FROM paid WHERE nonce = ?").get(a.nonce.toLowerCase())) return "This payment was already used.";
  const message = { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) };
  const from = a.from.toLowerCase();
  const asReceive = await recoverTypedDataAddress({ domain: DOMAIN, types: TYPES, primaryType: "ReceiveWithAuthorization", message, signature: h.payload.signature }).catch(() => null);
  if (asReceive?.toLowerCase() === from) return (h.kind = "receive"), null;
  const asTransfer = await recoverTypedDataAddress({ domain: DOMAIN, types: TYPES_TRANSFER, primaryType: "TransferWithAuthorization", message, signature: h.payload.signature }).catch(() => null);
  if (asTransfer?.toLowerCase() === from) return (h.kind = "transfer"), null;
  return "The signature is not the payer's.";
}

const AUTH_INPUTS = [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }, { name: "signature", type: "bytes" }] as const;
const RECEIVE = [
  { type: "function", name: "receiveWithAuthorization", stateMutability: "nonpayable", inputs: AUTH_INPUTS, outputs: [] },
  { type: "function", name: "transferWithAuthorization", stateMutability: "nonpayable", inputs: AUTH_INPUTS, outputs: [] },
] as const;
const fn = (h: PaymentHeader) => (h.kind === "transfer" ? "transferWithAuthorization" : "receiveWithAuthorization");

const args = (h: PaymentHeader) => {
  const a = h.payload.authorization;
  return [a.from, a.to, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, h.payload.signature] as const;
};
const chain = () => createPublicClient({ chain: robinhood, transport: http(process.env.RPC_URL) });

/** A dry run of the transfer: the payer holds the USDG and the signature works on the token itself. Costs no gas. */
export async function canPay(h: PaymentHeader): Promise<string | null> {
  const k = key();
  if (!k || !process.env.RPC_URL) return "Paid calls are not open.";
  try {
    await chain().simulateContract({ account: privateKeyToAccount(k), address: USDG, abi: RECEIVE, functionName: fn(h), args: args(h) });
    return null;
  } catch {
    return "This payment would not go through: not enough USDG, or the token refused the signature.";
  }
}

/**
 * Settles a verified payment on chain from the facilitator wallet and waits until a block holds it. The nonce is
 * recorded first, so one payment never pays twice; a transfer that fails frees it again.
 */
export async function settle(h: PaymentHeader, tool: string): Promise<{ tx: Hex } | { error: string }> {
  const k = key();
  if (!k || !process.env.RPC_URL) return { error: "Paid calls are not open." };
  const a = h.payload.authorization;
  const d = db();
  const ins = d?.prepare("INSERT OR IGNORE INTO paid (nonce, payer, tool, value, at) VALUES (?, ?, ?, ?, ?)").run(a.nonce.toLowerCase(), a.from.toLowerCase(), tool, a.value, Date.now());
  if (!ins || Number(ins.changes) === 0) return { error: "This payment was already used." };
  try {
    const w = createWalletClient({ account: privateKeyToAccount(k), chain: robinhood, transport: http(process.env.RPC_URL) });
    const tx = await w.writeContract({ address: USDG, abi: RECEIVE, functionName: fn(h), args: args(h) });
    const r = await chain().waitForTransactionReceipt({ hash: tx, timeout: 30_000 });
    if (r.status !== "success") throw new Error("the transfer reverted");
    d?.prepare("UPDATE paid SET tx = ?, gas = ? WHERE nonce = ?").run(tx, (r.gasUsed * r.effectiveGasPrice).toString(), a.nonce.toLowerCase());
    return { tx };
  } catch (e) {
    d?.prepare("DELETE FROM paid WHERE nonce = ? AND tx IS NULL").run(a.nonce.toLowerCase());
    return { error: `The payment did not settle: ${(e as Error).message?.split("\n")[0]?.slice(0, 120)}` };
  }
}

/**
 * Wallets that are Corbel's own: payments from them are our tests, never counted as outside use (2026-12-01: the only
 * paid call so far came from a wallet our deployer funded). The team wallets from the server env join them.
 */
const OUR_PAYERS = new Set([
  "0xae1028ca71055de5cfd55ae74c867795db237584", // our own test wallet
  "0x30f0b3256e62633b3f65dc29de3e68b5f32d7691", // throwaway test payer
]);
export const isOurs = (payer: string) => {
  const p = payer.toLowerCase();
  if (OUR_PAYERS.has(p)) return true;
  const env = [process.env.TEAM_WALLETS, process.env.NO_POINTS_WALLETS, process.env.ADMIN_WALLETS].join(",");
  return env.toLowerCase().split(",").map((x) => x.trim()).includes(p);
};

/** Settled paid calls, newest first, and their totals, with our own test calls marked and counted apart: the public record on the Pay per call page. */
export function paidCalls(limit = 25) {
  const d = db();
  if (!d) return { calls: [], count: 0, usdg: 0, outside: 0, outsideUsdg: 0 };
  const calls = (d.prepare("SELECT payer, tool, value, tx, at FROM paid WHERE tx IS NOT NULL ORDER BY at DESC LIMIT ?").all(limit) as { payer: string; tool: string; value: string; tx: string; at: number }[]).map((r) => ({ payer: r.payer, tool: r.tool, usdg: Number(r.value) / 1e6, tx: r.tx, at: r.at, ours: isOurs(r.payer) }));
  const all = d.prepare("SELECT payer, value FROM paid WHERE tx IS NOT NULL").all() as { payer: string; value: string }[];
  const out = all.filter((r) => !isOurs(r.payer));
  return {
    calls,
    count: all.length,
    usdg: all.reduce((a, r) => a + Number(r.value), 0) / 1e6,
    outside: out.length,
    outsideUsdg: out.reduce((a, r) => a + Number(r.value), 0) / 1e6,
  };
}

export const decodeHeader = (v: string | null): PaymentHeader | null => {
  if (!v) return null;
  try {
    const h = JSON.parse(Buffer.from(v, "base64").toString("utf8")) as PaymentHeader;
    if (h && h.accepted && !h.scheme) Object.assign(h, { scheme: h.accepted.scheme, network: h.accepted.network });
    return h;
  } catch {
    return null;
  }
};
export const encodeResponse = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

// ---------------------------------------------------------------------------------------------------------- Elysium
/**
 * x402 on Elysium. Its USDC has no EIP-3009 (checked: authorizationState reverts) but does take EIP-2612 permits under
 * the domain name "USDC", version "1" (checked against its DOMAIN_SEPARATOR). So the "exact" payment there is a permit:
 * the payer signs Permit(owner, spender = our facilitator, value = the price, nonce, deadline); we check it, run the
 * tool, then the facilitator submits the permit and takes exactly that value with transferFrom, and only then answers.
 * A permit someone else already submitted is fine: the allowance it set is what is taken. One permit nonce pays once.
 */
export const USDC_ELY = "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65" as const;
export const NETWORK_ELY = "eip155:99901";
export const DOMAIN_ELY = { name: "USDC", version: "1", chainId: 99901, verifyingContract: USDC_ELY } as const;
export const TYPES_PERMIT = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;
export type PermitAuth = { owner: Hex; spender: Hex; value: string; nonce: string; deadline: string };
export type PaymentHeaderEly = { x402Version: number; scheme: string; network: string; payload: { signature: Hex; permit: PermitAuth } };

const keyEly = () => {
  const k = process.env.X402_KEY_ELY ?? process.env.X402_KEY ?? "";
  return /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as Hex) : null;
};
export const payToEly = () => (keyEly() ? privateKeyToAccount(keyEly()!).address.toLowerCase() : null);
export const paymentsOpenEly = () => !!keyEly();
const elyRpc = () => (process.env.ELYSIUM_RPC_URLS ?? process.env.ELYSIUM_RPC ?? "").split(",").map((x) => x.trim()).filter(Boolean)[0] || "https://rpc.elysium.kinetiq.xyz";
const elyChain = () => ({ id: 99901, name: "Elysium", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [elyRpc()] } } });
const PERMIT_ABI = [
  { type: "function", name: "permit", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint8" }, { type: "bytes32" }, { type: "bytes32" }], outputs: [] },
  { type: "function", name: "transferFrom", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "nonces", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
] as const;
const MAX_DEADLINE_S = 600;

export function requirementsEly(tool: string, resourceIn: string) {
  const resource = publicResource(resourceIn);
  return {
    x402Version: 1,
    error: "Payment required",
    accepts: [{ scheme: "exact", network: NETWORK_ELY, maxAmountRequired: raw(PRICES[tool] ?? 0).toString(), resource, description: `Corbel ${tool} on Elysium`, mimeType: "application/json", payTo: payToEly(), maxTimeoutSeconds: MAX_DEADLINE_S, asset: USDC_ELY, extra: { name: DOMAIN_ELY.name, version: DOMAIN_ELY.version, primaryType: "Permit", spender: payToEly() } }],
  };
}

/** Checks a permit payment against the price, the payee and its deadline, without touching the chain. */
export async function verifyEly(h: PaymentHeaderEly, tool: string, now = Math.floor(Date.now() / 1000)): Promise<string | null> {
  if (h?.scheme !== "exact" || h.network !== NETWORK_ELY) return "Wrong scheme or network.";
  const p = h.payload?.permit;
  if (!p || !h.payload.signature) return "No permit.";
  if (p.spender.toLowerCase() !== payToEly()) return "Permits the wrong spender.";
  if (BigInt(p.value) < raw(PRICES[tool] ?? Infinity)) return "Permits less than the price.";
  const dl = Number(p.deadline);
  if (dl <= now + 5 || dl > now + MAX_DEADLINE_S) return `The deadline must be within ${MAX_DEADLINE_S} s.`;
  if (db()?.prepare("SELECT 1 FROM paid WHERE nonce = ?").get(`ely:${p.owner.toLowerCase()}:${p.nonce}`)) return "This payment was already used.";
  const signer = await recoverTypedDataAddress({ domain: DOMAIN_ELY, types: TYPES_PERMIT, primaryType: "Permit", message: { owner: p.owner, spender: p.spender, value: BigInt(p.value), nonce: BigInt(p.nonce), deadline: BigInt(p.deadline) }, signature: h.payload.signature }).catch(() => null);
  if (!signer || signer.toLowerCase() !== p.owner.toLowerCase()) return "The signature is not the payer's.";
  return null;
}

const elyPub = () => createPublicClient({ chain: elyChain(), transport: http(elyRpc()) });
const vrs = (sig: Hex) => {
  const v = parseInt(sig.slice(130, 132), 16);
  return { v: v < 27 ? v + 27 : v, r: `0x${sig.slice(2, 66)}` as Hex, s: `0x${sig.slice(66, 130)}` as Hex };
};

/** The payer holds the USDC, the permit nonce is its current one, and the permit itself goes through: a dry run, no gas. */
export async function canPayEly(h: PaymentHeaderEly): Promise<string | null> {
  const k = keyEly();
  if (!k) return "Paid calls are not open.";
  const p = h.payload.permit, c = elyPub();
  try {
    const [bal, nonce] = await Promise.all([
      c.readContract({ address: USDC_ELY, abi: PERMIT_ABI, functionName: "balanceOf", args: [p.owner] }),
      c.readContract({ address: USDC_ELY, abi: PERMIT_ABI, functionName: "nonces", args: [p.owner] }),
    ]);
    if (bal < BigInt(p.value)) return "Not enough USDC on Elysium for this call.";
    if (nonce !== BigInt(p.nonce)) return "The permit nonce is not the payer's current one.";
    const { v, r, s } = vrs(h.payload.signature);
    await c.simulateContract({ account: privateKeyToAccount(k), address: USDC_ELY, abi: PERMIT_ABI, functionName: "permit", args: [p.owner, p.spender, BigInt(p.value), BigInt(p.deadline), v, r, s] });
    return null;
  } catch {
    return "This payment would not go through: the token refused the permit.";
  }
}

/** Submits the permit and takes exactly the price, from the facilitator wallet; the answer waits for the block. */
export async function settleEly(h: PaymentHeaderEly, tool: string): Promise<{ tx: Hex } | { error: string }> {
  const k = keyEly();
  if (!k) return { error: "Paid calls are not open." };
  const p = h.payload.permit;
  const tag = `ely:${p.owner.toLowerCase()}:${p.nonce}`;
  const d = db();
  const ins = d?.prepare("INSERT OR IGNORE INTO paid (nonce, payer, tool, value, at) VALUES (?, ?, ?, ?, ?)").run(tag, p.owner.toLowerCase(), tool, p.value, Date.now());
  if (!ins || Number(ins.changes) === 0) return { error: "This payment was already used." };
  try {
    const acc = privateKeyToAccount(k);
    const c = elyPub();
    const w = createWalletClient({ account: acc, chain: elyChain(), transport: http(elyRpc()) });
    const { v, r, s } = vrs(h.payload.signature);
    // a permit someone else already sent reverts here; the allowance it set is what transferFrom checks
    const ph = await w.writeContract({ address: USDC_ELY, abi: PERMIT_ABI, functionName: "permit", args: [p.owner, p.spender, BigInt(p.value), BigInt(p.deadline), v, r, s] }).catch(() => null);
    if (ph) await c.waitForTransactionReceipt({ hash: ph, timeout: 30_000 });
    const tx = await w.writeContract({ address: USDC_ELY, abi: PERMIT_ABI, functionName: "transferFrom", args: [p.owner, acc.address, BigInt(p.value)] });
    const rc = await c.waitForTransactionReceipt({ hash: tx, timeout: 30_000 });
    if (rc.status !== "success") throw new Error("the transfer reverted");
    d?.prepare("UPDATE paid SET tx = ? WHERE nonce = ?").run(tx, tag);
    return { tx };
  } catch (e) {
    d?.prepare("DELETE FROM paid WHERE nonce = ? AND tx IS NULL").run(tag);
    return { error: `The payment did not settle: ${(e as Error).message?.split("\n")[0]?.slice(0, 120)}` };
  }
}

export const decodeHeaderEly = (v: string | null): PaymentHeaderEly | null => {
  if (!v) return null;
  try {
    return JSON.parse(Buffer.from(v, "base64").toString("utf8")) as PaymentHeaderEly;
  } catch {
    return null;
  }
};
