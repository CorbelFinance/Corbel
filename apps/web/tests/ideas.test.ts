import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

// holders post and back ideas; wallets with nothing cannot fill the board; the team answers
const coins: Record<string, number> = { "0xa1": 5000, "0xb2": 100, "0xc3": 0 };
vi.mock("../lib/tiers", () => ({ heldCoins: (w: string) => coins[w] ?? 0, lockedCoins: () => 0 }));
let I: typeof import("../lib/ideas");
beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "ideas-")), "index.db");
  process.env.ADMIN_WALLETS = "0xteam";
  I = await import("../lib/ideas");
});

describe("holder ideas", () => {
  it("lets a holder post once a day, refuses an empty wallet and a duplicate", () => {
    expect(I.post("0xc3", "Weekly buyback from x402", "")).toMatchObject({ error: expect.stringMatching(/holders/) });
    const a = I.post("0xa1", "Weekly buyback from x402", "Burn a share of paid calls");
    expect(a).toHaveProperty("id");
    expect(I.post("0xa1", "Another idea the same day", "")).toMatchObject({ error: expect.stringMatching(/One question a day/) });
    expect(I.post("0xb2", "weekly buyback from x402", "")).toMatchObject({ error: expect.stringMatching(/already on the board/) });
    expect(I.post("0xb2", "short", "")).toMatchObject({ error: expect.stringMatching(/question takes/) });
  });
  it("counts backing by holders and by coins, and toggles", () => {
    const id = (I.post("0xb2", "Agent league prizes in credits", "") as { id: number }).id;
    expect(I.back("0xa1", id)).toEqual({ backed: true });
    let top = I.ideas("0xa1", "top");
    expect(top[0]!.title).toBe("Agent league prizes in credits");
    expect(top[0]).toMatchObject({ backers: 2, coins: 5100, backed: true });
    expect(I.back("0xa1", id)).toEqual({ backed: false });
    top = I.ideas("0xa1", "top");
    expect(top[0]!.title).toBe("Weekly buyback from x402");
  });
  it("lets the team set a status and hide spam; finished ideas sink", () => {
    const [first] = I.ideas(null);
    expect(I.moderate(first!.id, { status: "shipped", note: "Live since 2 Dec" })).toBe(true);
    expect(I.moderate(first!.id, { status: "nonsense" })).toBe(false);
    const after = I.ideas(null);
    expect(after.at(-1)).toMatchObject({ id: first!.id, status: "shipped", note: "Live since 2 Dec" });
    I.moderate(after[0]!.id, { hidden: true });
    expect(I.ideas(null).length).toBe(1);
  });

  it("takes a question with answers, one answer per holder, weighted by coins, changeable", () => {
    process.env.ADMIN_WALLETS = "0xteam";
    const q = I.post("0xteam", "Which tool should we build next?", "", ["Alerts", "Copy trading", "Alerts"]);
    expect(q).toMatchObject({ error: expect.stringMatching(/same/) });
    const { id } = I.post("0xteam", "Which tool should we build next?", "", ["Alerts", "Copy trading"]) as { id: number };
    expect(I.back("0xa1", id)).toMatchObject({ error: expect.stringMatching(/answers/) });
    expect(I.pick("0xa1", id, 1)).toEqual({ pick: 1 });
    expect(I.pick("0xb2", id, 0)).toEqual({ pick: 0 });
    expect(I.pick("0xc3", id, 0)).toMatchObject({ error: expect.stringMatching(/holders/) });
    expect(I.pick("0xa1", id, 7)).toMatchObject({ error: expect.stringMatching(/No such answer/) });
    let q2 = I.ideas("0xa1").find((x) => x.id === id)!;
    expect(q2).toMatchObject({ options: ["Alerts", "Copy trading"], byCoins: [100, 5000], byWallets: [1, 1], backers: 2, pick: 1 });
    expect(I.pick("0xa1", id, 0)).toEqual({ pick: 0 });
    q2 = I.ideas("0xa1").find((x) => x.id === id)!;
    expect(q2.byCoins).toEqual([5100, 0]);
    expect(I.pick("0xa1", id, 0)).toEqual({ pick: null });
  });
});
