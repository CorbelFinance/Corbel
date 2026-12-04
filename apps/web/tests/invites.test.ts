import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// the inviter is a holder by hand (TOP_WALLETS); without CORBEL_TOKEN every other wallet has no tier
const H = "0x00000000000000000000000000000000000000a1";
const N = "0x00000000000000000000000000000000000000b2";
const OLD = "0x00000000000000000000000000000000000000c3";
let C: typeof import("../lib/credits");
const db = async () => (await import("../lib/store")).store("credits", "")!;
const deposit = async (w: string, usd: number) => (await db()).prepare("INSERT INTO deposits (tx, wallet, usd, block, at) VALUES (?, ?, ?, ?, ?)").run(`t${Math.random()}`, w, usd, 1, Date.now());

beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "invites-")), "index.db");
  process.env.TOP_WALLETS = H;
  delete process.env.CORBEL_TOKEN;
  C = await import("../lib/credits");
  C.balance(H);
});

describe("invites", () => {
  it("refuses self, a wallet with history and a holder", async () => {
    expect(C.bindInvite(H, H)).toBe("self");
    await deposit(OLD, 1);
    expect(C.bindInvite(OLD, H)).toBe("not new");
    // any wallet may invite, not only holders
    expect(C.bindInvite("0x00000000000000000000000000000000000000d4", OLD)).toBeNull();
  });

  it("pays the inviter 20% of our markup as Credits, only from the paid balance", async () => {
    expect(C.bindInvite(N, H)).toBeNull();
    expect(C.bindInvite(N, H)).toBe("already invited");
    await deposit(N, 10);
    C.charge(N, "model", 1.15); // $1 at list price + 15%
    const s = C.inviteStats(H);
    expect(s.invited).toBe(1);
    expect(s.paying).toBe(1);
    expect(s.earned).toBeCloseTo(0.03, 6); // 20% of $0.15
    expect(C.balance(H).balance).toBeCloseTo(0.03, 6);
    C.charge(N, "gpu", 1);
    expect(C.inviteStats(H).earned).toBeCloseTo(0.03, 6);
  });

  it("stops after the invite window", async () => {
    (await db()).prepare("UPDATE invites SET at = ? WHERE wallet = ?").run(Date.now() - 91 * 86_400_000, N);
    C.charge(N, "model", 1.15);
    expect(C.inviteStats(H).earned).toBeCloseTo(0.03, 6);
  });
});
