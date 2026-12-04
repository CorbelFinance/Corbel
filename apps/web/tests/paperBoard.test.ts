import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

// today's prices: token a at $2, token b at $0.5, token c has no pool price
vi.mock("@/app/api/market/route", () => ({
  GET: async (req: Request) => {
    const t = new URL(req.url).searchParams.get("token");
    const p: Record<string, number> = { "0x00000000000000000000000000000000000000aa": 2, "0x00000000000000000000000000000000000000bb": 0.5 };
    return t && p[t] ? Response.json({ price: p[t], base: { usd: 1 } }) : Response.json({ none: true });
  },
}));

let B: typeof import("../lib/paperBoard");
beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "paper-")), "index.db");
  process.env.TEAM_WALLETS = "0x00000000000000000000000000000000000000ee";
  B = await import("../lib/paperBoard");
});

const A = "0x00000000000000000000000000000000000000aa", BB = "0x00000000000000000000000000000000000000bb", C = "0x00000000000000000000000000000000000000cc";
const sell = (token: string, amount: number, usd: number | null, symbol = "T") => ({ kind: "sell", token, symbol, amount: -amount, usd });

describe("paper hands board", () => {
  it("scores sales at today's price, skips unpriced tokens and buys", async () => {
    await B.scorePaperHands("0x0000000000000000000000000000000000000001", [sell(A, 100, 50, "AAA"), sell(BB, 10, 20, "BBB"), sell(C, 5, 99), { kind: "buy", token: A, symbol: "AAA", amount: 7, usd: 1 }]);
    const { rows, scanned } = B.paperBoard();
    expect(scanned).toBe(1);
    // AAA: 100 x $2 = $200 against $50 got; BBB: 10 x $0.5 = $5 against $20 got; CCC has no price and is left out
    expect(rows[0]).toMatchObject({ got: 70, worth: 205, missed: 135, tokens: 2, top: "AAA" });
  });

  it("orders by what was left on the table, keeps the latest scan, leaves team wallets out", async () => {
    await B.scorePaperHands("0x0000000000000000000000000000000000000002", [sell(BB, 10, 20)]); // -15: a drop avoided
    await B.scorePaperHands("0x00000000000000000000000000000000000000ee", [sell(A, 1000, 1)]);
    await B.scorePaperHands("0x0000000000000000000000000000000000000001", [sell(A, 10, 5, "AAA")]); // rescan: +15
    const { rows, scanned } = B.paperBoard();
    expect(scanned).toBe(2);
    expect(rows.map((r) => [r.wallet.slice(-1), r.missed])).toEqual([["1", 15], ["2", -15]]);
  });
});
