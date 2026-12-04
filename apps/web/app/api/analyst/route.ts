import { createHash } from "node:crypto";
import { sameOrigin, session } from "@/lib/auth";
import { guardWait } from "@/lib/guard";
import { limit, userLimit } from "@/lib/limits";
import { tierOf } from "@/lib/tiers";
import { availReady } from "@/lib/compute";
import { analystModels, ask, bump, logAsk, remember, usedToday, whoOf } from "@/lib/analyst";
import { accountTools } from "@/lib/analystAccount";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Corbel analyst.
 * GET  /api/analyst → whether it is open and how many questions the caller has left today.
 * POST /api/analyst {question, history?, context?} → server-sent events: {step} for each tool as it runs, then
 *      {answer, id, model, steps, left}, or {error}. A visitor without a wallet gets ANALYST_GUEST questions a day, a
 *      signed-in wallet ANALYST_PER_WALLET, a holder of any tier five times that. Questions are not kept unless the
 *      reader rates the answer (POST /api/analyst/rate).
 */
const guestOf = (req: Request) => {
  const name = process.env.CLIENT_IP_HEADER;
  const ip = (name && req.headers.get(name)?.split(",")[0]?.trim()) || "local";
  return `g:${createHash("sha256").update(`corbel-analyst-guest:${process.env.SESSION_SECRET ?? ""}:${ip}`).digest("hex").slice(0, 30)}`;
};
/** one question at a time per person: a second while the first runs is refused, never queued */
const inflight = ((globalThis as unknown as { __corbelAnalystBusy?: Set<string> }).__corbelAnalystBusy ??= new Set<string>());

function quota(req: Request) {
  const s = session(req);
  const who = s ? whoOf(s.address.toLowerCase()) : guestOf(req);
  const cap = s ? (userLimit("analystPerWallet", s.address) ?? limit("analystPerWallet") * (tierOf(s.address) ? 5 : 1)) : limit("analystGuest");
  return { who, cap, left: Math.max(0, cap - usedToday(who)), signedIn: !!s };
}

export async function GET(req: Request) {
  await availReady(4000).catch(() => undefined);
  const q = quota(req);
  return Response.json({ open: !!process.env.AI_API_KEY && analystModels().length > 0, left: q.left, cap: q.cap, signedIn: q.signedIn }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  g.release();
  const q = quota(req);
  if (q.left <= 0) return Response.json({ error: q.signedIn ? "That is today's questions for this wallet. Holders get five times more." : "Sign in with a wallet for more questions today." }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { question?: unknown; history?: unknown; context?: unknown } | null;
  const question = typeof b?.question === "string" ? b.question.trim().slice(0, 1_500) : "";
  if (question.length < 2) return Response.json({ error: "Ask a question." }, { status: 400 });
  const history = (Array.isArray(b?.history) ? b!.history : [])
    .filter((h): h is { role: "user" | "assistant"; content: string } => !!h && typeof h === "object" && ((h as { role?: string }).role === "user" || (h as { role?: string }).role === "assistant") && typeof (h as { content?: unknown }).content === "string")
    .slice(-8);
  const context = typeof b?.context === "string" ? b.context.replace(/[^\w\s:./-]/g, "").slice(0, 200) || null : null;
  if (inflight.has(q.who)) return Response.json({ error: "Your last question is still being answered." }, { status: 429 });
  inflight.add(q.who);
  const enc = new TextEncoder();
  const me = session(req), wallet = me ? me.address.toLowerCase() : null, tier = me ? (tierOf(me.address) ?? null) : null, t0 = Date.now();
  const out = new ReadableStream({
    async start(ctl) {
      const send = (o: unknown) => ctl.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
      try {
        const r = await ask(question, history, context, (s) => send({ step: { tool: s.tool, ms: s.ms, ok: s.ok } }), (text, model) => send({ draft: text, model: model.split("/").pop() }), wallet ? accountTools(req, wallet, context) : []);
        // a question counts only once it is answered: a failure or a dropped connection costs nothing
        bump(q.who);
        logAsk({ wallet, tier: tier ? String(tier) : null, context, question, answer: r.answer, model: r.model, tools: r.steps.map((s) => s.tool), ms: Date.now() - t0, ok: true });
        send({ answer: r.answer, id: remember(question, context, r.answer, r.model, r.steps), model: r.model.split("/").pop(), steps: r.steps.length, left: Math.max(0, q.left - 1) });
      } catch (e) {
        logAsk({ wallet, tier: tier ? String(tier) : null, context, question, ms: Date.now() - t0, ok: false, error: e instanceof Error ? e.message : "failed" });
        send({ error: e instanceof Error ? e.message : "The analyst could not answer." });
      } finally {
        inflight.delete(q.who);
        try {
          ctl.close();
        } catch {
          /* the reader already left */
        }
      }
    },
  });
  return new Response(out, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
