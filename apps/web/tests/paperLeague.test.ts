import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

let L: typeof import("../lib/paperLeague");
let T: typeof import("../lib/tiers");
let C: typeof import("../lib/credits");
let F: typeof import("../lib/freeCalls");
const A = "0x00000000000000000000000000000000000000a1"; // holds a tier, plays well
const B = "0x00000000000000000000000000000000000000b2"; // holds a tier, too few paper hours
const N = "0x00000000000000000000000000000000000000c3"; // best result, holds nothing
const WEEK = "2026-W50";
let start = 0;

beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "league-")), "index.db");
  // a wallet listed by hand holds Full by its own coins (lib/tiers); not one of Corbel's own wallets
  process.env.TOP_WALLETS = `${A},${B}`;
  delete process.env.CORBEL_TOKEN;
  delete process.env.LEDGER_KEY;
  process.env.PAPER_LEAGUE_FROM = WEEK;
  L = await import("../lib/paperLeague");
  T = await import("../lib/tiers");
  C = await import("../lib/credits");
  F = await import("../lib/freeCalls");
  const { store } = await import("../lib/store");
  // the run store is made by its own module first, so its tables exist
  (await import("../lib/crashTest")).runningCount();
  start = L.weekStart(WEEK);
  const d = store("crashtest", "SELECT 1;")!;
  let n = 0;
  const run = (wallet: string, hours: number, ret: number, at: number, universe = "all") => {
    const created = start + at * 3_600_000;
    const ended = created + hours * 3_600_000;
    const book = { cash: 0, positions: {}, curve: [{ at: created, eq: 1000 }, { at: ended, eq: 1000 * (1 + ret) }], strikes: 0, trades: 1, refused: 0 };
    d.prepare("INSERT INTO runs (id, wallet, name, plan, rules, created, ends, next, status, book, head, steps, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'done', ?, 'h', 1, NULL)").run(
      `r${(n++).toString().padStart(11, "0")}`, wallet, `plan ${wallet.slice(-2)}`, `buy what passes, plan of ${wallet.slice(-2)}`, JSON.stringify({ perTrade: 0.2, scoreLine: 60, premium: 0.02, stop: 0.2, universe }), created, ended, ended, JSON.stringify(book),
    );
  };
  for (const i of [0, 1, 2]) run(A, 12, 0.1, i * 20);
  for (const i of [0, 1, 2]) run(B, 2, 0.2, i * 20);
  for (const i of [0, 1, 2]) run(N, 12, 0.3, i * 20);
  run(A, 12, 0.5, -30); // ended the week before: does not count
});

describe("paper league", () => {
  it("ranks by the week's average and says who can win", () => {
    const s = L.standings(WEEK);
    const a = s.find((r) => r.wallet === A)!, b = s.find((r) => r.wallet === B)!, n = s.find((r) => r.wallet === N)!;
    expect(a.runs).toBe(3);
    expect(a.score).toBeCloseTo(0.1, 6);
    expect(a.eligible).toBe(true);
    expect(b.qualified).toBe(false);
    expect(n.qualified).toBe(true);
    expect(n.eligible).toBe(false);
    expect(n.why).toMatch(/holds no tier/);
    expect(s[0]!.wallet).toBe(N); // best result first, even when it cannot win
  });

  it("does not settle a week that is still open", async () => {
    expect(await L.settle(WEEK, start + 3 * 86_400_000)).toBeNull();
  });

  it("gives the prizes once, as services, to players who can win", async () => {
    const now = start + 8 * 86_400_000;
    const p = await L.settle(WEEK, now);
    expect(p!.length).toBe(1);
    expect(p![0]!.wallet).toBe(A);
    expect(p![0]!.credits).toBe(15);
    expect(await L.settle(WEEK, now)).toBeNull();
    expect(C.balance(A).bonus).toBe(15);
    expect(T.baseTier(A)!.id).toBe("full");
    expect(T.tierOf(A)!.id).toBe("core");
    expect(F.freeCallsLeft(A)).toBe(2000);
    expect(F.takeFreeCall(A)).toBe(true);
    expect(F.freeCallsLeft(A)).toBe(1999);
    expect(L.badgesOf(A)).toEqual([{ week: WEEK, place: 1, badge: "Champion" }]);
    expect(L.hallOfFame()[0]!.podium[0]).not.toHaveProperty("wallet");
  });

  it("lets only the champion pick a later week's market, once", () => {
    const now = start + 8 * 86_400_000;
    const c = L.champion(now)!;
    expect(c.pickFor).toBe("2026-W52");
    expect(L.pick(N, "tokens", now)).toMatch(/Only the last week's champion/);
    expect(L.pick(A, "tokens", now)).toBeNull();
    expect(L.pick(A, "stocks", now)).toMatch(/already set/);
    expect(L.ruleOf("2026-W52")).toEqual({ universe: "tokens", by: WEEK });
  });

  it("pays the month's best player once the month is over", () => {
    const before = C.balance(A).bonus;
    L.settleMonths(Date.UTC(2026, 11, 20));
    expect(C.balance(A).bonus).toBe(before);
    L.settleMonths(Date.UTC(2027, 0, 6));
    expect(C.balance(A).bonus).toBe(before + 25);
    L.settleMonths(Date.UTC(2027, 0, 7));
    expect(C.balance(A).bonus).toBe(before + 25);
  });
});
