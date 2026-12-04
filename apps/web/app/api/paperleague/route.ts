import { PAPER_LEAGUE } from "@corbel/config";
import { sameOrigin, session } from "@/lib/auth";
import { weekOf } from "@/lib/points";
import { FIRST_WEEK, champion, growOf, hallOfFame, monthChampions, pick, ruleOf, standings, weekStart } from "@/lib/paperLeague";
import { limitKey } from "@/lib/sybil";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/paperleague → this week's paper league: the market, the prizes, the standings (players by a short hash,
 * never a wallet), the caller's own row and why it can or cannot win, the last champion's plan, the hall of fame.
 * POST /api/paperleague {universe} → the last champion sets the market of the week after next.
 */
export async function GET(req: Request) {
  const s = session(req);
  const week = weekOf();
  const rows = standings(week);
  const mineKey = s ? limitKey(s.address).key : null;
  const pub = ({ key: _k, wallet: _w, ...x }: (typeof rows)[number]) => x;
  const c = champion();
  const grow = growOf(week);
  return Response.json(
    {
      week,
      // weeks before the first league week are shown but pay nothing
      firstWeek: FIRST_WEEK(),
      firstStarts: weekStart(FIRST_WEEK()),
      ends: weekStart(week) + 7 * 86_400_000,
      rule: ruleOf(week),
      next: { week: c?.pickFor ?? null, rule: c ? ruleOf(c.pickFor) : null },
      rules: { minRuns: PAPER_LEAGUE.minRuns, minHours: PAPER_LEAGUE.minHours, boostDays: PAPER_LEAGUE.boostDays, callsDays: PAPER_LEAGUE.callsDays, growShare: PAPER_LEAGUE.growShare, monthCredits: PAPER_LEAGUE.monthCredits },
      prizes: PAPER_LEAGUE.prizes.map((p, i) => ({ ...p, credits: Math.round((p.credits + (grow[i] ?? 0)) * 100) / 100, grow: grow[i] ?? 0 })),
      standings: rows.slice(0, 20).map(pub),
      players: rows.length,
      mine: mineKey ? (rows.find((r) => r.key === mineKey) ? { ...pub(rows.find((r) => r.key === mineKey)!), place: rows.findIndex((r) => r.key === mineKey) + 1 } : { none: true }) : null,
      champion: c ? { week: c.week, player: c.player, name: c.name, plan: c.plan, score: c.score, pickFor: c.pickFor, pickUntil: c.pickUntil, canPick: c.canPick, isMe: !!s && s.address.toLowerCase() === c.wallet.toLowerCase() } : null,
      hall: hallOfFame(),
      months: monthChampions(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(req: Request) {
  const s = session(req);
  if (!s) return Response.json({ error: "Sign in first." }, { status: 401 });
  if (!sameOrigin(req)) return Response.json({ error: "Wrong origin." }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { universe?: string } | null;
  const err = pick(s.address, (b?.universe ?? "") as "all" | "tokens" | "stocks");
  return err ? Response.json({ error: err }, { status: 400 }) : Response.json({ ok: true });
}
