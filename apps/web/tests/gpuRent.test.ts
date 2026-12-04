import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

// the fake provider (tests/fixtures/gpuFake.mjs) keeps its state here; the test drives it
type M = { id: string; name: string; running: boolean; hourly: number };
const F = ((globalThis as unknown as { __gpuFake?: unknown }).__gpuFake ??= {
  machines: new Map<string, M>(),
  stopped: [] as string[],
  price: 0.59,
  seq: 0,
  notebookUp: false,
  failCreate: null as string | null,
  hold: null as Promise<void> | null,
}) as { machines: Map<string, M>; stopped: string[]; price: number; seq: number; notebookUp: boolean; failCreate: string | null; hold: Promise<void> | null };

let G: typeof import("../lib/gpuRent");
// the provider's price list as the paid list reads it: two cheap cards, one over the cap, one too small
(globalThis as unknown as { __corbelCompute?: unknown }).__corbelCompute = {
  models: null,
  busy: new Set(),
  gpus: {
    at: Date.now() + 86_400_000,
    rows: [
      { id: "NVIDIA GeForce RTX 4090", name: "RTX 4090", vram: 24, secure: 0.69, community: 0.34, lowest: 0.34 },
      { id: "NVIDIA A40", name: "A40", vram: 48, secure: 0.44, community: 0.35, lowest: 0.35 },
      { id: "NVIDIA H100 80GB HBM3", name: "H100 SXM", vram: 80, secure: 2.69, community: 2.39, lowest: 2.39 },
      { id: "NVIDIA RTX A2000", name: "RTX A2000", vram: 6, secure: 0.12, community: 0.1, lowest: 0.1 },
    ],
  },
};
beforeAll(async () => {
  process.env.CORBEL_DB = join(mkdtempSync(join(tmpdir(), "gpu-")), "index.db");
  process.env.GPU_ADAPTER = resolve(__dirname, "fixtures/gpuFake.mjs");
  process.env.GPU_IMAGE = "test/image";
  process.env.GPU_GATE_URL = "https://gate.test";
  process.env.CREDITS_TREASURY = "0x00000000000000000000000000000000000000ee";
  // the wallets in these tests hold the Full tier (30 free minutes a day), as before tiers set the minutes
  process.env.TOP_WALLETS = ["a1", "b1", "c1", "d2", "e1", "f1"].map((x) => `0x${x.padStart(40, "0")}`).join(",");
  G = await import("../lib/gpuRent");
});
beforeEach(() => {
  F.price = 0.59;
  F.failCreate = null;
  F.hold = null;
  delete process.env.GPU_PAUSED;
  delete process.env.GPU_BLOCKED;
});

const A = "0x00000000000000000000000000000000000000a1";
const ours = () => [...F.machines.values()].filter((m) => m.name.startsWith("corbel-gpu-"));

