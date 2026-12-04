import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: () => null }));

const DEV = "0x00000000000000000000000000000000000000de";
const T0 = 1_800_000_000; // the order was placed at this unix second
const order = (creator: boolean, pool: boolean) => ({ created: T0 * 1000, on: { creator, pool } });

describe("exit on event", () => {
  it("fires on a creator sell after the order, never on one before it or on a creator buy", async () => {
    const { eventWhy } = await import("../components/app/OrdersDesk");
    const before = { dev: { address: DEV }, trades: [{ t: T0 - 60, side: "sell" as const, who: DEV }, { t: T0 + 5, side: "buy" as const, who: DEV }] };
    expect(eventWhy(order(true, true), before)).toBeNull();
    const after = { ...before, trades: [...before.trades, { t: T0 + 90, side: "sell" as const, who: "0xrouter", from: DEV }] };
    expect(eventWhy(order(true, false), after)).toBe("the creator sold");
    expect(eventWhy(order(false, true), after)).toBeNull();
  });

  it("fires when a quarter of a V2 pool is pulled, or when the creator pulls from a v4 pool", async () => {
    const { eventWhy } = await import("../components/app/OrdersDesk");
    const v2 = (base: number) => ({ dev: { address: DEV }, reserves: { token: 1000, base: 30 }, lp: [{ t: T0 + 10, kind: "remove" as const, base }] });
    expect(eventWhy(order(false, true), v2(5))).toBeNull(); // 5 of 35: 14%
    expect(eventWhy(order(false, true), v2(10))).toBe("a quarter of the pool was pulled"); // 10 of 40: 25%
    const v4 = (from: string) => ({ dev: { address: DEV }, reserves: null, lp: [{ t: T0 + 10, kind: "remove" as const, base: null, from }] });
    expect(eventWhy(order(false, true), v4("0xsomeone"))).toBeNull();
    expect(eventWhy(order(false, true), v4(DEV))).toBe("the creator pulled liquidity");
  });
});
