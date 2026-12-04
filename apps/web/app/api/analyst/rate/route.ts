import { sameOrigin } from "@/lib/auth";
import { rate } from "@/lib/analyst";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST /api/analyst/rate {id, vote: 1 | -1, note?} → keeps a rated answer as a case the analyst is tested against. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { id?: unknown; vote?: unknown; note?: unknown } | null;
  const id = typeof b?.id === "string" && /^[0-9a-f]{16}$/.test(b.id) ? b.id : null;
  const vote = b?.vote === 1 || b?.vote === -1 ? b.vote : null;
  if (!id || !vote) return Response.json({ error: "Bad rating." }, { status: 400 });
  const note = typeof b?.note === "string" ? b.note.slice(0, 500) : null;
  return rate(id, vote, note) ? Response.json({ ok: true }) : Response.json({ error: "That answer is too old to rate." }, { status: 404 });
}
