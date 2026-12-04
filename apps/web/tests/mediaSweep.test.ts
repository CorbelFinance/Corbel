import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// the provider: job "ok" is finished, job "bad" failed; nothing else from the outside is touched
vi.mock("@/lib/hostedMedia", () => ({
  RP_MODELS: [],
  rpModel: () => null,
  rpStart: async () => null,
  hostedOn: () => false,
  rpStatus: async (ref: string) => (ref.endsWith("ok") ? { state: "done", file: "https://x/file.png", type: "image", cost: 0.004 } : { state: "failed", why: "Bad prompt." }),
}));
const charged: { wallet: string; usd: number }[] = [];
vi.mock("@/lib/credits", () => ({ balance: () => ({ spendable: 10 }), charge: (wallet: string, _k: string, usd: number) => (charged.push({ wallet, usd }), usd) }));
vi.mock("@/lib/markup", () => ({ markupOf: () => 0.15 }));
vi.mock("@/lib/guard", () => ({ guardWait: async () => ({ release: () => undefined }) }));
vi.mock("@/lib/mediaAll", () => ({ allMediaModels: () => [], markBroken: () => undefined }));
vi.mock("@/lib/mediaUpstream", () => ({ mediaOn: () => false, startMedia: async () => null, mediaStatus: async () => ({ state: "working" }) }));

describe("media jobs finish without an open tab", () => {
  it("keeps the file and charges once; a failed job is never charged", async () => {
    process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "media-")), "index.db");
    vi.useFakeTimers({ toFake: ["setInterval"] });
    const { store } = await import("../lib/store");
    const { mediaDb } = await import("../lib/mediaStore");
    const route = await import("../app/api/media/route");
    const rp = store("rpjobs", "CREATE TABLE IF NOT EXISTS rp (id TEXT PRIMARY KEY, wallet TEXT NOT NULL, model TEXT NOT NULL, free INTEGER NOT NULL, most REAL NOT NULL, charged REAL, at INTEGER NOT NULL);")!;
    const now = Date.now();
    for (const [id, ref] of [["j1", "rp|m|ok"], ["j2", "rp|m|bad"]] as const) {
      mediaDb()!.prepare("INSERT INTO jobs (id, chat, who, kind, at) VALUES (?, ?, 'w', 'image', ?)").run(id, ref, now);
      rp.prepare("INSERT INTO rp (id, wallet, model, free, most, charged, at) VALUES (?, '0xabc', 'm', 0, 0.01, NULL, ?)").run(id, now);
    }
    await route.GET(new Request("http://127.0.0.1/api/media")); // starts the sweep, as the first visit would
    for (let i = 0; i < 2; i++) {
      await vi.advanceTimersByTimeAsync(30_000);
      await new Promise((r) => setTimeout(r, 50));
    }
    const job = (id: string) => mediaDb()!.prepare("SELECT file FROM jobs WHERE id = ?").get(id) as { file: string | null };
    const row = (id: string) => rp.prepare("SELECT charged FROM rp WHERE id = ?").get(id) as { charged: number | null };
    expect(job("j1").file).toBe("https://x/file.png");
    expect(charged).toEqual([{ wallet: "0xabc", usd: 0.004 * 1.15 }]); // what the provider charged plus the markup, once
    expect(row("j2").charged).toBe(0);
    expect(job("j2").file).toBeNull();
    vi.useRealTimers();
  }, 30_000);
});
