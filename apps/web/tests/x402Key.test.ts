import { describe, expect, it, vi } from "vitest";

// a paid tool called with a Corbel key instead of a signature: priced the same, taken from Credits, errors free
const charged: { wallet: string; kind: string; usd: number; ref?: string }[] = [];
let keyState: { owner: string; hash: string; left: number } | { error: string; status: number } = { owner: "0xabc", hash: "h1", left: 1 };
let report: unknown = { token: "0x1", checks: [], meta: {} };
vi.mock("@/lib/credits", () => ({
  modelKeyOf: () => keyState,
  charge: (wallet: string, kind: string, usd: number, o: { ref?: string }) => (charged.push({ wallet, kind, usd, ref: o.ref }), usd),
}));
vi.mock("@corbel/data/chain", () => ({ buildReport: async () => report, getClient: () => ({}), parseAddress: (a: string) => (/^0x[0-9a-f]{40}$/i.test(a) ? a : null), previewTx: async () => ({}), redact: (e: unknown) => e }));
vi.mock("@corbel/indexer", () => ({ creatorRecord: 0, launchCreator: 0, launchTx: 0, launcherHistory: 0, poolLauncher: 0, sameTicker: 0, v4PoolsFor: 0 }));
vi.mock("@/lib/ledger", () => ({ proofsFor: () => [] }));
vi.mock("@/lib/replay", () => ({ replay: async () => ({}), replayElysium: async () => ({}) }));
vi.mock("@/lib/net", () => ({ netOf: () => "robinhood" }));
vi.mock("@/lib/guard", () => ({ internalRequest: (u: string) => new Request(`http://x${u}`) }));
vi.mock("@/lib/x402", () => ({ NETWORK: "eip155:4663", NETWORK_ELY: "", PRICES: { token: 0.01, ledger: 0.005 }, priceFor: (tool: string) => ({ usdg: ({ token: 0.01, ledger: 0.005 } as Record<string, number>)[tool] ?? 0, list: 0, off: 0, tier: null }), paymentsOpen: () => false, decodeHeader: () => null, requirements: () => ({}) }));

const T = "0x" + "1".repeat(40);
const call = async (q: string, auth = "Bearer cm_" + "a".repeat(48)) => {
  const { GET } = await import("../app/api/x402/[tool]/route");
  return GET(new Request(`http://x/api/x402/token?${q}`, { headers: { authorization: auth } }), { params: Promise.resolve({ tool: "token" }) });
};

describe("x402 tools paid by a Corbel key", () => {
  it("answers and takes the tool's price from Credits as an api spend", async () => {
    const r = await call(`q=${T}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("x-corbel-charged")).toBe("0.0100");
    expect(charged.at(-1)).toEqual({ wallet: "0xabc", kind: "api", usd: 0.01, ref: "x402:token" });
  });
  it("never charges an error answer", async () => {
    const n = charged.length;
    const r = await call("q=bad");
    expect(r.status).toBe(400);
    expect((await r.json()).charged).toBe(false);
    expect(charged.length).toBe(n);
  });
  it("refuses a key without enough left today, and a bad key, without charging", async () => {
    const n = charged.length;
    keyState = { owner: "0xabc", hash: "h1", left: 0.005 };
    expect((await call(`q=${T}`)).status).toBe(402);
    keyState = { error: "This key is not valid or was revoked.", status: 401 };
    expect((await call(`q=${T}`)).status).toBe(401);
    expect(charged.length).toBe(n);
  });
  it("without a key still asks for a signature (402)", async () => {
    keyState = { owner: "0xabc", hash: "h1", left: 1 };
    const r = await call(`q=${T}`, "");
    expect(r.status).toBe(503); // payments closed in this test; with them open it is the 402 terms
  });
});
