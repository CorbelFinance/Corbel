import { getClient, parseAddress, previewTx, redact } from "@corbel/data/chain";
import { buildReport } from "@/lib/reportSlots";
import { creatorRecord, launchCreator, launchTx, launcherHistory, poolLauncher, sameTicker, v4PoolsFor } from "@corbel/indexer";
import { proofsFor } from "@/lib/ledger";
import { NETWORK, NETWORK_ELY, PRICES, priceFor, canPay, canPayEly, decodeHeader, decodeHeaderEly, encodeResponse, paymentsOpen, paymentsOpenEly, payTo, requirements, requirementsEly, settle, settleEly, verify, verifyEly } from "@/lib/x402";
import { replay, replayElysium } from "@/lib/replay";
import { netOf } from "@/lib/net";
import { internalRequest } from "@/lib/guard";
import { charge, modelKeyOf } from "@/lib/credits";
import { freeCallsLeft, takeFreeCall } from "@/lib/freeCalls";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Pay per call over x402, for agents with no account and no key (lib/x402).
 *   GET  /api/x402/token?q=0x…    the token check
 *   GET  /api/x402/ledger?token=  a token's sealed verdicts with proofs
 *   POST /api/x402/preview        {from,to,value?,data?} what a transaction would move
 *   GET  /api/x402/replay?tx=0x…  a failed transaction read back call by call
 *   GET  /api/x402/swap?from=&to=&amount=&wallet=  the best signable route, run as if signed, returned unsigned
 * Without X-PAYMENT: 402 and what to sign. With a valid one: the payment is checked on chain without spending gas, the
 * tool runs, the payment settles and waits for its block, and only then the answer goes out, with X-PAYMENT-RESPONSE.
 * A tool that fails is never charged; a payment that does not settle never gets the answer.
 * Or, with no signature per call: Authorization: Bearer cm_... (a Corbel key). The same price comes out of the key
 * owner's Credits (the day's lock credit first), within the key's daily cap. Same rule: an error is never charged.
 */
async function run(tool: string, req: Request): Promise<unknown> {
  const u = new URL(req.url).searchParams;
  const client = getClient(process.env.RPC_URL);
  if (!client) throw new Error("paused");
  if (tool === "token") {
    const a = parseAddress(u.get("q") ?? "");
    if (!a) return { error: "Pass q=<token address>." };
    return buildReport(client, a, a, { v4PoolsFor, launcherHistory, sameTicker, poolLauncher, launchCreator, creatorRecord, launchTx });
  }
  if (tool === "replay") {
    const tx = (u.get("tx") ?? "").trim().toLowerCase();
    return /^0x[0-9a-f]{64}$/.test(tx) ? replay(tx) : { error: "Pass tx=<transaction hash>." };
  }
  if (tool === "whales" || tool === "radar") {
    // the same reads as the free pages, served to a paying bot without the per-visitor limits
    const qs = new URLSearchParams(u);
    const mod = tool === "whales" ? await import("@/app/api/whales/route") : await import("@/app/api/radar/route");
    const r = await mod.GET(internalRequest(`/api/${tool}${qs.size ? `?${qs.toString()}` : ""}`));
    if (!r.ok) throw new Error(`${tool} read failed`);
    return r.json();
  }
  if (tool === "swap") {
    // the same plan the site's swap signs (lib/rhSwap through /api/swap/plan): approvals and the swap, run as if signed
    const qs = new URLSearchParams({ from: u.get("from") ?? "", to: u.get("to") ?? "", amount: u.get("amount") ?? "", wallet: u.get("wallet") ?? "", slippage: u.get("slippage") ?? "0.01" });
    const mod = await import("@/app/api/swap/plan/route");
    const r = await mod.GET(internalRequest(`/api/swap/plan?${qs}`));
    const j = (await r.json()) as { error?: string };
    if (r.status >= 500) throw new Error("swap plan failed");
    return j;
  }
  if (tool === "ledger") {
    const a = parseAddress(u.get("token") ?? "");
    return a ? { token: a, verdicts: proofsFor(a) } : { error: "Pass token=<address>." };
  }
  const b = (await req.json().catch(() => null)) as { from?: string; to?: string; value?: string; data?: string } | null;
  const from = parseAddress(b?.from ?? ""), to = parseAddress(b?.to ?? "");
  if (!from || !to) return { error: "Give from and to." };
  return previewTx(client, { from, to, value: BigInt(b?.value || 0), data: (b?.data || "0x") as `0x${string}` });
}

/** The same tools on Elysium: the token check and the replay read Elysium; the ledger and the preview stay on Robinhood Chain. */
async function runEly(tool: string, req: Request): Promise<unknown> {
  const u = new URL(req.url).searchParams;
  if (tool === "token") {
    const a = parseAddress(u.get("q") ?? "");
    if (!a) return { error: "Pass q=<token address>." };
    const mod = await import("@/app/api/token/route");
    const r = await mod.GET(internalRequest(`/api/token?q=${a}&net=elysium`));
    if (!r.ok) throw new Error("token check failed");
    return r.json();
  }
  if (tool === "replay") {
    const tx = (u.get("tx") ?? "").trim().toLowerCase();
    return /^0x[0-9a-f]{64}$/.test(tx) ? replayElysium(tx) : { error: "Pass tx=<transaction hash>." };
  }
  return { error: `${tool} is paid on Robinhood Chain only; on Elysium the paid tools are token and replay.` };
}

