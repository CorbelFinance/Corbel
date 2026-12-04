import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

// standard x402 clients sign TransferWithAuthorization and may send the v2 header shape: both must pay
let X: typeof import("../lib/x402");
const payer = privateKeyToAccount(generatePrivateKey());
const PAYEE = "0x00000000000000000000000000000000000000c0";
beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "x402t-")), "index.db");
  X = await import("../lib/x402");
});

async function signed(kind: "ReceiveWithAuthorization" | "TransferWithAuthorization", nonce: string) {
  const now = Math.floor(Date.now() / 1000);
  const a = { from: payer.address, to: PAYEE as `0x${string}`, value: "10000", validAfter: String(now - 10), validBefore: String(now + 60), nonce: nonce as `0x${string}` };
  const types = kind === "ReceiveWithAuthorization" ? X.TYPES : X.TYPES_TRANSFER;
  const signature = await payer.signTypedData({ domain: X.DOMAIN, types, primaryType: kind, message: { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) } } as never);
  return { signature, authorization: a };
}

describe("x402 accepts both EIP-3009 authorizations", () => {
  it("marks a Receive signature as receive and a Transfer signature as transfer", async () => {
    const r = { x402Version: 1, scheme: "exact", network: X.NETWORK, payload: await signed("ReceiveWithAuthorization", `0x${"01".repeat(32)}`) } as import("../lib/x402").PaymentHeader;
    expect(await X.verify(r, "token", PAYEE)).toBeNull();
    expect(r.kind).toBe("receive");
    const t = { x402Version: 1, scheme: "exact", network: X.NETWORK, payload: await signed("TransferWithAuthorization", `0x${"02".repeat(32)}`) } as import("../lib/x402").PaymentHeader;
    expect(await X.verify(t, "token", PAYEE)).toBeNull();
    expect(t.kind).toBe("transfer");
  });
  it("reads a v2 header with scheme and network under accepted", async () => {
    const v2 = { x402Version: 2, accepted: { scheme: "exact", network: X.NETWORK }, payload: await signed("TransferWithAuthorization", `0x${"03".repeat(32)}`) };
    const h = X.decodeHeader(Buffer.from(JSON.stringify(v2)).toString("base64"))!;
    expect(await X.verify(h, "token", PAYEE)).toBeNull();
  });
  it("still refuses a signature by someone else", async () => {
    const t = { x402Version: 1, scheme: "exact", network: X.NETWORK, payload: await signed("TransferWithAuthorization", `0x${"04".repeat(32)}`) } as import("../lib/x402").PaymentHeader;
    t.payload.authorization.from = "0x00000000000000000000000000000000000000dd";
    expect(await X.verify(t, "token", PAYEE)).toMatch(/not the payer/);
  });
});
