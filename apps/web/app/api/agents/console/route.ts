import { logsInWindows } from "@/lib/logWindows";
import { assetMeta, getClient, parseAddress, redact } from "@corbel/data/chain";
import { parseAbiItem, type Hex } from "viem";
import { guardWait } from "@/lib/guard";
import { MANDATES_ELY, MANDATES_V5 } from "@/lib/predict";
import { netOf } from "@/lib/net";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Agents · Console.
 * GET /api/agents/console?m=0x… → one mandate as it stands, read from the chain: owner, agent, bond, strikes, frozen,
 * the end date and the score rule; its rules; one budget envelope per token it may spend (per trade, today against the
 * daily cap, all time against the lifetime cap); and every decision the contract made, newest first, each with its block,
 * time and transaction: trades, refusals with the rule that refused, bonds, freezes and every change of the rules.
 * GET /api/agents/console?owner=0x… → the mandates that owner holds (from the factory). Without either: the demo mandate.
 * Cached 60 s per mandate.
 */
const RULES = ["None", "Assets", "Size", "Budget", "Price", "Window", "Bond", "Pool", "Score"] as const;
const EV = {
  Traded: parseAbiItem("event Traded(address indexed agent, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut, string memo)"),
  Violation: parseAbiItem("event Violation(address indexed agent, uint8 indexed rule, address tokenIn, address tokenOut, uint256 amountIn, uint256 slashed, uint8 strikes, string memo)"),
  Frozen: parseAbiItem("event Frozen(address indexed agent, uint256 seized)"),
  Bonded: parseAbiItem("event Bonded(address indexed agent, uint256 amount, uint256 total)"),
  LimitSet: parseAbiItem("event LimitSet(address indexed token, bool allowed, uint256 maxPerTrade, uint256 maxPerDay)"),
  TotalSet: parseAbiItem("event TotalSet(address indexed token, uint256 maxTotal)"),
  EndSet: parseAbiItem("event EndSet(uint256 endsAt)"),
  ScoreRuleSet: parseAbiItem("event ScoreRuleSet(address signer, uint8 line)"),
  ScoreSet: parseAbiItem("event ScoreSet(address indexed token, uint8 score, uint64 issuedAt)"),
  AgentSet: parseAbiItem("event AgentSet(address indexed agent)"),
  Withdrawn: parseAbiItem("event Withdrawn(address indexed token, address indexed to, uint256 amount)"),
} as const;
const CREATED = parseAbiItem("event Created(address indexed mandate, address indexed owner, address indexed agent)");
const V = (name: string, inputs: { type: string }[] = [], outputs: { type: string }[] = [{ type: "uint256" }]) => ({ type: "function", name, stateMutability: "view", inputs, outputs }) as const;
const ABI = [
  V("owner", [], [{ type: "address" }]),
  V("agent", [], [{ type: "address" }]),
  V("frozen", [], [{ type: "bool" }]),
  V("strikes", [], [{ type: "uint8" }]),
  V("bond"),
  V("endsAt"),
  V("minScore", [], [{ type: "uint8" }]),
  V("bondToken", [], [{ type: "address" }]),
  V("rules", [], [{ type: "uint16" }, { type: "uint8" }, { type: "uint8" }, { type: "bool" }, { type: "uint32" }, { type: "uint128" }, { type: "uint16" }, { type: "uint8" }]),
  V("limits", [{ type: "address" }], [{ type: "bool" }, { type: "uint128" }, { type: "uint128" }]),
  V("spentOnDay", [{ type: "address" }, { type: "uint256" }]),
  V("maxTotal", [{ type: "address" }]),
  V("spentTotal", [{ type: "address" }]),
] as const;

const cache = new Map<string, { at: number; body: unknown }>();
const TTL = 60_000;