/** x402 on Elysium: a USDC permit instead of EIP-3009 (lib/x402, the Elysium part). */
async function handleEly(req: Request, tool: string) {
  if (tool !== "token" && tool !== "replay") return Response.json({ error: "On Elysium the paid tools are token and replay." }, { status: 404 });
  if (!paymentsOpenEly()) return Response.json({ error: "Paid calls on Elysium are not open yet." }, { status: 503 });
  const h = decodeHeaderEly(req.headers.get("x-payment"));
  if (!h) return Response.json(requirementsEly(tool, req.url), { status: 402 });
  const bad = await verifyEly(h, tool);
  if (bad) return Response.json({ ...requirementsEly(tool, req.url), error: bad }, { status: 402 });
  const cannot = await canPayEly(h);
  if (cannot) return Response.json({ ...requirementsEly(tool, req.url), error: cannot }, { status: 402 });
  let body: unknown;
  try {
    body = await runEly(tool, req);
  } catch (e) {
    console.error("[x402] elysium", redact(e));
    return Response.json({ error: "Elysium did not answer. Nothing was charged: send the same request again in a minute." }, { status: 502 });
  }
  const s = await settleEly(h, tool);
  if ("error" in s) return Response.json({ ...requirementsEly(tool, req.url), error: s.error }, { status: 402 });
  return Response.json(body, { headers: { "x-payment-response": encodeResponse({ success: true, transaction: s.tx, network: NETWORK_ELY, payer: h.payload.permit.owner }) } });
}

/** The wallet an agent says it will pay from (?payer= or X-PAYER): the 402 then quotes that wallet's holder price. */
const payerHint = (req: Request) => new URL(req.url).searchParams.get("payer") ?? req.headers.get("x-payer");

/** Paid from Credits by a Corbel key: no signature per call. The key owner's holder price applies. */
async function handleKey(req: Request, tool: string) {
  const k = modelKeyOf(req);
  if ("error" in k) return Response.json({ error: k.error }, { status: k.status });
  if (PRICES[tool] === undefined) return Response.json({ error: "Unknown tool." }, { status: 404 });
  const price = priceFor(tool, k.owner).usdg;
  // free calls won in the paper league go first; they need no Credits
  const free = freeCallsLeft(k.owner) > 0;
  if (!free && k.left < price) return Response.json({ error: `This call costs $${price}; the key has $${k.left.toFixed(4)} left today.` }, { status: 402 });
  let body: unknown;
  try {
    body = await run(tool, req);
  } catch (e) {
    console.error("[x402] key", redact(e));
    return Response.json({ error: "The chain did not answer. Nothing was charged: send the same request again in a minute.", charged: false }, { status: 502 });
  }
  if (body && typeof body === "object" && "error" in body && Object.keys(body as object).length <= 2) return Response.json({ error: (body as { error: string }).error, charged: false }, { status: 400 });
  if (free && takeFreeCall(k.owner)) return Response.json(body, { headers: { "x-corbel-charged": "0", "x-corbel-free-calls-left": String(freeCallsLeft(k.owner)), "cache-control": "no-store" } });
  const took = charge(k.owner, "api", price, { key: k.hash, ref: `x402:${tool}` });
  return Response.json(body, { headers: { "x-corbel-charged": took.toFixed(4), "cache-control": "no-store" } });
}

async function handle(req: Request, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params;
  if (netOf(req) === "elysium") return handleEly(req, tool);
  if (!(tool in PRICES)) return Response.json({ error: `Unknown tool. Paid tools: ${Object.keys(PRICES).join(", ")}. The list is at /api/x402.` }, { status: 404 });
  if (/^Bearer\s+cm_/i.test(req.headers.get("authorization") ?? "")) return handleKey(req, tool);
  if (!paymentsOpen()) return Response.json({ error: "Paid calls are not open yet. The free API at /api works with per-minute limits." }, { status: 503 });
  const h = decodeHeader(req.headers.get("x-payment"));
  if (!h) return Response.json(requirements(tool, req.url, payerHint(req)), { status: 402 });
  const payer = h.payload?.authorization?.from ?? payerHint(req);
  const bad = await verify(h, tool, payTo()!);
  if (bad) return Response.json({ ...requirements(tool, req.url, payer), error: bad }, { status: 402 });
  // the payer can pay (a dry run, no gas), then the tool runs; only an answer that exists is charged for
  const cannot = await canPay(h);
  if (cannot) return Response.json({ ...requirements(tool, req.url, payer), error: cannot }, { status: 402 });
  let body: unknown;
  try {
    body = await run(tool, req);
  } catch (e) {
    console.error("[x402]", redact(e));
    return Response.json({ error: "The chain did not answer. Nothing was charged: send the same request again in a minute." }, { status: 502 });
  }
  // an answer that is only an error (a missing address, no route) is not charged: the payment is never settled
  if (body && typeof body === "object" && "error" in body && Object.keys(body as object).length <= 2) return Response.json({ error: (body as { error: string }).error, charged: false }, { status: 400 });
  const s = await settle(h, tool);
  if ("error" in s) return Response.json({ ...requirements(tool, req.url, payer), error: s.error }, { status: 402 });
  return Response.json(body, { headers: { "x-payment-response": encodeResponse({ success: true, transaction: s.tx, network: NETWORK, payer: h.payload.authorization.from }) } });
}

export const GET = handle;
export const POST = handle;
