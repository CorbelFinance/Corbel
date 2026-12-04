/**
 * Help that knows your account (roadmap): two tools Ask Corbel gets only for a signed-in wallet, bound to that wallet.
 *  - my_account reads the wallet's own tier, Credits, today's holder credit, the GPU rental running now and the last
 *    picture, video and voice jobs. It never takes an address: nobody can read another wallet's account through it.
 *  - report_problem files the person's own description as a ticket in the same support inbox as the site's form, with
 *    the same per-hour limit, and only when they ask for it.
 */
import { createHash } from "node:crypto";
import type { Tool } from "./analyst";
import { balance } from "./credits";
import { gpuState } from "./gpuRent";
import { mediaDb } from "./mediaStore";
import { addMessage } from "./support";
import { tierOf } from "./tiers";

const NONE = { type: "object", properties: {} };
const mediaWho = (w: string) => createHash("sha256").update(`corbel-media:${w.toLowerCase()}`).digest("hex").slice(0, 32);

export function accountTools(req: Request, wallet: string, page: string | null): Tool[] {
  const w = wallet.toLowerCase();
  return [
    {
      name: "my_account",
      description:
        "The signed-in person's own Corbel account: holder tier, Credits balance, today's holder credit and what is left of it, the GPU rental running now, and the last picture, video and voice jobs with their state. Use it for any question about my account, my credits, my GPU or my generations.",
      params: NONE,
      run: async () => {
        const b = balance(w);
        const g = gpuState(w);
        const jobs = ((mediaDb()?.prepare("SELECT kind, at, file FROM jobs WHERE who = ? ORDER BY at DESC LIMIT 5").all(mediaWho(w)) ?? []) as { kind: string; at: number; file: string | null }[]).map((j) => ({
          kind: j.kind,
          started: new Date(j.at).toISOString(),
          state: j.file ? "done" : Date.now() - j.at > 60 * 60_000 ? "did not finish (nothing was charged)" : "working",
        }));
        return {
          tier: tierOf(w)?.name ?? "none",
          credits: { balance: b.balance, toppedUp: b.deposited, spent: b.spent, holderCreditToday: b.allowance, holderCreditLeft: b.allowanceLeft, invites: b.invites },
          gpu: g.active ?? "no rental running",
          recentJobs: jobs.length ? jobs : "none",
        };
      },
    },
    {
      name: "report_problem",
      description:
        "Only when the person asks to report a bug or a problem to the Corbel team: files their own description as a support ticket the team reads. Put what they said, what they expected and what happened. Never file one on your own.",
      params: { type: "object", properties: { text: { type: "string", description: "the problem in the person's words, with what they expected and what happened" } }, required: ["text"] },
      run: async (a) => {
        const text = String(a.text ?? "").trim().slice(0, 1_100);
        const e = addMessage(req, { text: `[Ask Corbel] ${text}`, contact: w, page: page && page.startsWith("/") ? page : "/" });
        return e ? { error: e } : { ok: true, note: "Filed for the team with this wallet as the contact." };
      },
    },
  ];
}
