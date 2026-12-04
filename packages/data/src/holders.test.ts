import { describe, expect, it } from "vitest";
import { readHolders } from "./holders.ts";
import { LOG_WINDOW } from "./trust/addresses.ts";

// the read folds each window as it arrives (2026-12-02: keeping every log ran the server out of memory)
const T = "0x00000000000000000000000000000000000000aa";
const POOL = "0x00000000000000000000000000000000000000f0";
const ZERO = "0x0000000000000000000000000000000000000000";
const pad = (a: string) => `0x${a.slice(2).padStart(64, "0")}`;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const log = (from: string, to: string, v: bigint, block: number) => ({ topics: [TRANSFER, pad(from), pad(to)], data: `0x${v.toString(16)}` as `0x${string}`, blockNumber: `0x${block.toString(16)}`, transactionHash: "0x" });

function client(head: number, logs: ReturnType<typeof log>[], balances: Record<string, bigint>) {
  return {
    getBlockNumber: async () => BigInt(head),
    readContract: async ({ functionName, args }: { functionName: string; args?: string[] }) =>
      functionName === "totalSupply" ? 1000n : functionName === "decimals" ? 0 : (balances[(args![0] as string).toLowerCase()] ?? 0n),
    request: async ({ params }: { params: [{ fromBlock: string; toBlock: string }] }) => logs.filter((l) => Number(l.blockNumber) >= Number(params[0].fromBlock) && Number(l.blockNumber) <= Number(params[0].toBlock)),
    getTransactionCount: async () => 10,
    getCode: async () => "0x",
  } as never;
}

describe("holders read", () => {
  it("finds the minter and the earliest buy across windows, whatever order windows arrive in", async () => {
    const head = LOG_WINDOW * 4, start = head - LOG_WINDOW * 3;
    const A = "0x00000000000000000000000000000000000000a1", B = "0x00000000000000000000000000000000000000b2";
    const logs = [log(ZERO, POOL, 1000n, start + 1), log(POOL, A, 100n, start + 2), log(POOL, B, 50n, head - 1), log(POOL, A, 10n, head - 2)];
    const h = await readHolders(client(head, logs, { [POOL.toLowerCase()]: 840n, [A]: 110n, [B]: 50n }), T, { poolBlock: start + 1, pools: [POOL], windows: 4 });
    expect(h.top.find((x) => x.address.toLowerCase() === A)?.bought).toBe(110);
    expect(h.top.find((x) => x.address.toLowerCase() === POOL)?.tags).toContain("pool");
    // A bought in the first blocks after the pool opened: a sniper; B much later is not
    expect(h.top.find((x) => x.address.toLowerCase() === A)?.tags).toContain("sniper");
    expect(h.top.find((x) => x.address.toLowerCase() === B)?.tags).not.toContain("sniper");
  });
  it("gives up on a token with too many transfers instead of holding them all", async () => {
    const head = LOG_WINDOW * 2;
    const many = Array.from({ length: 250_001 }, (_, i) => log(POOL, `0x${(i + 1).toString(16).padStart(40, "0")}`, 1n, head - (i % 100)));
    await expect(readHolders(client(head, many, {}), T, { windows: 1 })).rejects.toThrow(/too many transfers/);
  });
});
