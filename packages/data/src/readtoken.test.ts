import { describe, expect, it } from "vitest";
import type { PublicClient } from "viem";
import { readToken } from "./chain.ts";

const ADDR = "0x1111111111111111111111111111111111111111" as const;

/** A fake client: chain id 4663, some code at the address, and readContract answering per function. */
function client(answer: (fn: string) => unknown): PublicClient {
  return {
    getChainId: async () => 4663,
    getCode: async () => "0x6080",
    readContract: async ({ functionName }: { functionName: string }) => {
      const v = answer(functionName);
      if (v instanceof Error) throw v;
      return v;
    },
  } as unknown as PublicClient;
}

const ok = (fn: string) => ({ name: "Tesla", symbol: "TSLA", decimals: 18, totalSupply: 10n, owner: "0x0000000000000000000000000000000000000000" })[fn];

describe("readToken", () => {
  it("reads a normal token", async () => {
    const r = await readToken(client(ok), ADDR);
    expect(r?.symbol).toBe("TSLA");
    expect(r?.readFailed).toBe(false);
  });

  it("a rate-limited symbol() is a failed read, not a missing function", async () => {
    let n = 0;
    const r = await readToken(client((fn) => (fn === "symbol" ? (n++, Object.assign(new Error("HTTP request failed. Status: 429"), { name: "HttpRequestError" })) : ok(fn))), ADDR);
    expect(n).toBe(2); // retried once
    expect(r?.symbol).toBeNull();
    expect(r?.readFailed).toBe(true);
  });

  it("a reverted owner() is simply no owner()", async () => {
    const r = await readToken(client((fn) => (fn === "owner" ? Object.assign(new Error("The contract function \"owner\" reverted."), { name: "ContractFunctionExecutionError" }) : ok(fn))), ADDR);
    expect(r?.owner).toBeNull();
    expect(r?.readFailed).toBe(false);
  });
});
