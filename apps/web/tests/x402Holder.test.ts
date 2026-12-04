import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

let X: typeof import("../lib/x402");
let B: typeof import("../lib/x402Burn");
const holder = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const PAYEE = "0x00000000000000000000000000000000000000c0";

beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "x402h-")), "index.db");
  // a wallet listed by hand gets the Full tier (lib/tiers): 30% off
  process.env.ADMIN_WALLETS = holder.address.toLowerCase();
  delete process.env.CORBEL_TOKEN;
  X = await import("../lib/x402");
  B = await import("../lib/x402Burn");
});

async function header(who: typeof holder, value: string, nonce: string) {
  const now = Math.floor(Date.now() / 1000);
  const a = { from: who.address, to: PAYEE as `0x${string}`, value, validAfter: String(now - 10), validBefore: String(now + 60), nonce: nonce as `0x${string}` };
  const signature = await who.signTypedData({ domain: X.DOMAIN, types: X.TYPES, primaryType: "ReceiveWithAuthorization", message: { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) } });
  return { x402Version: 1, scheme: "exact", network: X.NETWORK, payload: { signature, authorization: a } };
}

describe("x402 holder prices", () => {
  it("takes the tier's share off the list price", () => {
    expect(X.priceFor("token").usdg).toBe(0.01);
    expect(X.priceFor("token", other.address).usdg).toBe(0.01);
    const p = X.priceFor("token", holder.address);
    expect(p.usdg).toBe(0.007);
    expect(p.tier).toBe("full");
  });
  it("never goes under the floor that pays the gas of settling", () => {
    expect(X.priceFor("ledger", holder.address).usdg).toBe(0.004);
    expect(X.holderPrices().ledger!.core).toBe(0.004);
    expect(X.holderPrices().token!.core).toBe(0.006);
    expect(X.holderPrices().token!.light).toBe(0.009);
  });
  it("gives the lower price only to a payment signed by the holding wallet", async () => {
    expect(await X.verify(await header(holder, "7000", `0x${"a1".repeat(32)}`), "token", PAYEE)).toBeNull();
    expect(await X.verify(await header(other, "7000", `0x${"a2".repeat(32)}`), "token", PAYEE)).toMatch(/less than the price/);
    expect(await X.verify(await header(holder, "6999", `0x${"a3".repeat(32)}`), "token", PAYEE)).toMatch(/less than the price/);
  });
  it("quotes the holder price in the 402 when the payer is named", () => {
    expect(X.requirements("token", "http://x/api/x402/token", holder.address).accepts[0]!.maxAmountRequired).toBe("7000");
    expect(X.requirements("token", "http://x/api/x402/token").accepts[0]!.maxAmountRequired).toBe("10000");
  });
});

describe("x402 burn share", () => {
  it("burns half of what outside wallets paid minus the gas of settling, never below zero", () => {
    const d = X.x402Db()!;
    const add = (n: string, payer: string, value: string, gas: string | null) =>
      d.prepare("INSERT INTO paid (nonce, payer, tool, value, tx, at, gas) VALUES (?, ?, 'token', ?, ?, ?, ?)").run(n, payer, value, `0x${n}`, Date.now() - 1000, gas);
    add("n1", other.address.toLowerCase(), "10000", "1720000000000");
    add("n2", other.address.toLowerCase(), "10000", "1720000000000");
    add("n3", "0xae1028ca71055de5cfd55ae74c867795db237584", "10000", "1720000000000"); // our own test wallet: not counted
    const p = B.pending(1600);
    expect(p.calls).toBe(2);
    expect(p.paid).toBeCloseTo(0.02, 6);
    expect(p.gas).toBeCloseTo(2 * 1.72e-6 * 1600, 6);
    expect(p.share).toBeCloseTo((0.02 - 2 * 1.72e-6 * 1600) / 2, 6);
    expect(p.ready).toBe(false);
    // gas dearer than the revenue: nothing to burn, never a negative share
    expect(B.pending(1e7).share).toBe(0);
  });
  it("does nothing without the paying wallet's key", async () => {
    delete process.env.X402_KEY;
    expect((await B.burnOnce({ force: true })).status).toBe("off");
  });
});