async function getAsVisitor(req: Request) {
  const u = new URL(req.url).searchParams;
  // Elysium: its own mandate factory and demo mandate, read from Elysium
  const ely = netOf(req) === "elysium";
  const F = ely ? MANDATES_ELY : MANDATES_V5;
  const owner = parseAddress(u.get("owner") ?? "");
  const m = parseAddress(u.get("m") ?? "") ?? (owner ? null : (F.mandate as Hex));
  const key = `${ely ? "ely:" : ""}${m ? `m:${m.toLowerCase()}` : `o:${owner!.toLowerCase()}`}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Response.json(hit.body);
  const g = await guardWait(req, "launches");
  if ("blocked" in g) return g.blocked;
  try {
    const c = ely ? (await import("@/lib/elysium")).elyClient() : getClient(process.env.RPC_URL);
    if (!c) return Response.json({ error: "Chain reads are paused." }, { status: 503 });
    const head = await c.getBlockNumber();
    if (!m) {
      const made = await logsInWindows((a, b) => c.getLogs({ address: F.factory as Hex, event: CREATED, args: { owner: owner! }, fromBlock: a, toBlock: b }), BigInt(F.block), head, undefined, 24);
      const body = { owner: owner!, mandates: made.map((l) => ({ mandate: l.args.mandate!, agent: l.args.agent!, block: l.blockNumber.toString(), tx: l.transactionHash })) };
      cache.set(key, { at: Date.now(), body });
      return Response.json(body);
    }
    const read = <T,>(functionName: string, args: unknown[] = []) => c.readContract({ address: m, abi: ABI, functionName, args, blockNumber: head } as never) as Promise<T>;
    const [own, agent, frozen, strikes, bond, endsAt, minScore, bondToken, rules] = await Promise.all([
      read<string>("owner"),
      read<string>("agent"),
      read<boolean>("frozen"),
      read<number>("strikes"),
      read<bigint>("bond"),
      read<bigint>("endsAt").catch(() => 0n),
      read<number>("minScore").catch(() => 0),
      read<string>("bondToken"),
      read<readonly [number, number, number, boolean, number, bigint, number, number]>("rules"),
    ]).catch(() => {
      throw new Error("not a mandate");
    });
    // the first block to read: the factory's Created event for this mandate, or the v5 factory's first block
    const born = await logsInWindows((a, b) => c.getLogs({ address: F.factory as Hex, event: CREATED, args: { mandate: m }, fromBlock: a, toBlock: b }), BigInt(F.block), head, undefined, 24);
    const from = born[0]?.blockNumber ?? BigInt(F.block);
    const logs = (await Promise.all(Object.entries(EV).map(([name, event]) => logsInWindows((a, b) => c.getLogs({ address: m, event, fromBlock: a, toBlock: b }), from, head, undefined, 24).then((ls) => ls.map((l) => ({ name, l })))))).flat();
    const blocks = [...new Set(logs.map((x) => x.l.blockNumber))];
    const times = new Map<bigint, number>();
    await Promise.all(blocks.slice(-200).map(async (b) => times.set(b, Number((await c.getBlock({ blockNumber: b })).timestamp))));
    const tokens = new Set<string>();
    for (const x of logs) {
      const a = x.l.args as Record<string, unknown>;
      for (const k of ["tokenIn", "tokenOut", "token"]) if (typeof a[k] === "string") tokens.add((a[k] as string).toLowerCase());
    }
    tokens.add(bondToken.toLowerCase());
    const meta = new Map<string, { symbol: string; decimals: number }>();
    await Promise.all([...tokens].map(async (t) => meta.set(t, await (ely ? (await import("@/lib/elyAdapt")).elyAsset(t) : assetMeta(c, t as Hex)).catch(() => ({ symbol: "?", decimals: 18, address: t as Hex })))));
    const amt = (t: unknown, v: unknown) => {
      const mt = meta.get(String(t).toLowerCase()) ?? { symbol: "?", decimals: 18 };
      return { n: Number(v as bigint) / 10 ** mt.decimals, sym: mt.symbol };
    };
    /** a cap set to a huge number is no cap at all */
    const NO_CAP = 1e9;
    const f = (x: { n: number; sym: string }) => x.n >= NO_CAP ? `no cap on ${x.sym}` : `${x.n.toLocaleString("en-US", { maximumFractionDigits: x.n < 1 ? 6 : 2 })} ${x.sym}`;
    const events = logs
      .map(({ name, l }) => {
        const a = l.args as Record<string, unknown>;
        let kind: "trade" | "refused" | "frozen" | "bond" | "rule" | "score" | "withdraw" = "rule", text = "";
        if (name === "Traded") {
          kind = "trade";
          text = `Traded ${f(amt(a.tokenIn, a.amountIn))} for ${f(amt(a.tokenOut, a.amountOut))}`;
        } else if (name === "Violation") {
          kind = "refused";
          text = `Refused by the ${RULES[Number(a.rule)] ?? "?"} rule: ${f(amt(a.tokenIn, a.amountIn))} into ${amt(a.tokenOut, 0n).sym}. Bond cut ${f(amt(bondToken, a.slashed))}, strike ${a.strikes}`;
        } else if (name === "Frozen") {
          kind = "frozen";
          text = `Frozen. The rest of the bond, ${f(amt(bondToken, a.seized))}, went to the owner`;
        } else if (name === "Bonded") {
          kind = "bond";
          text = `Agent posted ${f(amt(bondToken, a.amount))} of bond (${f(amt(bondToken, a.total))} in all)`;
        } else if (name === "LimitSet") {
          const sym = amt(a.token, 0n).sym, per = amt(a.token, a.maxPerTrade), day = amt(a.token, a.maxPerDay);
          text = !a.allowed ? `${sym} closed to the agent` : per.n >= NO_CAP && day.n >= NO_CAP ? `${sym} open, with no cap a trade or a day` : `Envelope for ${sym}: ${per.n >= NO_CAP ? "no cap" : f(per)} a trade, ${day.n >= NO_CAP ? "no cap" : f(day)} a day`;
        }
        else if (name === "TotalSet") text = `Lifetime cap for ${amt(a.token, 0n).sym}: ${f(amt(a.token, a.maxTotal))}`;
        else if (name === "EndSet") text = `Ends ${new Date(Number(a.endsAt as bigint) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
        else if (name === "ScoreRuleSet") text = `Score rule: tokens need ${a.line} or more`;
        else if (name === "ScoreSet") {
          kind = "score";
          text = `Signed score ${a.score} brought in for ${amt(a.token, 0n).sym}`;
        } else if (name === "AgentSet") text = `Agent set to ${String(a.agent).slice(0, 8)}…${String(a.agent).slice(-4)}`;
        else if (name === "Withdrawn") {
          kind = "withdraw";
          text = `Owner withdrew ${f(amt(a.token, a.amount))}`;
        }
        return { kind, text, block: l.blockNumber.toString(), at: times.get(l.blockNumber) ?? null, tx: l.transactionHash, i: l.logIndex };
      })
      .sort((x, y) => (BigInt(y.block) === BigInt(x.block) ? y.i - x.i : BigInt(y.block) > BigInt(x.block) ? 1 : -1))
      .slice(0, 300)
      .map(({ i, ...e }) => (void i, e));
    // one envelope per token the owner ever set a limit for, as it stands now
    const day = BigInt(Math.floor(Date.now() / 86_400_000));
    const limited = [...new Set(logs.filter((x) => x.name === "LimitSet" || x.name === "TotalSet").map((x) => String((x.l.args as { token: string }).token).toLowerCase()))];
    const envelopes = await Promise.all(
      limited.map(async (t) => {
        const [lim, today, max, spent] = await Promise.all([read<readonly [boolean, bigint, bigint]>("limits", [t]), read<bigint>("spentOnDay", [t, day]), read<bigint>("maxTotal", [t]).catch(() => 0n), read<bigint>("spentTotal", [t]).catch(() => 0n)]);
        const mt = meta.get(t) ?? { symbol: "?", decimals: 18 };
        const n = (v: bigint) => Number(v) / 10 ** mt.decimals;
        const cap = (v: bigint) => (n(v) >= NO_CAP ? null : n(v));
        return { token: t, symbol: mt.symbol, open: lim[0], perTrade: cap(lim[1]), perDay: cap(lim[2]), today: n(today), maxTotal: max > 0n ? cap(max) : null, spentTotal: n(spent) };
      }),
    );
    const bm = meta.get(bondToken.toLowerCase()) ?? { symbol: "?", decimals: 6 };
    const body = {
      block: head.toString(),
      mandate: m,
      owner: own,
      agent,
      frozen,
      strikes: Number(strikes),
      bond: { amount: Number(bond) / 10 ** bm.decimals, symbol: bm.symbol },
      endsAt: Number(endsAt) || null,
      minScore: Number(minScore) || null,
      rules: { maxSlippageBps: rules[0], hourFrom: rules[1], hourTo: rules[2], weekdaysOnly: rules[3], cooldown: rules[4], minBond: Number(rules[5]) / 10 ** bm.decimals, slashBps: rules[6], strikesToFreeze: rules[7] },
      envelopes: envelopes.filter((e) => e.open || e.spentTotal > 0),
      counts: { trades: events.filter((e) => e.kind === "trade").length, refused: events.filter((e) => e.kind === "refused").length },
      events,
    };
    cache.set(key, { at: Date.now(), body });
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    return Response.json(body);
  } catch (e) {
    if (e instanceof Error && e.message === "not a mandate") return Response.json({ error: "That address is not a Corbel mandate." }, { status: 404 });
    console.error("[api/agents/console]", redact(e));
    failedAt = Date.now();
    return Response.json({ error: "The chain did not answer." }, { status: 502 });
  } finally {
    g.release();
  }
}

/** A visitor's read goes ahead of the background warm-ups in the RPC queue; the server's own asks stay behind. */
// after a failed chain read, wait 10 minutes before trying again: a retry on every visit only adds load to busy nodes
let failedAt = 0;
export async function GET(req: Request) {
  if (Date.now() - failedAt < 600_000) return Response.json({ error: "The chain is busy. Try again in a few minutes." }, { status: 503 });
  const { asRequester } = await import("@/lib/guard");
  return asRequester(req, () => getAsVisitor(req));
}
