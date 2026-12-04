/**
 * Holder questions and ideas (2026-12-02). A $CORBEL holder posts a question with 2 to 4 answers, or a plain idea.
 * Everyone sees it; holders pick an answer (a question) or back it (an idea). Weight is the $CORBEL a wallet holds now
 * (free balance at its lowest of the tier window, plus locked); one pick per wallet, changeable. The most supported
 * questions are the ones the team can put to an on-chain vote. The team sets a status with a short note and can hide
 * spam; nothing is deleted.
 */
import { store } from "./store";
import { heldCoins, lockedCoins } from "./tiers";

export const IDEA = { title: [8, 120], body: [0, 700], option: [1, 60], options: [2, 4], perDay: 1, open: 3, minCoins: 1 } as const;
export const STATUSES = ["new", "planned", "in vote", "shipped", "declined"] as const;
export type Status = (typeof STATUSES)[number];

const db = () =>
  store(
    "ideas",
    `CREATE TABLE IF NOT EXISTS ideas (id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new', note TEXT, hidden INTEGER NOT NULL DEFAULT 0);
     CREATE TABLE IF NOT EXISTS backs (idea INTEGER NOT NULL, wallet TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (idea, wallet));
     CREATE TABLE IF NOT EXISTS picks (idea INTEGER NOT NULL, wallet TEXT NOT NULL, option INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (idea, wallet));
     CREATE INDEX IF NOT EXISTS ideas_wallet ON ideas (wallet, at);`,
    (d) => {
      // answers came after the first version: a question keeps them as a JSON list, a plain idea has none
      const cols = d.prepare("PRAGMA table_info(ideas)").all() as { name: string }[];
      if (!cols.some((c) => c.name === "options")) d.exec("ALTER TABLE ideas ADD COLUMN options TEXT");
    },
  );

const list = (v: string | undefined) => new Set((v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
export const isTeam = (w: string) => {
  const a = w.toLowerCase();
  return list(process.env.ADMIN_WALLETS).has(a) || list(process.env.TEAM_WALLETS).has(a);
};
export const coinsOf = (w: string) => heldCoins(w) + lockedCoins(w);
/** Only holders post and vote: a wallet with nothing in it cannot fill the board. The team can always post. */
export const canTake = (w: string) => isTeam(w) || coinsOf(w) >= IDEA.minCoins;

export type Idea = {
  id: number;
  wallet: string;
  title: string;
  body: string;
  at: number;
  status: Status;
  note: string | null;
  /** a question's answers; empty for a plain idea */
  options: string[];
  /** per answer: $CORBEL and wallets behind it (a question) */
  byCoins: number[];
  byWallets: number[];
  /** everyone who took part: backers of an idea, or voters of a question */
  backers: number;
  coins: number;
  mine: boolean;
  backed: boolean;
  /** the viewer's answer, or null */
  pick: number | null;
  team: boolean;
};

/** Every visible question and idea with its support; `me` marks the viewer's own, their backing and their answer. */
export function ideas(me: string | null, sort: "top" | "new" = "top"): Idea[] {
  const d = db();
  if (!d) return [];
  const rows = d.prepare("SELECT id, wallet, title, body, at, status, note, options FROM ideas WHERE hidden = 0 ORDER BY at DESC LIMIT 300").all() as { id: number; wallet: string; title: string; body: string; at: number; status: Status; note: string | null; options: string | null }[];
  const backs = d.prepare("SELECT idea, wallet FROM backs").all() as { idea: number; wallet: string }[];
  const picks = d.prepare("SELECT idea, wallet, option FROM picks").all() as { idea: number; wallet: string; option: number }[];
  const by = new Map<number, string[]>();
  for (const b of backs) by.set(b.idea, [...(by.get(b.idea) ?? []), b.wallet]);
  const pk = new Map<number, { wallet: string; option: number }[]>();
  for (const p of picks) pk.set(p.idea, [...(pk.get(p.idea) ?? []), p]);
  const coins = new Map<string, number>();
  const c = (w: string) => (coins.has(w) ? coins.get(w)! : (coins.set(w, isTeam(w) ? 0 : coinsOf(w)), coins.get(w)!));
  const m = me?.toLowerCase() ?? null;
  const out = rows.map((r): Idea => {
    const options = r.options ? (JSON.parse(r.options) as string[]) : [];
    if (options.length) {
      const ps = pk.get(r.id) ?? [];
      const byCoins = options.map(() => 0), byWallets = options.map(() => 0);
      for (const p of ps) {
        if (p.option < 0 || p.option >= options.length) continue;
        byCoins[p.option]! += c(p.wallet);
        byWallets[p.option]! += 1;
      }
      const mineP = m ? (ps.find((p) => p.wallet === m)?.option ?? null) : null;
      return { ...r, options, byCoins, byWallets, backers: ps.length, coins: byCoins.reduce((a, b) => a + b, 0), mine: r.wallet === m, backed: mineP !== null, pick: mineP, team: isTeam(r.wallet) };
    }
    const ws = by.get(r.id) ?? [];
    return { ...r, options, byCoins: [], byWallets: [], backers: ws.length, coins: ws.reduce((a, w) => a + c(w), 0), mine: r.wallet === m, backed: !!m && ws.includes(m), pick: null, team: isTeam(r.wallet) };
  });
  // finished ones sink below the live ones; then by support or by time
  const done = (s: Status) => (s === "shipped" || s === "declined" ? 1 : 0);
  return out.sort((a, b) => done(a.status) - done(b.status) || (sort === "top" ? b.coins - a.coins || b.backers - a.backers || b.at - a.at : b.at - a.at));
}

const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮]/g, "").replace(/\n{3,}/g, "\n\n").trim();