describe("free GPU time", () => {
  it("stops a machine of ours the record does not know, on the first sweep", async () => {
    F.machines.set("orphan", { id: "orphan", name: "corbel-gpu-lost", running: true, hourly: 0.5 });
    F.machines.set("other", { id: "other", name: "someone-else", running: true, hourly: 0.5 });
    await G.sweepGpus();
    expect(F.stopped).toContain("orphan");
    expect(F.stopped).not.toContain("other");
  });

  it("starts nothing until the rules are accepted", async () => {
    expect(await G.startGpu(A, "a40")).toMatch(/Accept the rules/);
    expect(G.bookGpu(A, "a40", Date.now() + 3600_000)).toMatch(/Accept the rules/);
    expect(ours()).toHaveLength(0);
  });

  it("starts a machine, shows the gate link only once the notebook answers, and refuses a second one", async () => {
    expect(await G.startGpu(A, "a40", true)).toBeNull();
    let s = G.gpuState(A);
    expect(s.active?.status).toBe("starting");
    expect(s.active?.access).toBeNull();
    expect(s.active?.password.length).toBeGreaterThan(8);
    expect(s.last?.steps.some((x) => x.step.startsWith("Rules accepted"))).toBe(true);
    const m = ours()[0]!;
    m.running = true;
    // the provider says running but the notebook does not answer yet: no link
    F.notebookUp = false;
    await G.sweepGpus();
    expect(G.gpuState(A).active?.status).toBe("starting");
    expect(G.gpuState(A).active?.access).toBeNull();
    F.notebookUp = true;
    await G.sweepGpus();
    s = G.gpuState(A);
    expect(s.active?.status).toBe("running");
    expect(s.active?.access).toMatch(/^https:\/\/gate\.test\/r\/[\w-]+\/$/);
    expect(JSON.stringify(s)).not.toMatch(/\bm\d+\b/);
    const token = s.active!.access!.split("/r/")[1]!.replace("/", "");
    expect(G.podForToken(token)?.pod).toBe(m.id);
    expect(await G.startGpu(A, "4090", true)).toMatch(/already have a machine/);
  });

  it("stops on request and the link stops working", async () => {
    const token = G.gpuState(A).active!.access!.split("/r/")[1]!.replace("/", "");
    expect(await G.stopGpu(A)).toBeNull();
    expect(G.gpuState(A).active).toBeNull();
    expect(G.podForToken(token)).toBeNull();
    expect(ours()).toHaveLength(0);
  });

  it("a stop that comes while the machine is still being made never leaves it running", async () => {
    const B = "0x00000000000000000000000000000000000000b1";
    let release!: () => void;
    F.hold = new Promise<void>((r) => (release = r));
    const starting = G.startGpu(B, "a40", true);
    await new Promise((r) => setTimeout(r, 20));
    expect(await G.stopGpu(B)).toBeNull();
    release();
    expect(await starting).toBeNull();
    expect(ours()).toHaveLength(0);
  });

  it("a machine made although the answer was lost is found and stopped", async () => {
    const C = "0x00000000000000000000000000000000000000c1";
    F.failCreate = "lost-answer";
    expect(await G.startGpu(C, "a40", true)).toMatch(/No machine of that kind/);
    expect(ours()).toHaveLength(0);
  });

  it("refuses a machine that quotes more than the cap, and stops it", async () => {
    F.price = 2.5;
    const D = "0x00000000000000000000000000000000000000d2";
    expect(await G.startGpu(D, "a40", true)).toMatch(/costs more/);
    expect(G.gpuState(D).active).toBeNull();
    expect(ours()).toHaveLength(0);
  });

  it("limits starts a day, refuses blocked wallets, and the pause stops what runs", async () => {
    const E = "0x00000000000000000000000000000000000000e1";
    process.env.GPU_BLOCKED = `0xabc,${E.toUpperCase()}`;
    expect(await G.startGpu(E, "a40", true)).toMatch(/can no longer use/);
    delete process.env.GPU_BLOCKED;
    const H = "0x00000000000000000000000000000000000000f1";
    for (let i = 0; i < 3; i++) {
      expect(await G.startGpu(H, "a40", true)).toBeNull();
      expect(await G.stopGpu(H)).toBeNull();
    }
    expect(await G.startGpu(H, "a40", true)).toMatch(/starts/);
    expect(await G.startGpu(E, "a40", true)).toBeNull();
    process.env.GPU_PAUSED = "1";
    expect(G.gpuOpen()).toBe(false);
    await G.sweepGpus();
    expect(G.gpuState(E).active).toBeNull();
    expect(ours()).toHaveLength(0);
  });

  it("paid time: reserves from Credits, charges only the minutes used, gives back the rest; a failed start gives all back", async () => {
    const P = "0x00000000000000000000000000000000000000d9";
    const Cr = await import("../lib/credits");
    Cr.balance(P);
    const { store } = await import("../lib/store");
    store("credits", "")!.prepare("INSERT INTO deposits (tx, wallet, usd, block, at) VALUES (?, ?, ?, ?, ?)").run("tx-paid", P, 5, 1, Date.now());
    expect(await G.startGpu(P, "a40", true, "code", { minutes: 600 })).toMatch(/times listed/);
    expect(await G.startGpu(P, "a40", true, "code", { minutes: 60 })).toBeNull();
    const reserved = 5 - Cr.balance(P).balance;
    expect(reserved).toBeCloseTo(0.81, 2); // 0.70/h cap + 15% (the markup without a tier since 2026-12-01)
    const m = ours().find((x) => !F.stopped.includes(x.id))!;
    m.running = true;
    F.notebookUp = true;
    await G.sweepGpus();
    expect(G.gpuState(P).active?.status).toBe("running");
    expect(await G.stopGpu(P)).toBeNull();
    // stopped within seconds of ready: next to nothing charged, the reserve is back
    expect(Cr.balance(P).balance).toBeGreaterThan(4.99);
    F.failCreate = "lost-answer";
    expect(await G.startGpu(P, "a40", true, "code", { minutes: 60 })).toMatch(/No machine/);
    expect(Cr.balance(P).balance).toBeGreaterThan(4.99);
  });

  it("paid time needs the balance first", async () => {
    const Q = "0x00000000000000000000000000000000000000da";
    expect(await G.startGpu(Q, "a40", true, "code", { minutes: 60 })).toMatch(/Top up/);
  });

  it("refuses unknown GPUs and keeps the day's budget", async () => {
    expect(await G.startGpu(A, "h100", true)).toMatch(/Pick one/);
    expect(G.gpuState(null).budgetLeft).toBeLessThanOrEqual(3);
  });

  it("paid list: every card up to the cap, none dearer or too small; priorities pick the cloud and the order", async () => {
    const W = "0x00000000000000000000000000000000000000db";
    let s = G.gpuState(W);
    expect(s.paid.choices.map((c) => c.label.split(" · ")[0])).toEqual(["RTX 4090", "A40"]); // price first: 0.34 then 0.35
    expect(s.paid.choices.every((c) => c.cloud === "COMMUNITY")).toBe(true);
    G.setPriorities(W, ["safety", "speed", "price"]);
    s = G.gpuState(W);
    expect(s.paid.priorities).toEqual(["safety", "speed", "price"]);
    expect(s.paid.choices.every((c) => c.cloud === "SECURE")).toBe(true);
    expect(s.paid.choices[0]!.label).toMatch(/4090/); // faster first
    expect(await G.startGpu(W, "NVIDIA H100 80GB HBM3", true, "code", { minutes: 60 })).toMatch(/Pick one/);
  });

  it("paid auto start tries the wallet's cards in order until one is free; a hosted model needs a Hugging Face id", async () => {
    const W = "0x00000000000000000000000000000000000000dc";
    const { store } = await import("../lib/store");
    (await import("../lib/credits")).balance(W);
    store("credits", "")!.prepare("INSERT INTO deposits (tx, wallet, usd, block, at) VALUES (?, ?, ?, ?, ?)").run("tx-auto", W, 5, 1, Date.now());
    const FF = F as unknown as { full?: string[]; lastCreate?: { gpu: string; cloud: string; model?: string; app: string } };
    F.price = 0.3;
    expect(await G.startGpu(W, "auto", true, "model", { minutes: 60 }, { model: "not a model" })).toMatch(/Hugging Face/);
    expect(await G.startGpu(W, "auto", true, "model", { minutes: 600 }, { model: "Qwen/Qwen3-8B" })).toMatch(/times listed/);
    FF.full = ["NVIDIA GeForce RTX 4090"];
    expect(await G.startGpu(W, "auto", true, "model", { minutes: 60 }, { model: "Qwen/Qwen3-8B" })).toBeNull();
    expect(FF.lastCreate).toMatchObject({ gpu: "NVIDIA A40", cloud: "COMMUNITY", model: "Qwen/Qwen3-8B", app: "model" });
    FF.full = [];
    const m = ours().find((x) => !F.stopped.includes(x.id))!;
    m.running = true;
    F.notebookUp = true;
    await G.sweepGpus();
    const st = G.gpuState(W);
    expect(st.active?.status).toBe("running");
    expect(st.endpoint?.url).toMatch(/^https:\/\/gate\.test\/m\/[\w-]+\/v1$/);
    expect(await G.stopGpu(W)).toBeNull();
  });

  it("free time is not open to hosted models", async () => {
    expect(await G.startGpu(A, "a40", true, "model")).toMatch(/programs listed/);
  });

  it("stops a machine nobody has had open for the idle time, and does not charge the rest", async () => {
    const W = "0x00000000000000000000000000000000000000dd";
    const { store } = await import("../lib/store");
    (await import("../lib/credits")).balance(W);
    store("credits", "")!.prepare("INSERT INTO deposits (tx, wallet, usd, block, at) VALUES (?, ?, ?, ?, ?)").run("tx-idle", W, 5, 1, Date.now());
    F.price = 0.3;
    expect(await G.startGpu(W, "auto", true, "code", { minutes: 60 })).toBeNull();
    const m = ours().find((x) => !F.stopped.includes(x.id))!;
    m.running = true;
    F.notebookUp = true;
    await G.sweepGpus();
    expect(G.gpuState(W).active?.status).toBe("running");
    // the machine became ready 25 minutes ago and nobody opened the link since
    store("gpu", "")!.prepare("UPDATE rentals SET started = started - 25 * 60000, ends = ends - 25 * 60000 WHERE owner = ? AND stopped IS NULL").run(W);
    await G.sweepGpus();
    expect(G.gpuState(W).active).toBeNull();
    expect(G.gpuState(W).last?.steps.some((x) => /Nobody on the link/.test(x.step))).toBe(true);
    // a link used a minute ago keeps the next machine running
    expect(await G.startGpu(W, "auto", true, "code", { minutes: 60 })).toBeNull();
    const m2 = ours().find((x) => !F.stopped.includes(x.id))!;
    m2.running = true;
    await G.sweepGpus();
    const tok = (store("gpu", "")!.prepare("SELECT token FROM rentals WHERE owner = ? AND stopped IS NULL").get(W) as { token: string }).token;
    store("gpu", "")!.prepare("UPDATE rentals SET started = started - 25 * 60000, ends = ends - 25 * 60000 WHERE owner = ? AND stopped IS NULL").run(W);
    store("gpuseen/seen", "CREATE TABLE IF NOT EXISTS seen (token TEXT PRIMARY KEY, at INTEGER NOT NULL);")!.prepare("INSERT OR REPLACE INTO seen (token, at) VALUES (?, ?)").run(tok, Date.now() - 60_000);
    await G.sweepGpus();
    expect(G.gpuState(W).active?.status).toBe("running");
    await G.stopGpu(W);
  });
});
