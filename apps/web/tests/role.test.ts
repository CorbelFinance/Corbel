import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const dir = mkdtempSync(join(tmpdir(), "corbel-role-"));
process.env.CORBEL_DB = join(dir, "x.db");

describe("process roles", () => {
  afterEach(() => {
    delete process.env.CORBEL_ROLE;
  });

  it("defaults to one process that does everything", async () => {
    const { role, runsJobs, follows } = await import("@/lib/role");
    expect(role()).toBe("all");
    expect(runsJobs()).toBe(true);
    expect(follows()).toBe(false);
  });

  it("a web process runs no jobs and follows the worker", async () => {
    process.env.CORBEL_ROLE = "web";
    const { runsJobs, follows } = await import("@/lib/role");
    expect(runsJobs()).toBe(false);
    expect(follows()).toBe(true);
    process.env.CORBEL_ROLE = "worker";
    expect(runsJobs()).toBe(true);
    expect(follows()).toBe(false);
    process.env.CORBEL_ROLE = "nonsense";
    expect(runsJobs()).toBe(true);
  });

  it("followSnap reads a snapshot once per change", async () => {
    const { keepSnap, followSnap } = await import("@/lib/snapshot");
    expect(followSnap("t1")).toBeNull();
    keepSnap("t1", { at: 1, v: "a" });
    expect(followSnap<{ at: number; v: string }>("t1")?.v).toBe("a");
    expect(followSnap("t1")).toBeNull();
    keepSnap("t1", { at: 2, v: "b" });
    // the same second on some file systems: move the time on so the change is seen
    const f = join(dir, "snapshots", "t1.json");
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    expect(followSnap<{ at: number; v: string }>("t1")?.v).toBe("b");
  });
});