export function post(wallet: string, titleIn: string, bodyIn: string, optionsIn: unknown = []): { id: number } | { error: string } {
  const d = db();
  if (!d) return { error: "Questions are not open right now." };
  const w = wallet.toLowerCase();
  if (!canTake(w)) return { error: "Questions are for $CORBEL holders: hold or lock some $CORBEL in this wallet, then post." };
  const title = clean(titleIn).replace(/\s+/g, " "), body = clean(bodyIn);
  if (title.length < IDEA.title[0] || title.length > IDEA.title[1]) return { error: `The question takes ${IDEA.title[0]} to ${IDEA.title[1]} characters.` };
  if (body.length > IDEA.body[1]) return { error: `The text takes up to ${IDEA.body[1]} characters.` };
  const options = (Array.isArray(optionsIn) ? optionsIn : []).map((o) => clean(String(o ?? "")).replace(/\s+/g, " ")).filter(Boolean);
  if (options.length && (options.length < IDEA.options[0] || options.length > IDEA.options[1])) return { error: `A question takes ${IDEA.options[0]} to ${IDEA.options[1]} answers.` };
  if (options.some((o) => o.length > IDEA.option[1])) return { error: `Each answer takes up to ${IDEA.option[1]} characters.` };
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return { error: "Two answers are the same." };
  if (!isTeam(w)) {
    const day = d.prepare("SELECT COUNT(*) AS n FROM ideas WHERE wallet = ? AND at > ?").get(w, Date.now() - 86_400_000) as { n: number };
    if (day.n >= IDEA.perDay) return { error: "One question a day per wallet. Vote on the others meanwhile." };
    const open = d.prepare("SELECT COUNT(*) AS n FROM ideas WHERE wallet = ? AND hidden = 0 AND status IN ('new','planned','in vote')").get(w) as { n: number };
    if (open.n >= IDEA.open) return { error: `You have ${IDEA.open} open questions. Wait for one to be answered.` };
  }
  const dup = d.prepare("SELECT id FROM ideas WHERE hidden = 0 AND lower(title) = lower(?)").get(title) as { id: number } | undefined;
  if (dup) return { error: "This is already on the board. Vote on it instead." };
  const r = d.prepare("INSERT INTO ideas (wallet, title, body, at, options) VALUES (?, ?, ?, ?, ?)").run(w, title, body, Date.now(), options.length ? JSON.stringify(options) : null);
  const id = Number(r.lastInsertRowid);
  // a plain idea starts with its author's backing; a question starts with no answer picked
  if (!options.length) d.prepare("INSERT OR IGNORE INTO backs (idea, wallet, at) VALUES (?, ?, ?)").run(id, w, Date.now());
  return { id };
}

/** Backs an idea, or takes the backing back. */
export function back(wallet: string, id: number): { backed: boolean } | { error: string } {
  const d = db();
  if (!d) return { error: "Questions are not open right now." };
  const w = wallet.toLowerCase();
  if (!canTake(w)) return { error: "Voting is for $CORBEL holders." };
  const row = d.prepare("SELECT options FROM ideas WHERE id = ? AND hidden = 0").get(id) as { options: string | null } | undefined;
  if (!row) return { error: "No such question." };
  if (row.options) return { error: "Pick one of the answers." };
  const had = d.prepare("SELECT 1 FROM backs WHERE idea = ? AND wallet = ?").get(id, w);
  if (had) d.prepare("DELETE FROM backs WHERE idea = ? AND wallet = ?").run(id, w);
  else d.prepare("INSERT INTO backs (idea, wallet, at) VALUES (?, ?, ?)").run(id, w, Date.now());
  return { backed: !had };
}

/** Picks an answer to a question; the same answer again takes the vote back. One answer per wallet. */
export function pick(wallet: string, id: number, option: number): { pick: number | null } | { error: string } {
  const d = db();
  if (!d) return { error: "Questions are not open right now." };
  const w = wallet.toLowerCase();
  if (!canTake(w)) return { error: "Voting is for $CORBEL holders." };
  const row = d.prepare("SELECT options, status FROM ideas WHERE id = ? AND hidden = 0").get(id) as { options: string | null; status: Status } | undefined;
  if (!row?.options) return { error: "No such question." };
  if (row.status === "shipped" || row.status === "declined") return { error: "This question is closed." };
  const n = (JSON.parse(row.options) as string[]).length;
  if (!Number.isInteger(option) || option < 0 || option >= n) return { error: "No such answer." };
  const had = d.prepare("SELECT option FROM picks WHERE idea = ? AND wallet = ?").get(id, w) as { option: number } | undefined;
  if (had?.option === option) {
    d.prepare("DELETE FROM picks WHERE idea = ? AND wallet = ?").run(id, w);
    return { pick: null };
  }
  d.prepare("INSERT OR REPLACE INTO picks (idea, wallet, option, at) VALUES (?, ?, ?, ?)").run(id, w, option, Date.now());
  return { pick: option };
}

/** The team's answer: a status, a short note, or hidden. */
export function moderate(id: number, change: { status?: string; note?: string | null; hidden?: boolean }): boolean {
  const d = db();
  if (!d) return false;
  if (change.status !== undefined) {
    if (!(STATUSES as readonly string[]).includes(change.status)) return false;
    d.prepare("UPDATE ideas SET status = ? WHERE id = ?").run(change.status, id);
  }
  if (change.note !== undefined) d.prepare("UPDATE ideas SET note = ? WHERE id = ?").run(change.note ? clean(change.note).slice(0, 280) : null, id);
  if (change.hidden !== undefined) d.prepare("UPDATE ideas SET hidden = ? WHERE id = ?").run(change.hidden ? 1 : 0, id);
  return true;
}
