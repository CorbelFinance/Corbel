/**
 * Free GPU time by tier (Plus, Full, Core). The machine comes from lib/gpuProvider (GPU_ADAPTER); the holder gets a link
 * (GPU_GATE_URL/r/<token>/) and a password.
 *
 * Rules (GPU_FREE in config): from the Plus tier, one machine per wallet, the tier's gpuMinutes a day per wallet, all
 * holders together at most GPU_FREE.budgetUsdDay a day (counted at the hour price of each machine), GPU_FREE.maxAtOnce
 * machines at once. Every machine has an end time; a sweep every 30 s stops what is due, and at start-up it stops any of
 * our machines the record does not know (a crash can never leave one running).
 */
import { createHash, randomBytes } from "node:crypto";
import { runsJobs } from "@/lib/role";
import { GPU_FREE, GPU_GUARD, GPU_MODEL, GPU_PAID, type GpuPriority } from "@corbel/config";
import { getClient } from "@corbel/data/chain";
import { gpuProvider, type GpuMachine } from "./gpuProvider";
import { balance as creditBalance, charge, creditsOpen, settle } from "./credits";
import { store } from "./store";
import { tierOf } from "./tiers";
import { markupOf } from "./markup";
import { normPriorities, paidChoice, paidChoices, type PaidChoice } from "./gpuCatalog";

/** Free GPU minutes a day for this wallet, by its tier (Plus 10, Full 30, Core 60; none below). */
export const freeMinutes = (owner: string) => tierOf(owner)?.gpuMinutes ?? 0;

const PREFIX = "corbel-gpu-";
/** The machine image (server env only: it would name the provider). Without it no machine starts. */
const IMAGE = () => process.env.GPU_IMAGE ?? "";

let migrated = false;
const db = () => {
  const d = openDb();
  // the app column came after the first rentals: added once, an older row is a notebook rental
  if (d && !migrated) {
    migrated = true;
    for (const sql of [
      "ALTER TABLE rentals ADD COLUMN app TEXT NOT NULL DEFAULT 'code'",
      "ALTER TABLE bookings ADD COLUMN app TEXT NOT NULL DEFAULT 'code'",
      // paid rentals: what was reserved from Credits at the start; the unused part goes back when it stops
      "ALTER TABLE rentals ADD COLUMN paid INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE rentals ADD COLUMN reserve REAL NOT NULL DEFAULT 0",
      // the card's label and cloud for paid rentals from the full list, and the model a "model" rental serves
      "ALTER TABLE rentals ADD COLUMN label TEXT",
      "ALTER TABLE rentals ADD COLUMN cloud TEXT",
      "ALTER TABLE rentals ADD COLUMN model TEXT",
      // abuse guard: when the GPU was first seen near full load with nobody on the link
      "ALTER TABLE rentals ADD COLUMN busy_since INTEGER",
      "CREATE TABLE IF NOT EXISTS prefs (owner TEXT PRIMARY KEY, priorities TEXT NOT NULL, at INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS blocks (owner TEXT PRIMARY KEY, at INTEGER NOT NULL, why TEXT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS strikes (owner TEXT NOT NULL, rental TEXT NOT NULL, at INTEGER NOT NULL, why TEXT NOT NULL)",
    ])
      try {
        d.exec(sql);
      } catch {
        /* already there */
      }
  }
  return d;
};
const openDb = () =>
  store(
    "gpu",
    `CREATE TABLE IF NOT EXISTS rentals (id TEXT PRIMARY KEY, owner TEXT NOT NULL, gpu TEXT NOT NULL, pod TEXT, hourly REAL NOT NULL,
       started INTEGER NOT NULL, ends INTEGER NOT NULL, stopped INTEGER, status TEXT NOT NULL, token TEXT NOT NULL, pass TEXT NOT NULL, day TEXT NOT NULL);
     CREATE INDEX IF NOT EXISTS rentals_owner ON rentals (owner, day);
     CREATE TABLE IF NOT EXISTS rental_events (rental TEXT NOT NULL, at INTEGER NOT NULL, step TEXT NOT NULL, block INTEGER);
     CREATE INDEX IF NOT EXISTS rental_events_r ON rental_events (rental, at);
     CREATE TABLE IF NOT EXISTS bookings (owner TEXT PRIMARY KEY, gpu TEXT NOT NULL, at INTEGER NOT NULL, made INTEGER NOT NULL, status TEXT NOT NULL, note TEXT);`,
  );
