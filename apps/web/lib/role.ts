/**
 * Which part of the work this process does (CORBEL_ROLE):
 * - "all" (default, unset): everything in one process, as before.
 * - "worker": the background work (chain scans, keepers, bots, sweeps). It writes its results to disk
 *   (lib/snapshot, lib/store) and serves only its own warm-up calls.
 * - "web": answers visitors. It never starts a background scan; shared tables come from the worker's snapshots on
 *   disk, so a heavy scan can never take the site down with it. Two web processes can stand behind one front, one
 *   taking over when the other stops.
 */
export type Role = "all" | "web" | "worker";

export function role(): Role {
  const r = (process.env.CORBEL_ROLE ?? "").trim().toLowerCase();
  return r === "web" || r === "worker" ? r : "all";
}

/** True when this process runs background jobs (worker or the single all-in-one process). */
export const runsJobs = () => role() !== "web";

/** True when this process only reads what the worker wrote. */
export const follows = () => role() === "web";

/**
 * Background refresh interval with a floor (BG_MIN_MS, default 10 minutes). Owner, 2 Dec 2026: while the chain nodes
 * give us about one read a second, every background table refreshes at most every 10 minutes; the visitor alerts
 * (watch sweeps, loan alerts) keep their own pace. With a paid node set BG_MIN_MS=0 and the original intervals return.
 */
export function bgEvery(ms: number): number {
  const floor = Number(process.env.BG_MIN_MS ?? 600_000);
  return Math.max(ms, Number.isFinite(floor) ? floor : 600_000);
}
