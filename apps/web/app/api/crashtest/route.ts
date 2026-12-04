import { sameOrigin, session } from "@/lib/auth";
import { availReady } from "@/lib/compute";
import { guardWait } from "@/lib/guard";
import { CRASH, board, clean, getRun, mine, modelOpen, runningCount, startRun, stopRun, strategies, validRules, type Rules } from "@/lib/crashTest";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Agents · Crash test.
 * GET  /api/crashtest → the board: runs going now and recent ones, with their result; plus the caller's own last run.
 * GET  /api/crashtest?id=… → one run: plan, rules, paper book, equity curve and its hash-chained log. Public.
 * POST /api/crashtest {name, plan, hours, rules} → starts a free paper run for the signed-in wallet.
 * DELETE /api/crashtest?id=… → its owner stops it.
 * Paper only: quotes are simulated at the latest block, nothing is sent. The wallet behind a run is never shown.
 */
const NO_STORE = { "cache-control": "no-store" };

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  const s = session(req);
  if (id) {
    if (!/^[0-9a-f]{12}$/.test(id)) return Response.json({ error: "No such run." }, { status: 404 });
    const r = getRun(id, s?.address);
    // the run says an AI model decided, not which one
    if (r && typeof r === "object" && "run" in r && (r as { run?: { model?: string | null } }).run?.model) (r as { run: { model: string | null } }).run.model = "ai";
    return r ? Response.json(r, { headers: NO_STORE }) : Response.json({ error: "No such run." }, { status: 404 });
  }
  await availReady(4000).catch(() => undefined);
  return Response.json(
    { ...board(), strategies: strategies(), mine: s ? mine(s.address) : null, signedIn: !!s, open: modelOpen(), lanes: { used: runningCount(), max: CRASH.maxRunning }, limits: { start: CRASH.start, hours: CRASH.hours, perTrade: CRASH.perTrade, scoreLine: CRASH.scoreLine, premium: CRASH.premium, stop: CRASH.stop, strikes: CRASH.strikes, stepMin: CRASH.stepMs / 60_000, planChars: CRASH.planChars, perWalletDay: CRASH.perWalletDay } },
    { headers: NO_STORE },
  );
}

export async function POST(req: Request) {
  const s = session(req);
  if (!s) return Response.json({ error: "Sign in with your wallet to start a run. Watching is open to everyone." }, { status: 401 });
  if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
  const g = await guardWait(req, "account");
  if ("blocked" in g) return g.blocked;
  try {
    const b = (await req.json().catch(() => null)) as { name?: unknown; plan?: unknown; hours?: unknown; rules?: Partial<Rules> } | null;
    const plan = clean(String(b?.plan ?? ""), CRASH.planChars);
    const name = clean(String(b?.name ?? ""), 28).replace(/[^\w .\-]/g, "").trim() || "Unnamed plan";
    const hours = Number(b?.hours);
    const rules = validRules(b?.rules ?? {});
    if (plan.length < 20) return Response.json({ error: "Write the plan in at least a sentence: what to buy, when to sell." }, { status: 400 });
    if (!(CRASH.hours as readonly number[]).includes(hours)) return Response.json({ error: "Pick how long it runs." }, { status: 400 });
    if (!rules) return Response.json({ error: "Pick every rule." }, { status: 400 });
    await availReady().catch(() => undefined);
    if (!modelOpen()) return Response.json({ error: "No model is open right now. Try again later." }, { status: 503 });
    const r = startRun(s.address, name, plan, rules, hours);
    return "error" in r ? Response.json(r, { status: 429 }) : Response.json({ id: r.id }, { headers: NO_STORE });
  } finally {
    g.release();
  }
}

export async function DELETE(req: Request) {
  const s = session(req);
  if (!s) return Response.json({ error: "Sign in first." }, { status: 401 });
  if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  return stopRun(s.address, id) ? Response.json({ ok: true }) : Response.json({ error: "Nothing to stop." }, { status: 404 });
}
