import { sameOrigin, session } from "@/lib/auth";
import { guardWait } from "@/lib/guard";
import { IDEA, back, canTake, coinsOf, ideas, isTeam, moderate, pick, post } from "@/lib/ideas";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Holder ideas (lib/ideas).
 *   GET   /api/ideas?sort=top|new         the board, and what the signed-in wallet can do
 *   POST  /api/ideas {title, body, options?}   a question with 2-4 answers, or a plain idea (signed-in holders, one a day)
 *   POST  /api/ideas {pick: id, option}   vote for an answer (the same answer again takes it back)
 *   POST  /api/ideas {back: id}           back an idea, or take the backing back
 *   PATCH /api/ideas {id, status?, note?, hidden?}   the team's answer
 */
export async function GET(req: Request) {
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    const me = session(req)?.address ?? null;
    const sort = new URL(req.url).searchParams.get("sort") === "new" ? "new" : "top";
    return Response.json(
      { ideas: ideas(me, sort), me: me ? { wallet: me, coins: isTeam(me) ? null : coinsOf(me), can: canTake(me), team: isTeam(me) } : null, rules: IDEA },
      { headers: { "cache-control": "no-store" } },
    );
  } finally {
    g.release();
  }
}

export async function POST(req: Request) {
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
    const me = session(req)?.address;
    if (!me) return Response.json({ error: "Sign in with your wallet first (one message, no gas)." }, { status: 401 });
    const b = (await req.json().catch(() => null)) as { title?: unknown; body?: unknown; options?: unknown; back?: unknown; pick?: unknown; option?: unknown } | null;
    const r = b?.pick !== undefined ? pick(me, Number(b.pick), Number(b.option)) : b?.back !== undefined ? back(me, Number(b.back)) : post(me, String(b?.title ?? ""), String(b?.body ?? ""), b?.options);
    return Response.json(r, { status: "error" in r ? 400 : 200 });
  } finally {
    g.release();
  }
}

export async function PATCH(req: Request) {
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
    const me = session(req)?.address;
    if (!me || !isTeam(me)) return Response.json({ error: "Team only." }, { status: 403 });
    const b = (await req.json().catch(() => null)) as { id?: unknown; status?: string; note?: string | null; hidden?: boolean } | null;
    const ok = moderate(Number(b?.id), { status: b?.status, note: b?.note, hidden: b?.hidden });
    return Response.json({ ok }, { status: ok ? 200 : 400 });
  } finally {
    g.release();
  }
}
