/**
 * Corbel verdict: one token, every read at once, and a verdict computed by code (never by a model), so the same token
 * gets the same verdict from anyone who asks. The Corbel score (the seven checks, the holders and the market depth,
 * out of 90) plus the creator's conduct: what else the creator launched and how it ended, what the creator and the
 * insiders hold now, snipers and bundles at the launch, and whether first buyers stayed.
 */
import { parseAddress } from "@corbel/data/chain";
import { tokenPools } from "@corbel/indexer";
import { CEILING, briefOf, score, type Check } from "@/components/app/score";
import { holdersFast } from "./holdersOf";
import { internalRequest } from "./guard";

type Json = Record<string, unknown>;
type RouteMod = { GET: (req: Request) => Promise<Response> | Response };

async function route(path: string, load: () => Promise<RouteMod>, waitMs: number): Promise<Json | null> {
  const run = async () => {
    const mod = await load();
    for (let i = 0; i < 4; i++) {
      const res = await mod.GET(internalRequest(path));
      const j = (await res.json().catch(() => null)) as Json | null;
      if (res.status === 202 || j?.warming) {
        await new Promise((ok) => setTimeout(ok, 4_000));
        continue;
      }
      return res.ok ? j : null;
    }
    return null;
  };
  return Promise.race([run(), new Promise<null>((ok) => setTimeout(() => ok(null), waitMs))]).catch(() => null);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export async function verdict(tokenIn: string) {
  const token = parseAddress(tokenIn);
  if (!token) throw new Error("token must be a 0x address");
  const key = token.toLowerCase();
  // the market read knows the real creator (a launchpad's deployer is not the creator); the index is the fallback
  const marketP = route(`/api/market?token=${token}`, () => import("@/app/api/market/route"), 25_000);
  const [report, h, market] = await Promise.all([route(`/api/token?q=${token}`, () => import("@/app/api/token/route"), 60_000), holdersFast(token, 20_000), marketP]);
  const dev = (market?.dev as { address?: string } | null | undefined)?.address ?? null;
  const launcher = dev ?? tokenPools(key)?.launcher ?? null;
  const creator = launcher ? await route(`/api/creator?address=${launcher}`, () => import("@/app/api/creator/route"), 20_000) : null;
  const checks = (report?.checks as Check[] | undefined) ?? [];
  if (!checks.length) return { token: key, error: "The token check did not come back; no verdict without it." };
  const hb = h ? briefOf(h.body as never) : null;
  const liquidity = Number((market?.all as Json | null | undefined)?.liquidity ?? 0) || 0;
  const s = score(checks, hb, liquidity > 0 ? { liquidity } : null);

  // conduct: facts, each with its source; the word at the end follows the score and the worst fact
  const facts: { fact: string; tone: "good" | "warn" | "bad"; source: string }[] = [];
  const launches = Number(creator?.total ?? 0), drained = Number(creator?.drained ?? 0);
  if (launcher && creator) {
    facts.push({
      fact: launches ? `Creator ${launcher.slice(0, 8)}… launched ${launches} token${launches === 1 ? "" : "s"}; ${drained} drained` : `Creator ${launcher.slice(0, 8)}… has no other launch on record`,
      tone: launches && drained / launches >= 0.5 ? "bad" : drained > 0 ? "warn" : launches > 1 ? "good" : "warn",
      source: "creator dossier",
    });
  } else facts.push({ fact: "The creator wallet is not on record (launched outside the index)", tone: "warn", source: "index" });
  if (h) {
    const sm = h.body.summary;
    const when = `${h.stale ? "last full read" : "read"} ${new Date(h.at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
    facts.push({ fact: `Creator holds ${pct(sm.creator)} of the supply now`, tone: sm.creator > 0.1 ? "warn" : "good", source: `holders, ${when}` });
    facts.push({ fact: `Insiders (creator, snipers, bundles) hold ${pct(sm.insiders)}; ${sm.sniperCount} sniper wallets, ${sm.bundleCount} bundled`, tone: sm.insiders > 0.25 ? "bad" : sm.insiders > 0.1 ? "warn" : "good", source: `holders, ${when}` });
    facts.push({ fact: `Top 10 wallets outside pools hold ${pct(sm.top10)}; ${h.body.holders.toLocaleString("en-US")} holders`, tone: sm.top10 > 0.5 ? "bad" : sm.top10 > 0.3 ? "warn" : "good", source: `holders, ${when}` });
    const r = h.body.retention?.[0];
    if (r && r.buyers > 0) facts.push({ fact: `Of ${r.buyers} first-week buyers, ${r.holding} still hold (${pct(r.holding / r.buyers)})`, tone: r.holding / r.buyers < 0.2 ? "warn" : "good", source: `holders, ${when}` });
  } else facts.push({ fact: "Holders are still being read; the verdict leaves them out and says so", tone: "warn", source: "holders" });
  for (const c of checks.filter((x) => x.result === "fail" || x.result === "warn")) facts.push({ fact: `${c.name}: ${c.reason}`, tone: c.result === "fail" ? "bad" : "warn", source: "token check" });

  const worst = facts.some((f) => f.tone === "bad");
  const word = s.total >= 63 && !worst ? "clean" : s.total >= 40 && !(worst && s.total < 54) ? "mixed" : "risky";
  return {
    token: key,
    symbol: (report?.meta as Json | undefined)?.symbol ?? null,
    block: (report?.meta as Json | undefined)?.block ?? null,
    verdict: word,
    score: s.total,
    outOf: CEILING,
    tag: s.tag,
    parts: s.parts.map((p) => ({ part: p.label, score: p.score, tag: p.tag })),
    why: s.why,
    liquidityUsd: liquidity || null,
    facts,
    missing: [...(h ? [] : ["holders"]), ...(creator || !launcher ? [] : ["creator dossier"]), ...(liquidity ? [] : ["market depth"])],
    rule: "clean: score 63+ of 90 and no bad fact; risky: under 40, or a bad fact with a score under 54; mixed: the rest. Computed by code, the same for everyone.",
  };
}