/** Host a model: paid only, one Hugging Face model behind a private address with a key. */
const MODEL_APP = { id: "model", label: "Host a model", app: "vLLM", line: "A Hugging Face model as a private API (OpenAI format). It stops after 15 quiet minutes." } as const;
const APPS = [...GPU_FREE.apps, MODEL_APP] as const;
const appOf = (id: string | undefined) => APPS.find((a) => a.id === id) ?? GPU_FREE.apps[0]!;
/** A Hugging Face model id: owner/name. */
const HF = /^[A-Za-z0-9][\w.-]{0,95}\/[\w.-]{1,95}$/;

// ---------------------------------------------------------------- the rental's own log (a receipt with chain blocks)

/** One step of a rental, stamped with the chain's latest block so the receipt can be checked against the chain. */
async function note(rental: string, step: string) {
  let block: number | null = null;
  try {
    const c = getClient(process.env.RPC_URL);
    if (c) block = Number(await c.getBlockNumber());
  } catch {
    /* the step is kept without a block */
  }
  db()?.prepare("INSERT INTO rental_events (rental, at, step, block) VALUES (?, ?, ?, ?)").run(rental, Date.now(), step, block);
}
const eventsOf = (rental: string) => (db()?.prepare("SELECT at, step, block FROM rental_events WHERE rental = ? ORDER BY at").all(rental) ?? []) as { at: number; step: string; block: number | null }[];

type Row = { id: string; owner: string; gpu: string; app?: string; paid?: number; reserve?: number; label?: string | null; cloud?: string | null; model?: string | null; busy_since?: number | null; pod: string | null; hourly: number; started: number; ends: number; stopped: number | null; status: string; token: string; pass: string; day: string };
const today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
/** Set up on this server: a provider module and a machine image. */
const configured = () => !!(process.env.GPU_ADAPTER && process.env.GPU_IMAGE);
/** GPU_PAUSED=1: nothing new starts and the sweep stops what runs (the switch for abuse or a provider problem). */
const paused = () => process.env.GPU_PAUSED === "1";
export const gpuOpen = () => configured() && !paused();
/** Wallets that broke the rules (GPU_BLOCKED, comma separated): they get no more machines. */
const blocked = (o: string) =>
  (process.env.GPU_BLOCKED ?? "")
    .toLowerCase()
    .split(",")
    .map((x) => x.trim())
    .includes(o) || !!db()?.prepare("SELECT 1 FROM blocks WHERE owner = ?").get(o);

/** The wallet's rental priorities, most important first. */
export function prioritiesOf(owner: string | null): GpuPriority[] {
  const r = owner ? (db()?.prepare("SELECT priorities FROM prefs WHERE owner = ?").get(owner.toLowerCase()) as { priorities: string } | undefined) : undefined;
  return normPriorities(r?.priorities ?? "");
}
export function setPriorities(owner: string, order: unknown): GpuPriority[] {
  const p = normPriorities(order);
  db()?.prepare("INSERT OR REPLACE INTO prefs (owner, priorities, at) VALUES (?, ?, ?)").run(owner.toLowerCase(), p.join(","), Date.now());
  return p;
}

async function provider() {
  const p = await gpuProvider();
  if (!p) throw new Error("no provider");
  return p;
}

/** The rules every holder accepts before a machine starts; each start records them on its receipt. */
export const GPU_RULES = [
  "No mining, no attacks, no scanning or spam, nothing illegal.",
  "One machine at a time; it stops itself when the time is up.",
  "Keep the link open while you work: a machine nobody has open for 20 minutes stops by itself. Mining and headless jobs are not allowed.",
  "Every start is recorded against your wallet. A GPU kept near full load while nobody uses it is stopped as mining, and the wallet loses GPU access.",
] as const;

// ---------------------------------------------------------------- the record

const usedMinutes = (owner: string, day = today()) =>
  ((db()?.prepare("SELECT COALESCE(SUM((COALESCE(stopped, MIN(ends, ?)) - started) / 60000.0), 0) AS m FROM rentals WHERE owner = ? AND day = ? AND paid = 0").get(Date.now(), owner, day) as { m: number } | undefined)?.m ?? 0);
