import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/gpuRent", () => ({ gpuState: () => ({ active: null }) }));
vi.mock("../lib/gpuRent", () => ({ gpuState: () => ({ active: null }) }));

const ME = "0x00000000000000000000000000000000000000a1", OTHER = "0x00000000000000000000000000000000000000b2";
let T: typeof import("../lib/analystAccount");
beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "ask-")), "index.db");
  T = await import("../lib/analystAccount");
  const { mediaDb } = await import("../lib/mediaStore");
  const who = (w: string) => createHash("sha256").update(`corbel-media:${w}`).digest("hex").slice(0, 32);
  mediaDb()!.prepare("INSERT INTO jobs (id, chat, who, kind, at, file) VALUES ('m1', 'x', ?, 'image', ?, 'f')").run(who(ME), Date.now());
  mediaDb()!.prepare("INSERT INTO jobs (id, chat, who, kind, at, file) VALUES ('o1', 'x', ?, 'video', ?, 'f')").run(who(OTHER), Date.now());
});

const req = new Request("http://127.0.0.1/api/analyst");

describe("Ask Corbel account tools", () => {
  it("my_account reads only the signed-in wallet and takes no address", async () => {
    const [acct] = T.accountTools(req, ME, null);
    expect(acct!.params).toEqual({ type: "object", properties: {} });
    const r = (await acct!.run({ address: OTHER })) as { tier: string; recentJobs: { kind: string; state: string }[]; credits: { balance: number } };
    expect(r.tier).toBe("none");
    expect(r.credits.balance).toBe(0);
    expect(r.recentJobs).toEqual([expect.objectContaining({ kind: "image", state: "done" })]);
  });

  it("report_problem files the person's words with the wallet as the contact", async () => {
    const [, report] = T.accountTools(req, ME, "/app/ai/chat");
    expect(await report!.run({ text: "The chat froze after my second question." })).toMatchObject({ ok: true });
    const { listMessages } = await import("../lib/support");
    const m = listMessages().rows[0]!;
    expect(m.text).toBe("[Ask Corbel] The chat froze after my second question.");
    expect(m.contact).toBe(ME);
    expect(m.page).toBe("/app/ai/chat");
  });
});
