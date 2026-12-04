import { randomBytes } from "node:crypto";
import { guardWait } from "@/lib/guard";
import { balance, keyOwner, modelKeyOf } from "@/lib/credits";
import { markupOf } from "@/lib/markup";
import { cleanOptions } from "@/lib/mediaCatalog";
import { mediaWho, rpDb, startMediaSweep } from "@/lib/mediaJobs";
import { mediaDb } from "@/lib/mediaStore";
import { RP_MODELS, rpModel, rpStart, hostedOn } from "@/lib/hostedMedia";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Pictures, video and voice with a Corbel model key (Authorization: Bearer cm_…), for agents and the MCP server
 * (roadmap "Studio and GPUs over MCP", 2026-12-02). Paid from the key owner's Credits at what the model charged plus
 * the owner's markup, settled once when the file is ready (lib/mediaJobs); a job that fails is never charged.
 *   GET  /api/v1/media            the models and their options, with the most each may cost
 *   POST /api/v1/media            {model, prompt, options?} → {id, seconds}
 *   GET  /api/v1/media?id=…       {state: "working" | "done" | "failed", url?}; the file comes from /api/media/file?id=… with the same key
 * Before a job starts, the most it may cost, plus the most of the key owner's jobs still running, must fit in what the
 * key may still spend; at most three run at once per wallet.
 */
const MAX_PROMPT = 2000, MAX_RUNNING = 3;
const err = (message: string, status: number) => Response.json({ error: message }, { status });

const running = (wallet: string) =>
  (rpDb()?.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(most), 0) AS most FROM rp WHERE wallet = ? AND charged IS NULL AND at > ?").get(wallet.toLowerCase(), Date.now() - 60 * 60_000) as { n: number; most: number } | undefined) ?? { n: 0, most: 0 };

export async function GET(req: Request) {
  const g = await guardWait(req, "v1");
  if ("blocked" in g) return g.blocked;
  try {
    startMediaSweep();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) {
      if (!hostedOn()) return err("Pictures, video and voice are not open right now.", 503);
      return Response.json({
        models: RP_MODELS.map((m) => {
          const o = Object.fromEntries(m.options.map((x) => [x.id, x.default]));
          return { id: m.id, kind: m.kind, label: m.label, line: m.line, seconds: m.seconds, options: m.options, mostUsd: Math.round(m.most(o, 200) * 10_000) / 10_000 };
        }),
        note: "mostUsd is the most one run with the default options may cost before your markup.",
      });
    }
    const owner = keyOwner(req);
    if (!owner) return err("Send your Corbel model key as Authorization: Bearer cm_…", 401);
    const job = mediaDb()?.prepare("SELECT who, file, at FROM jobs WHERE id = ?").get(id) as { who: string; file: string | null; at: number } | undefined;
    if (!job || job.who !== mediaWho(owner)) return err("No such job.", 404);
    if (job.file) return Response.json({ state: "done", url: `/api/media/file?id=${id}` });
    const r = rpDb()?.prepare("SELECT charged FROM rp WHERE id = ?").get(id) as { charged: number | null } | undefined;
    if (r && r.charged != null) return Response.json({ state: "failed", error: "The model did not finish this one. Nothing was charged." });
    if (Date.now() - job.at > 60 * 60_000) return Response.json({ state: "failed", error: "This took too long. Nothing was charged." });
    return Response.json({ state: "working", since: job.at });
  } finally {
    g.release();
  }
}

export async function POST(req: Request) {
  const g = await guardWait(req, "v1");
  if ("blocked" in g) return g.blocked;
  try {
    startMediaSweep();
    if (!hostedOn()) return err("Pictures, video and voice are not open right now.", 503);
    const k = modelKeyOf(req);
    if ("error" in k) return err(k.error, k.status);
    const j = (await req.json().catch(() => null)) as { model?: unknown; prompt?: unknown; options?: Record<string, unknown> } | null;
    const m = typeof j?.model === "string" ? rpModel(j.model) : null;
    if (!m) return err("Pick a model from GET /api/v1/media.", 400);
    const prompt = typeof j?.prompt === "string" ? j.prompt.trim().slice(0, m.maxPrompt ?? MAX_PROMPT) : "";
    if (!prompt) return err("Describe what to make.", 400);
    const opts = cleanOptions(m, j?.options);
    const mk = 1 + markupOf(k.owner);
    const need = m.most(opts, prompt.length) * mk;
    const run = running(k.owner);
    if (run.n >= MAX_RUNNING) return err(`${MAX_RUNNING} jobs are already running for this wallet. Wait for one to finish.`, 429);
    // what is still running counts against what may be spent, so many jobs at once cannot pass the balance
    if (need + run.most * mk > Math.min(k.left, balance(k.owner).spendable)) return err(`This could cost up to $${need.toFixed(need < 0.1 ? 4 : 2)}, more than this key may still spend.`, 402);
    const ref = await rpStart(m, prompt, opts).catch(() => null);
    if (!ref) return err("The model did not take this request. Nothing was charged.", 502);
    const id = randomBytes(12).toString("base64url");
    mediaDb()?.prepare("INSERT INTO jobs (id, chat, who, kind, at) VALUES (?, ?, ?, ?, ?)").run(id, `rp|${ref}`, mediaWho(k.owner), m.kind, Date.now());
    rpDb()?.prepare("INSERT INTO rp (id, wallet, model, free, most, charged, at) VALUES (?, ?, ?, 0, ?, NULL, ?)").run(id, k.owner.toLowerCase(), m.id, m.most(opts, prompt.length), Date.now());
    return Response.json({ id, seconds: m.seconds, mostUsd: Math.round(need * 10_000) / 10_000 }, { headers: { "cache-control": "no-store" } });
  } finally {
    g.release();
  }
}