const spentToday = () =>
  ((db()?.prepare("SELECT COALESCE(SUM(hourly * (COALESCE(stopped, ends) - started) / 3600000.0), 0) AS s FROM rentals WHERE day = ? AND status != 'failed' AND paid = 0").get(today()) as { s: number } | undefined)?.s ?? 0);
const running = () => (db()?.prepare("SELECT * FROM rentals WHERE stopped IS NULL AND status != 'failed'").all() ?? []) as Row[];
const startsToday = (owner: string) =>
  ((db()?.prepare("SELECT COUNT(*) AS n FROM rentals WHERE owner = ? AND day = ? AND status != 'failed' AND paid = 0").get(owner, today()) as { n: number } | undefined)?.n ?? 0);
const activeOf = (owner: string) => (db()?.prepare("SELECT * FROM rentals WHERE owner = ? AND stopped IS NULL AND status != 'failed' ORDER BY started DESC LIMIT 1").get(owner) as Row | undefined) ?? null;

const gate = (token: string) => (process.env.GPU_GATE_URL ? `${process.env.GPU_GATE_URL.replace(/\/$/, "")}/r/${token}/` : null);

export type GpuState = {
  open: boolean;
  choices: { id: string; label: string; vram: number; line: string }[];
  apps: { id: string; label: string; app: string; line: string }[];
  soon: { id: string; label: string; vram: number; line: string }[];
  minutesPerDay: number;
  minutesLeft: number | null;
  budgetLeft: number;
  busy: boolean;
  active: { id: string; gpu: string; app: string; started: number; ends: number; status: string; access: string | null; password: string; paid: boolean } | null;
  /** the wallet's latest rental today with its steps (running or finished), for the receipt */
  last: { id: string; gpu: string; started: number; stopped: number | null; status: string; steps: { at: number; step: string; block: number | null }[] } | null;
  booking: { gpu: string; at: number; status: string; note: string | null } | null;
  /** paid time from Credits: open or not, the wallet's balance, the times to pick and the price per hour of each GPU */
  paid: {
    open: boolean;
    balance: number | null;
    minutes: readonly number[];
    hourly: Record<string, number>;
    /** every card open to rent from Credits, in the wallet's priority order, with its price including the markup */
    choices: { id: string; label: string; vram: number; hourly: number; cloud: "SECURE" | "COMMUNITY"; line: string; stock: string | null }[];
    priorities: GpuPriority[];
    cap: number;
    apps: { id: string; label: string; app: string; line: string }[];
  };
  /** the model a running "model" machine serves and its address (OpenAI format, the password is the key) */
  endpoint: { model: string; url: string | null } | null;
};

export function gpuState(owner: string | null): GpuState {
  const o = owner?.toLowerCase() ?? null;
  const a = o ? activeOf(o) : null;
  return {
    open: gpuOpen(),
    choices: GPU_FREE.choices.map((c) => ({ id: c.id, label: c.label, vram: c.vram, line: c.line })),
    apps: GPU_FREE.apps.map((a) => ({ ...a })),
    soon: GPU_FREE.soon.map((c) => ({ ...c })),
    minutesPerDay: o ? freeMinutes(o) : GPU_FREE.minutesPerDay,
    minutesLeft: o ? Math.max(0, Math.floor(freeMinutes(o) - usedMinutes(o))) : null,
    budgetLeft: Math.max(0, Math.round((GPU_FREE.budgetUsdDay - spentToday()) * 100) / 100),
    busy: running().filter((r) => !r.paid).length >= GPU_FREE.maxAtOnce,
    active: a ? { id: a.id, gpu: a.label ?? GPU_FREE.choices.find((c) => c.id === a.gpu)?.label ?? a.gpu, app: appOf(a.app).label, started: a.started, ends: a.ends, status: a.status, access: a.status === "running" ? gate(a.token) : null, password: a.pass, paid: !!a.paid } : null,
    last: o ? lastOf(o) : null,
    booking: o ? bookingOf(o) : null,
    paid: {
      open: gpuOpen() && creditsOpen(),
      balance: o && creditsOpen() ? creditBalance(o).balance : null,
      minutes: GPU_PAID.minutes,
      hourly: Object.fromEntries(GPU_FREE.choices.map((c) => [c.id, Math.round(c.maxHourly * (1 + markupOf(o)) * 100) / 100])),
      choices: paidChoices(prioritiesOf(o)).map((c) => ({ id: c.id, label: c.label, vram: c.vram, hourly: Math.round(c.maxHourly * (1 + markupOf(o)) * 100) / 100, cloud: c.cloud, line: c.line, stock: c.stock })),
      priorities: prioritiesOf(o),
      cap: GPU_PAID.capHourly,
      apps: APPS.map((x) => ({ ...x })),
    },
    endpoint: a && a.app === "model" && a.model ? { model: a.model, url: a.status === "running" && process.env.GPU_GATE_URL ? `${process.env.GPU_GATE_URL.replace(/\/$/, "")}/m/${a.token}/v1` : null } : null,
  };
}

const label = (gpu: string, own?: string | null) => own ?? GPU_FREE.choices.find((c) => c.id === gpu)?.label ?? gpu;
function lastOf(owner: string): GpuState["last"] {
  const r = db()?.prepare("SELECT * FROM rentals WHERE owner = ? ORDER BY started DESC LIMIT 1").get(owner) as Row | undefined;
  if (!r || Date.now() - r.started > 86_400_000) return null;
  return { id: rentalTag(r.id), gpu: label(r.gpu, r.label), started: r.started, stopped: r.stopped, status: r.status, steps: eventsOf(r.id) };
}
function bookingOf(owner: string): GpuState["booking"] {
  const b = db()?.prepare("SELECT gpu, at, status, note FROM bookings WHERE owner = ?").get(owner) as { gpu: string; at: number; status: string; note: string | null } | undefined;
  if (!b || (b.status !== "booked" && Date.now() - b.at > 6 * 3600_000)) return null;
  return { gpu: label(b.gpu), at: b.at, status: b.status, note: b.note };
}

/** What anyone may see: how busy the free machines are right now and today. No wallets, no provider. */
export function gpuPublic() {
  const d = db();
  const day = today();
  const runningNow = running();
  const todayRows = (d?.prepare("SELECT started, stopped, ends, status FROM rentals WHERE day = ?").all(day) ?? []) as { started: number; stopped: number | null; ends: number; status: string }[];
  const served = todayRows.filter((r) => r.status !== "failed").reduce((s, r) => s + Math.max(0, (Math.min(r.stopped ?? Date.now(), r.ends) - r.started) / 60_000), 0);
  const booked = ((d?.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status = 'booked'").get() as { n: number } | undefined)?.n ?? 0);
  return {
    open: gpuOpen(),
    at: Date.now(),
    running: runningNow.filter((r) => r.status === "running").length,
    starting: runningNow.filter((r) => r.status === "starting").length,
    maxAtOnce: GPU_FREE.maxAtOnce,
    rentalsToday: todayRows.filter((r) => r.status !== "failed").length,
    minutesToday: Math.round(served),
    budgetUsedPct: Math.min(100, Math.round((spentToday() / GPU_FREE.budgetUsdDay) * 100)),
    booked,
    minutesPerDay: GPU_FREE.minutesPerDay,
    choices: GPU_FREE.choices.map((c) => ({ id: c.id, label: c.label, vram: c.vram, line: c.line, inUse: runningNow.filter((r) => r.gpu === c.id).length })),
    soon: GPU_FREE.soon.map((c) => ({ ...c })),
  };
}

// ---------------------------------------------------------------- bookings: the machine starts itself at the hour picked

/** Books one start for this wallet within the next 24 h. The holder level is checked again when it starts. */
export function bookGpu(owner: string, gpuId: string, at: number, agreed = false, app = "code"): string | null {
  const o = owner.toLowerCase();
  if (!gpuOpen()) return "GPUs are not open right now.";
  if (!agreed) return "Accept the rules first.";
  if (blocked(o)) return "This wallet can no longer use free GPU time.";
  if (!GPU_FREE.choices.some((c) => c.id === gpuId)) return "Pick one of the GPUs listed.";
  const now = Date.now();
  if (!Number.isFinite(at) || at < now + 60_000 || at > now + 24 * 3600_000) return "Pick a time from a minute to 24 hours from now.";
  if (!GPU_FREE.apps.some((a) => a.id === app)) return "Pick one of the programs listed.";
  db()?.prepare("INSERT OR REPLACE INTO bookings (owner, gpu, at, made, status, note, app) VALUES (?, ?, ?, ?, 'booked', NULL, ?)").run(o, gpuId, Math.floor(at / 60_000) * 60_000, now, app);
  return null;
}
export function cancelBooking(owner: string): string | null {
  const r = db()?.prepare("DELETE FROM bookings WHERE owner = ? AND status = 'booked'").run(owner.toLowerCase());
  return r && Number(r.changes) > 0 ? null : "No booking to cancel.";
}
let isFullHolder: (owner: string) => boolean = () => false;
/** The route hands in its holder check so this module does not depend on the token reader. */
export function setHolderCheck(f: (owner: string) => boolean) {
  isFullHolder = f;
}
async function startBookings() {
  const due = (db()?.prepare("SELECT owner, gpu, app FROM bookings WHERE status = 'booked' AND at <= ?").all(Date.now()) ?? []) as { owner: string; gpu: string; app: string }[];
  for (const b of due) {
    // the rules were accepted when the start was booked
    const e = !isFullHolder(b.owner) ? "Not a Full holder at the booked time." : await startGpu(b.owner, b.gpu, true, b.app);
    db()?.prepare("UPDATE bookings SET status = ?, note = ? WHERE owner = ?").run(e ? "missed" : "started", e, b.owner);
  }
}

/** A card to start: from the free list (holders' time) or from the full paid list. */
type Card = { id: string; gpu: string; label: string; maxHourly: number; cloud: "SECURE" | "COMMUNITY" };
const freeCard = (id: string): Card | null => {
  const c = GPU_FREE.choices.find((x) => x.id === id);
  return c ? { id: c.id, gpu: c.gpu, label: c.label, maxHourly: c.maxHourly, cloud: "SECURE" } : null;
};
const paidCard = (c: PaidChoice): Card => ({ id: c.id, gpu: c.gpu, label: c.label, maxHourly: c.maxHourly, cloud: c.cloud });

/**
 * Starts a machine for this wallet. Returns an error to show, or null. The caller checks the holder level.
 * Paid time may name any card from the paid list, or "auto": the wallet's priorities order the list and the first card
 * the provider has free starts. opts.model: the Hugging Face model a "model" machine serves.
 */
export async function startGpu(owner: string, gpuId: string, agreed = false, appId = "code", paid: { minutes: number } | null = null, opts: { model?: string } = {}): Promise<string | null> {
  const o = owner.toLowerCase();
  if (!gpuOpen()) return "GPUs are not open right now.";
  if (!agreed) return "Accept the rules first.";
  if (blocked(o)) return "This wallet can no longer use GPUs.";
  const app = (paid ? APPS : GPU_FREE.apps).find((x) => x.id === appId);
  if (!app) return "Pick one of the programs listed.";
  const model = app.id === "model" ? (opts.model ?? "").trim() : "";
  if (app.id === "model" && !HF.test(model)) return "Name the model as it is on Hugging Face, like Qwen/Qwen3-8B.";
  if (activeOf(o)) return "You already have a machine running. Stop it first.";

  // the cards to try, in order: one named card, or the wallet's whole ordered list for "auto"
  let cards: Card[];
  if (paid) {
    const order = prioritiesOf(o);
    if (gpuId === "auto") cards = paidChoices(order).slice(0, 4).map(paidCard);
    else {
      const pc = paidChoice(gpuId, order);
      const fc = freeCard(gpuId);
      cards = pc ? [paidCard(pc)] : fc ? [fc] : [];
    }
    if (!cards.length) return `Pick one of the GPUs listed (up to $${GPU_PAID.capHourly} an hour).`;
  } else {
    const fc = freeCard(gpuId);
    if (!fc) return "Pick one of the GPUs listed.";
    cards = [fc];
  }
  const top = Math.max(...cards.map((c) => c.maxHourly));

  let left: number;
  let reserve = 0;
  if (paid) {
    // paid from Credits: the chosen time at the most the dearest card tried may cost, plus the markup, is reserved now
    if (!creditsOpen()) return "Credits are not open right now.";
    if (!(GPU_PAID.minutes as readonly number[]).includes(paid.minutes)) return "Pick one of the times listed.";
    if (app.id === "model" && paid.minutes > GPU_MODEL.maxMinutes) return `A hosted model runs up to ${GPU_MODEL.maxMinutes} minutes at a time.`;
    if (running().filter((r) => r.paid).length >= GPU_PAID.maxAtOnce) return "All paid machines are in use. Try again in a few minutes.";
    left = paid.minutes;
    reserve = Math.round(top * (1 + markupOf(o)) * (left / 60) * 100) / 100;
    if (creditBalance(o).spendable < reserve) return `This needs $${reserve.toFixed(2)} of Credits. Top up first.`;
  } else {
    const c = cards[0]!;
    if (startsToday(o) >= GPU_FREE.startsPerDay) return `That was today's ${GPU_FREE.startsPerDay} starts. They come back at 00:00 UTC.`;
    const mine = freeMinutes(o);
    if (!mine) return "Free GPU time opens at the Plus tier.";
    left = mine - usedMinutes(o);
    if (left < 5) return `That was today's ${mine} minutes. They come back at 00:00 UTC.`;
    if (running().filter((r) => !r.paid).length >= GPU_FREE.maxAtOnce) return "All free machines are in use. Try again in a few minutes.";
    // the whole remaining time is reserved against the day's budget before anything starts
    const cost = (c.maxHourly * left) / 60;
    if (spentToday() + cost > GPU_FREE.budgetUsdDay) return "Today's free GPU time is used up. It comes back at 00:00 UTC.";
  }
  const id = randomBytes(8).toString("hex");
  const rref = `reserve ${id.slice(0, 8)}`, bref = `back ${id.slice(0, 8)}`;
  if (paid) {
    // take the reserve first and check what was really taken: another spend may have come in since the balance check
    const got = charge(o, "gpu", reserve, { ref: rref });
    if (got + 1e-9 < reserve) {
      settle(o, rref, 0, bref);
      return `This needs $${reserve.toFixed(2)} of Credits. Top up first.`;
    }
  }
  const token = randomBytes(18).toString("base64url");
  const pass = randomBytes(12).toString("base64url");
  const now = Date.now();
  const ends = now + Math.floor(left) * 60_000;
  const d = db();
  if (!d) return "GPUs are not open right now.";
  const first = cards[0]!;
  d.prepare("INSERT INTO rentals (id, owner, gpu, pod, hourly, started, ends, stopped, status, token, pass, day, app, paid, reserve, label, cloud, model) VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, 'starting', ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, o, first.id, first.maxHourly, now, ends, token, pass, today(now), app.id, paid ? 1 : 0, reserve, first.label, first.cloud, model || null);
  await note(id, `Requested: ${app.label}${model ? ` (${model})` : ""} on ${gpuId === "auto" ? "the best free GPU by your priorities" : `the ${first.label}`}, ${Math.floor(left)} minutes${paid ? `, $${reserve.toFixed(2)} reserved from Credits` : ""}`);
  await note(id, "Rules accepted: no mining, no attacks, nothing illegal");
  const name = `${PREFIX}${id}`;
  const p = await provider().catch(() => null);
  let dear = false;
  if (p) {
    for (const c of cards) {
      try {
        const pod = await p.create({ gpu: c.gpu, name, password: pass, image: IMAGE(), diskGb: GPU_FREE.diskGb, app: app.id, cloud: c.cloud, ...(model ? { model } : {}) });
        if (!pod?.id) throw new Error("no machine");
        if (pod.hourly && pod.hourly > c.maxHourly) {
          await p.stop(pod.id).catch(() => null);
          await note(id, `The ${c.label} came back dearer than its limit; refused, nothing charged`);
          dear = true;
          continue;
        }
        d.prepare("UPDATE rentals SET pod = ?, hourly = ?, gpu = ?, label = ?, cloud = ? WHERE id = ?").run(pod.id, pod.hourly ?? c.maxHourly, c.id, c.label, c.cloud, id);
        // stopped (by the holder, the clock or a pause) while the machine was being made: it goes at once, never left running
        const after = d.prepare("SELECT stopped FROM rentals WHERE id = ?").get(id) as { stopped: number | null } | undefined;
        if (after?.stopped != null) {
          await p.stop(pod.id).catch(() => null);
          return null;
        }
        await note(id, `Machine assigned: ${c.label}, ${c.cloud === "SECURE" ? "secure" : "community"} cloud, starting up`);
        return null;
      } catch {
        // the provider may have made it although its answer never came back: anything under this name goes
        await stopByName(name);
      }
    }
  }
  d.prepare("UPDATE rentals SET status = 'failed', stopped = ? WHERE id = ?").run(Date.now(), id);
  if (paid) settle(o, rref, 0, bref);
  await note(id, "No machine free of that kind; nothing was charged");
  if (dear && cards.length === 1) return "That GPU costs more than usual right now. Try another one.";
  return cards.length > 1 ? "None of your top GPUs is free right now. Try again in a few minutes." : "No machine of that kind is free right now. Try another or again in a few minutes.";
}

/** Stops this wallet's machine now. */
export async function stopGpu(owner: string): Promise<string | null> {
  const a = activeOf(owner.toLowerCase());
  if (!a) return "No machine is running.";
  await halt(a, "Stopped by you");
  return null;
}

async function stopByName(name: string) {
  try {
    const p = await provider();
    for (const m of await p.list()) if (m.name === name) await p.stop(m.id).catch(() => null);
  } catch {
    /* the regular sweep tries again */
  }
}

async function halt(r: Row, why: string) {
  const pod = r.pod;
  if (pod) await provider().then((p) => p.stop(pod)).catch(() => null);
  const at = Math.min(Date.now(), r.ends);
  const res = db()?.prepare("UPDATE rentals SET stopped = ?, status = 'stopped' WHERE id = ? AND stopped IS NULL").run(at, r.id);
  if (res && Number(res.changes) > 0) {
    await note(r.id, `${why}; the machine and its disk are gone`);
    // paid: the time from ready to stop at the machine's hourly price plus the markup; the rest of the reserve goes back
    if (r.paid && r.reserve) {
      const used = r.status === "running" ? Math.max(0, (at - r.started) / 3_600_000) * r.hourly * (1 + markupOf(r.owner)) : 0;
      const cost = Math.min(r.reserve, Math.round(used * 100) / 100);
      settle(r.owner, `reserve ${r.id.slice(0, 8)}`, cost, `back ${r.id.slice(0, 8)}`);
      await note(r.id, `Charged $${cost.toFixed(2)} for the time used; $${(r.reserve - cost).toFixed(2)} back to Credits`);
    }
  }
}

/** For the gate: the machine a link token opens, while it runs. */
export function podForToken(token: string): { pod: string; ends: number } | null {
  const r = db()?.prepare("SELECT pod, ends FROM rentals WHERE token = ? AND stopped IS NULL AND status = 'running'").get(token) as { pod: string | null; ends: number } | undefined;
  return r?.pod && r.ends > Date.now() ? { pod: r.pod, ends: r.ends } : null;
}

// ---------------------------------------------------------------- the guard

/**
 * When the gate last passed a request for this link (the gate writes it, at most every 30 s per link). It lives in its
 * own folder under the data folder: the only place the gate may write.
 */
const seenDb = () => store("gpuseen/seen", "CREATE TABLE IF NOT EXISTS seen (token TEXT PRIMARY KEY, at INTEGER NOT NULL);");
const lastSeen = (token: string) => ((seenDb()?.prepare("SELECT at FROM seen WHERE token = ?").get(token) as { at: number } | undefined)?.at ?? 0);

/**
 * Per running machine: a hosted model nobody called for GPU_MODEL.idleMinutes stops (its unused time goes back). Any
 * machine whose GPU sat near full load for GPU_GUARD.quietMinutes while nobody used its link is stopped as mining; a
 * second time and the wallet loses GPU access.
 */
async function guard(r: Row) {
  if (r.status !== "running" || !r.pod) return;
  const now = Date.now();
  const quiet = (now - Math.max(lastSeen(r.token), r.started)) / 60_000;
  if (r.app === "model" && quiet >= GPU_MODEL.idleMinutes) return halt(r, `No requests for ${GPU_MODEL.idleMinutes} minutes, stopped so quiet time costs nothing`);
  // a machine nobody has open: mining and other headless jobs need no link, so they end here
  if (quiet >= GPU_GUARD.idleMinutes) return halt(r, `Nobody on the link for ${GPU_GUARD.idleMinutes} minutes, stopped; the unused time is not charged`);
  const p = await provider().catch(() => null);
  const u = p?.usage ? await p.usage(r.pod).catch(() => null) : null;
  const busy = u?.gpuPct != null && u.gpuPct >= GPU_GUARD.busyPct && quiet >= GPU_GUARD.quietMinutes;
  if (!busy) {
    if (r.busy_since) db()?.prepare("UPDATE rentals SET busy_since = NULL WHERE id = ?").run(r.id);
    return;
  }
  if (!r.busy_since) {
    db()?.prepare("UPDATE rentals SET busy_since = ? WHERE id = ?").run(now, r.id);
    return;
  }
  if (now - r.busy_since < GPU_GUARD.quietMinutes * 60_000) return;
  const why = `GPU at ${Math.round(u!.gpuPct!)}% for ${GPU_GUARD.quietMinutes}+ minutes with nobody on the link`;
  await halt(r, `Stopped by the guard: ${why} (mining is not allowed)`);
  const d = db();
  d?.prepare("INSERT INTO strikes (owner, rental, at, why) VALUES (?, ?, ?, ?)").run(r.owner, r.id, now, why);
  const n = ((d?.prepare("SELECT COUNT(*) AS n FROM strikes WHERE owner = ?").get(r.owner) as { n: number } | undefined)?.n ?? 0);
  if (n >= 2) {
    d?.prepare("INSERT OR REPLACE INTO blocks (owner, at, why) VALUES (?, ?, ?)").run(r.owner, now, `guard: ${n} stops`);
    await note(r.id, "Second stop by the guard: this wallet can no longer use GPUs");
  } else await note(r.id, "First stop by the guard: one more and this wallet loses GPU access. Keep the tab open while a job runs");
}

// ---------------------------------------------------------------- the sweep

const S = globalThis as unknown as {
  __corbelGpu?: { timer: ReturnType<typeof setInterval> | null; booted: boolean; busy: boolean; soon: ReturnType<typeof setTimeout> | null; orphans: number };
};
const st = (S.__corbelGpu ??= { timer: null, booted: false, busy: false, soon: null, orphans: 0 });

/**
 * Any machine of ours (by name) that the record does not hold as live is stopped: a crash, a lost answer or a stop
 * that raced a start can never leave one running and billing. Runs at start-up and then every two minutes.
 */
async function stopOrphans() {
  const live = new Set(running().map((r) => `${PREFIX}${r.id}`));
  const p = await provider().catch(() => null);
  if (!p) return;
  const list: GpuMachine[] = await p.list().catch(() => []);
  for (const m of list) if (m.name?.startsWith(PREFIX) && !live.has(m.name)) await p.stop(m.id).catch(() => null);
}

export async function sweepGpus() {
  if (st.busy || !configured()) return;
  st.busy = true;
  try {
    const now = Date.now();
    if (paused()) for (const r of running()) await halt(r, "Paused by Corbel");
    for (const r of running()) {
      if (r.ends <= now) {
        await halt(r, "Time up");
        continue;
      }
      if (r.status === "starting" && r.pod) {
        const prov = await provider().catch(() => null);
        const p = prov ? await prov.get(r.pod).catch(() => null) : null;
        if (prov && p?.running && (await prov.ready(r.pod, r.app ?? "code", r.pass).catch(() => false))) {
          // the holder's minutes start now: the start-up (the program's download) is on us, not on their time
          const at = Date.now();
          db()?.prepare("UPDATE rentals SET status = 'running', started = ?, ends = ? WHERE id = ?").run(at, at + (r.ends - r.started), r.id);
          await note(r.id, "Ready: the link opens it, signed in; your minutes start now");
        } else if (now - r.started > (r.app === "model" ? 30 : 15) * 60_000) await halt({ ...r, status: "failed" }, `Did not start within ${r.app === "model" ? 30 : 15} minutes`);
        continue;
      }
      await guard(r).catch(() => null);
    }
    if (!paused()) await startBookings();
    if (!st.booted || now - st.orphans > 2 * 60_000) {
      st.booted = true;
      st.orphans = now;
      await stopOrphans();
    }
  } finally {
    st.busy = false;
  }
  // while a machine is starting, look again in 5 s rather than 30, so the link shows soon after the notebook answers
  if (!st.soon && running().some((r) => r.status === "starting")) {
    st.soon = setTimeout(() => {
      st.soon = null;
      void sweepGpus();
    }, 5_000);
    st.soon.unref?.();
  }
}

export function startGpuSweep() {
  if (!runsJobs()) return; // a web process leaves this to the worker (lib/role)
  if (st.timer || !configured()) return;
  st.timer = setInterval(() => void sweepGpus(), 30_000);
  st.timer.unref?.();
  void sweepGpus();
}

/** A short public id for logs: never the token or the password. */
export const rentalTag = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 8);
