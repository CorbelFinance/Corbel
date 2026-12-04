"use client";

/**
 * Swap on Robinhood Chain from your own wallet, and follow it block by block.
 *
 * 1. Plan: the server quotes again and builds the calls for exactly the route it shows (lib/rhSwap.ts), runs them all as
 *    if signed and says what arrives. A route that fails that run is never put in front of the wallet.
 * 2. Sign: each call in order (approval, Permit2, swap), in your wallet.
 * 3. Track: the transaction from sent to a block to confirmed, with the chain's newest block ticking beside it (read
 *    from your wallet's own node), then a receipt: where the money went hop by hop, what arrived against the quote, and
 *    the network fee in dollars. Kept in "My swaps".
 */
import { useEffect, useRef, useState } from "react";
import { cx } from "@corbel/ui";
import { formatUnits, type Hex } from "viem";
import { useLinked } from "./wallet";
import { saveAct } from "./activity";
import { hookName } from "./hooks";

type Provider = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
type Hop = { venue: "v2" | "v4" | "unwrap"; pool: string; from: string; to: string; fee: number | null; hooked: boolean; key?: { hooks: string; currency0: string; currency1: string } };
type QAsset = { address: string; symbol: string; decimals: number };
type QBody = { from: QAsset; to: QAsset; routes: { hops: Hop[]; amountOut: string | null; parts?: { share: number }[] }[]; best: number | null };
type Step = { kind: "approve" | "permit2" | "swap"; label: string; to: string; data: Hex; value: string };
type Plan = { route: number; note: string | null; via: string; router: string; amountIn: string; quoted: string; minOut: string; steps: Step[]; simulated: { ok: boolean; out: string | null; gas: number | null; reason: string | null } };
type Receipt = { status: string; blockNumber: string; transactionIndex: string; gasUsed: string; effectiveGasPrice?: string; logs: { address: string; topics: string[]; data: string }[] };

const CHAIN = 4663;
const EXPLORER = "https://robinhoodchain.blockscout.com/tx/";
const NATIVE = "0x0000000000000000000000000000000000000000";
const PM = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const V4_SWAP = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const CONFIRMS = 6;

function findProvider(rdns?: string): Promise<Provider | null> {
  return new Promise((done) => {
    let found: Provider | null = null;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ info: { rdns: string }; provider: Provider }>).detail;
      if (!found && (!rdns || d.info.rdns === rdns)) found = d.provider;
    };
    window.addEventListener("eip6963:announceProvider", on);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", on);
      done(found ?? (window as unknown as { ethereum?: Provider }).ethereum ?? null);
    }, 300);
  });
}

const n = (raw: string | bigint, d: number) => Number(formatUnits(BigInt(raw), d));
const fmt = (v: number) => (v === 0 ? "0" : Math.abs(v) >= 1000 ? v.toLocaleString("en", { maximumFractionDigits: 2 }) : Math.abs(v) >= 1 ? v.toLocaleString("en", { maximumFractionDigits: 4 }) : v.toPrecision(4));
const usd = (v: number) => (v < 0.01 ? "< $0.01" : `$${v.toLocaleString("en", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`);
const sym = (a: string, q: QBody) => (a.toLowerCase() === NATIVE ? "ETH" : a.toLowerCase() === q.from.address.toLowerCase() ? q.from.symbol : a.toLowerCase() === q.to.address.toLowerCase() ? q.to.symbol : a.toLowerCase() === "0x5fc5360d0400a0fd4f2af552add042d716f1d168" ? "USDG" : `${a.slice(0, 6)}…`);
const dec = (a: string, q: QBody) => (a.toLowerCase() === NATIVE ? 18 : a.toLowerCase() === q.from.address.toLowerCase() ? q.from.decimals : a.toLowerCase() === q.to.address.toLowerCase() ? q.to.decimals : a.toLowerCase() === "0x5fc5360d0400a0fd4f2af552add042d716f1d168" ? 6 : 18);
const int128 = (word: string) => {
  const v = BigInt(`0x${word}`);
  return v >= 1n << 127n ? v - (1n << 256n) : v;
};

type Flow = { label: string; sub: string; amount: string; tone: "in" | "pool" | "out" | "kept" };
/** Where the money went, read from the receipt: what left the wallet, each pool's swap, what arrived. */
function flowOf(r: Receipt, q: QBody, plan: Plan, me: string): { rows: Flow[]; got: number | null } {
  const route = q.routes[plan.route]!;
  const rows: Flow[] = [{ label: "Your wallet", sub: "sent", amount: `${fmt(n(plan.amountIn, q.from.decimals))} ${q.from.symbol}`, tone: "in" }];
  const swaps = r.logs.filter((l) => l.address.toLowerCase() === PM && l.topics[0] === V4_SWAP);
  let firstIn: number | null = null, lastOut: number | null = null;
  const split = !!route.parts;
  route.hops.forEach((h, i) => {
    if (h.venue === "unwrap") return;
    const hook = h.key?.hooks && !/^0x0{40}$/i.test(h.key.hooks) ? hookName(h.key.hooks) : null;
    const s = swaps.find((l) => l.topics[1]?.toLowerCase() === h.pool.toLowerCase());
    let amount = "";
    if (s && h.key) {
      const d = s.data.slice(2);
      const a0 = int128(d.slice(0, 64)), a1 = int128(d.slice(64, 128));
      const [inC, outC] = h.key.currency0.toLowerCase() === h.from.toLowerCase() ? [h.key.currency0, h.key.currency1] : [h.key.currency1, h.key.currency0];
      const [inA, outA] = h.key.currency0.toLowerCase() === h.from.toLowerCase() ? [a0, a1] : [a1, a0];
      const inV = Math.abs(n(inA < 0n ? -inA : inA, dec(inC, q))), outV = Math.abs(n(outA < 0n ? -outA : outA, dec(outC, q)));
      // a split: the pools run side by side, so what went in and what came out are their sums
      if (split) {
        firstIn = (firstIn ?? 0) + inV;
        lastOut = (lastOut ?? 0) + outV;
      } else {
        if (i === 0) firstIn = inV;
        if (i === route.hops.length - 1) lastOut = outV;
      }
      amount = `${fmt(inV)} ${sym(inC, q)} → ${fmt(outV)} ${sym(outC, q)}`;
    }
    rows.push({ label: `${h.venue === "v4" ? "Uniswap v4" : "V2"} pool ${h.pool.slice(0, 8)}…`, sub: `${split ? `${Math.round((route.parts![i]?.share ?? 0) * 100)}% of the trade` : `hop ${i + 1}`}${hook ? ` · hook: ${hook}` : ""}${h.fee !== null ? ` · fee ${Number((h.fee / 10_000).toPrecision(2))}%` : ""}`, amount, tone: "pool" });
  });
  // what arrived: the token's transfers to the wallet in this transaction (ETH: the last pool's payout)
  let got: number | null = null;
  if (q.to.address.toLowerCase() !== NATIVE) {
    const tin = r.logs.filter((l) => l.address.toLowerCase() === q.to.address.toLowerCase() && l.topics[0] === TRANSFER && `0x${(l.topics[2] ?? "").slice(26)}`.toLowerCase() === me.toLowerCase());
    if (tin.length) got = tin.reduce((s, l) => s + n(BigInt(l.data), q.to.decimals), 0);
  } else {
    // ETH out: the payout of the last pool (of every pool, for a split)
    let sum = 0, seen = false;
    for (const h of split ? route.hops : [route.hops[route.hops.length - 1]!]) {
      const s = swaps.find((l) => l.topics[1]?.toLowerCase() === h.pool.toLowerCase());
      if (!s || !h.key) continue;
      const d = s.data.slice(2);
      const v = h.key.currency0.toLowerCase() === NATIVE ? int128(d.slice(0, 64)) : int128(d.slice(64, 128));
      sum += Math.abs(n(v < 0n ? -v : v, 18));
      seen = true;
    }
    if (seen) got = sum;
  }
  // what stayed on the way: before the first pool (a hook's or router's cut of the input) and after the last one
  const sent = n(plan.amountIn, q.from.decimals);
  if (firstIn !== null && sent - firstIn > sent * 1e-6) rows.splice(1, 0, { label: "Kept before the pool", sub: `${(((sent - firstIn) / sent) * 100).toFixed(2)}% of what you sent (hook or router fee)`, amount: `${fmt(sent - firstIn)} ${q.from.symbol}`, tone: "kept" });
  if (lastOut !== null && got !== null && lastOut - got > lastOut * 1e-6) rows.push({ label: "Kept on the way out", sub: `${(((lastOut - got) / lastOut) * 100).toFixed(2)}% of the pool's payout (hook fee or token tax)`, amount: `${fmt(lastOut - got)} ${q.to.symbol}`, tone: "kept" });
  rows.push({ label: "Your wallet", sub: "received", amount: got !== null ? `${fmt(got)} ${q.to.symbol}` : `see the transaction`, tone: "out" });
  return { rows, got };
}

type Track = {
  stage: "plan" | "sign" | "sent" | "block" | "confirmed" | "failed";
  plan?: Plan;
  q?: QBody;
  approvals: { label: string; hash: string }[];
  hash?: string;
  sentAt?: number;
  sentHead?: number;
  head?: number;
  receipt?: Receipt;
  flow?: { rows: Flow[]; got: number | null };
  ethUsd?: number | null;
  error?: string;
};

export function RhSwapButton({ from, to, amount, slippage = 0.01 }: { from: string; to: string; amount: string; slippage?: number }) {
  const { linked } = useLinked();
  const [t, setT] = useState<Track | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const prov = useRef<Provider | null>(null);
  const [now, setNow] = useState(0);

  // the chain's newest block, from the wallet's own node, while a swap is on its way and a few blocks after
  useEffect(() => {
    if (!t?.hash || t.stage === "failed" || (t.stage === "confirmed" && t.receipt && t.head !== undefined && t.head - Number(t.receipt.blockNumber) + 1 >= CONFIRMS)) return;
    let off = false;
    const tick = async () => {
      const p = prov.current;
      if (!p || off) return;
      try {
        const head = Number((await p.request({ method: "eth_blockNumber" })) as string);
        setNow(Date.now());
        setT((x) => (x ? { ...x, head } : x));
      } catch {
        /* the next tick tries again */
      }
    };
    void tick();
    const id = setInterval(() => void tick(), 1000);
    return () => {
      off = true;
      clearInterval(id);
    };
  }, [t?.hash, t?.stage, t?.receipt, t?.head]);

  async function go(confirmed = false) {
    try {
      if (!linked || linked.via !== "wallet") throw new Error("Connect a wallet first (top right).");
      // 1. the plan: the exact route, run as if signed
      setBusy("Checking the route as if signed");
      let plan: Plan, q: QBody;
      if (confirmed && t?.plan && t.q) {
        plan = t.plan;
        q = t.q;
      } else {
        const r = await fetch(`/api/swap/plan?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&amount=${encodeURIComponent(amount)}&slippage=${slippage}&wallet=${linked.address}`, { cache: "no-store" });
        const j = (await r.json()) as { plan?: Plan; quote?: QBody; error?: string };
        if (!r.ok || !j.plan || !j.quote) throw new Error(j.error ?? "No plan for this swap right now.");
        plan = j.plan;
        q = j.quote;
        setT({ stage: "plan", plan, q, approvals: [] });
        if (!plan.simulated.ok) throw new Error(`Not sent: it fails when run as if signed. ${plan.simulated.reason ?? ""}`.trim());
        // a different route than the one shown as best: say so and let the person decide
        if (plan.note) {
          setBusy(null);
          return;
        }
      }
      // 2. the wallet, on Robinhood Chain
      setBusy("Opening your wallet");
      const p = await findProvider(linked.rdns);
      if (!p) throw new Error("No wallet found in this browser.");
      prov.current = p;
      const me = ((await p.request({ method: "eth_requestAccounts" })) as string[])[0]?.toLowerCase();
      if (me && me !== linked.address.toLowerCase()) throw new Error("Your wallet is on another address than the one linked here. Switch it in the wallet.");
      const chain = Number((await p.request({ method: "eth_chainId" })) as string);
      if (chain !== CHAIN) {
        setBusy("Switching your wallet to Robinhood Chain");
        try {
          await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${CHAIN.toString(16)}` }] });
        } catch {
          await p.request({ method: "wallet_addEthereumChain", params: [{ chainId: `0x${CHAIN.toString(16)}`, chainName: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"], blockExplorerUrls: ["https://robinhoodchain.blockscout.com"] }] });
        }
      }
      const wait = async (hash: string): Promise<Receipt> => {
        for (let i = 0; i < 300; i++) {
          const r = (await p.request({ method: "eth_getTransactionReceipt", params: [hash] })) as Receipt | null;
          if (r) return r;
          await new Promise((res) => setTimeout(res, 1000));
        }
        throw new Error("Still unconfirmed after 5 minutes. Nothing was sent again: check the explorer before you sign another swap, or the second one may fill too.");
      };
      // 3. approvals first, each waited for
      const approvals: Track["approvals"] = [];
      for (const s of plan.steps.filter((x) => x.kind !== "swap")) {
        setBusy(`${s.label}: confirm in your wallet`);
        setT((x) => (x ? { ...x, stage: "sign" } : x));
        const h = (await p.request({ method: "eth_sendTransaction", params: [{ from: linked.address, to: s.to, data: s.data, value: `0x${BigInt(s.value).toString(16)}` }] })) as string;
        approvals.push({ label: s.label, hash: h });
        setT((x) => (x ? { ...x, approvals: [...approvals] } : x));
        setBusy(`${s.label}: waiting for its block`);
        const r = await wait(h);
        if (r.status !== "0x1") throw new Error(`${s.label} failed on chain.`);
      }
      // 4. the swap
      const swap = plan.steps.find((x) => x.kind === "swap")!;
      setBusy("Confirm the swap in your wallet");
      setT((x) => (x ? { ...x, stage: "sign" } : x));
      const sentHead = Number((await p.request({ method: "eth_blockNumber" })) as string);
      const hash = (await p.request({ method: "eth_sendTransaction", params: [{ from: linked.address, to: swap.to, data: swap.data, value: `0x${BigInt(swap.value).toString(16)}` }] })) as string;
      const quotedH = formatUnits(BigInt(plan.quoted), q.to.decimals);
      const act = { at: Date.now(), hash, from: q.from.symbol, to: q.to.symbol, amount, quoted: quotedH, got: null as string | null, status: "pending" as const };
      saveAct(act);
      setT((x) => (x ? { ...x, stage: "sent", hash, sentAt: Date.now(), sentHead, head: sentHead } : x));
      setBusy("Waiting for a block");
      const ethUsd = fetch("/api/quote?from=ETH&to=USDG&amount=1").then((r) => r.json()).then((j: { routes?: { amountOut: string | null }[]; best?: number | null }) => (j.best != null && j.routes?.[j.best]?.amountOut ? Number(j.routes[j.best]!.amountOut) / 1e6 : null)).catch(() => null);
      const r = await wait(hash);
      void fetch("/api/t/swap", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: hash }), keepalive: true }).catch(() => undefined);
      if (r.status !== "0x1") {
        saveAct({ ...act, status: "failed" });
        throw new Error("The swap reverted on chain: most often the price moved past your minimum. Nothing left your wallet except the network fee.");
      }
      const flow = flowOf(r, q, plan, linked.address);
      saveAct({ ...act, got: flow.got !== null ? String(flow.got) : null, status: "done" });
      void fetch("/api/rewards/swap", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: hash }) }).catch(() => undefined);
      setT((x) => (x ? { ...x, stage: "confirmed", receipt: r, flow } : x));
      window.dispatchEvent(new Event("corbel:swapped"));
      setBusy(null);
      const price = await ethUsd;
      setT((x) => (x ? { ...x, ethUsd: price } : x));
    } catch (e) {
      const m = (e as { message?: string }).message ?? "The swap did not go through.";
      setBusy(null);
      // a gateway page instead of JSON (a timeout upstream) is never shown raw (2026-11-30: "Unexpected token '<'")
      const human = /Unexpected token|not valid JSON|Failed to fetch|NetworkError|Load failed/i.test(m) ? "The server did not answer in time. Nothing was sent: try again in a minute." : m;
      setT((x) => ({ ...(x ?? { approvals: [] }), stage: "failed", error: /reject|denied|cancel/i.test(m) ? "You cancelled it in the wallet. Nothing was sent." : human }));
    }
  }

  const plan = t?.plan, q = t?.q;
  const inBlock = t?.receipt ? Number(t.receipt.blockNumber) : null;
  const conf = inBlock !== null && t?.head !== undefined ? Math.max(1, t.head - inBlock + 1) : 0;
  const waitedBlocks = t?.sentHead !== undefined && t?.head !== undefined ? Math.max(0, t.head - t.sentHead) : 0;
  const feeEth = t?.receipt ? (Number(BigInt(t.receipt.gasUsed)) * Number(BigInt(t.receipt.effectiveGasPrice ?? "0x0"))) / 1e18 : null;
  const quoted = plan && q ? n(plan.quoted, q.to.decimals) : null;
  const vsQuote = t?.flow?.got != null && quoted ? t.flow.got / quoted - 1 : null;
  const route = plan && q ? q.routes[plan.route] : null;

  return (
    <div className="mt-3">
      <button type="button" onClick={() => void go(!!plan?.note && t?.stage === "plan")} disabled={!!busy || !(Number(amount) > 0)} className={cx("ibtn h-11 w-full", busy && "swap-busy")}>
        {busy ?? (plan?.note && t?.stage === "plan" ? "Sign this route instead" : "Swap with my wallet")}
      </button>
      {plan?.note && t?.stage === "plan" && <p className="mt-2 rounded-xl border border-[#c9a441]/40 bg-[#c9a441]/10 px-3 py-2 text-[13px] text-text">{plan.note}</p>}

      {t && (t.stage !== "plan" || !plan?.note) && (
        <ol aria-label="Swap progress" className="swap-track mt-3 space-y-0 rounded-xl border border-line bg-[#101010] p-3">
          <TrackRow on done={!!plan?.simulated.ok} bad={!!plan && !plan.simulated.ok} title="Route checked" detail={plan ? (plan.simulated.ok ? `Runs as if signed: about ${fmt(n(plan.simulated.out ?? plan.quoted, q!.to.decimals))} ${q!.to.symbol}, at least ${fmt(n(plan.minOut, q!.to.decimals))}` : plan.simulated.reason ?? "Fails as if signed") : "Quoting again at the latest block"} sub={plan ? `${plan.via}${route ? ` · ${route.hops.filter((h) => h.venue !== "unwrap").map((h) => (h.key?.hooks && !/^0x0{40}$/i.test(h.key.hooks) ? `v4 · ${hookName(h.key.hooks)}` : h.venue === "v2" ? "V2" : "v4")).join(" → ")}` : ""}` : undefined} />
          {t.approvals.map((a) => (
            <TrackRow key={a.hash} on done title={a.label} detail="Confirmed" link={a.hash} />
          ))}
          {(t.stage === "sign" || t.hash || (t.stage === "failed" && plan?.simulated.ok)) && <TrackRow on done={!!t.hash} bad={t.stage === "failed" && !t.hash} title="Signed in your wallet" detail={t.hash ? `${t.hash.slice(0, 10)}…${t.hash.slice(-6)}` : t.stage === "failed" ? t.error ?? "" : "Waiting for your signature"} link={t.hash} />}
          {t.hash && (
            <TrackRow
              on
              done={inBlock !== null}
              bad={t.stage === "failed"}
              live={inBlock === null && t.stage !== "failed"}
              title={inBlock !== null ? `In block #${inBlock.toLocaleString("en")}` : t.sentAt && now - t.sentAt > 30_000 ? "Unconfirmed so far" : "Waiting for a block"}
              detail={inBlock !== null ? `Position ${Number(t.receipt!.transactionIndex) + 1} in the block · ${Number(BigInt(t.receipt!.gasUsed)).toLocaleString("en")} gas${feeEth !== null ? ` · fee ${fmt(feeEth)} ETH${t.ethUsd ? ` (${usd(feeEth * t.ethUsd)})` : ""}` : ""}` : `Chain at block #${(t.head ?? 0).toLocaleString("en")} · ${waitedBlocks} block${waitedBlocks === 1 ? "" : "s"} since you signed · ${t.sentAt ? Math.max(0, Math.round((now - t.sentAt) / 1000)) : 0} s${t.sentAt && now - t.sentAt > 30_000 ? " · nothing was sent again; do not sign a second swap until this one lands" : ""}`}
            />
          )}
          {inBlock !== null && t.stage !== "failed" && <TrackRow on done={conf >= CONFIRMS} live={conf < CONFIRMS} title={conf >= CONFIRMS ? "Confirmed" : "Confirming"} detail={`${Math.min(conf, CONFIRMS)} of ${CONFIRMS} blocks on top · chain at #${(t.head ?? inBlock).toLocaleString("en")}`} last />}
          {t.stage === "failed" && t.hash && <TrackRow on bad title={(t.error ?? "").startsWith("Still unconfirmed") ? "Still unconfirmed" : "Not completed"} detail={t.error ?? ""} last />}
        </ol>
      )}

      {t?.flow && (
        <div className="swap-receipt mt-3 overflow-hidden rounded-xl border border-leaf/40 bg-leaf/[0.05]">
          <p className="flex items-center justify-between border-b border-leaf/20 px-3 py-2 text-[13px]">
            <span className="font-semibold text-text">Where the money went</span>
            {vsQuote !== null && <span className={cx("font-mono text-[12px]", vsQuote >= -0.0005 ? "text-leaf" : "text-flesh")}>{`${vsQuote >= 0 ? "+" : ""}${(vsQuote * 100).toFixed(2)}% vs quote`}</span>}
          </p>
          <ol className="relative px-3 py-2">
            {t.flow.rows.map((f, i) => (
              <li key={i} className="swap-flow-row relative grid grid-cols-[14px_1fr_auto] items-center gap-3 py-1.5" style={{ animationDelay: `${i * 0.12}s` }}>
                <span aria-hidden className={cx("relative z-10 h-3 w-3 rounded-full border-2", f.tone === "pool" ? "border-ui bg-[#101010]" : f.tone === "kept" ? "border-[#e0c46a] bg-[#101010]" : "border-leaf bg-leaf")} />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] text-text">{f.label}</span>
                  <span className="block truncate font-mono text-[11.5px] text-muted">{f.sub}</span>
                </span>
                <span className={cx("text-right font-mono text-[12.5px] tabular-nums", f.tone === "out" ? "text-leaf" : f.tone === "kept" ? "text-[#e0c46a]" : "text-text")}>{f.amount}</span>
              </li>
            ))}
            <span aria-hidden className="swap-flow-line absolute bottom-4 left-[17px] top-4 w-px bg-gradient-to-b from-leaf/70 via-ui/50 to-leaf/70" />
          </ol>
          {t.hash && (
            <a href={EXPLORER + t.hash} target="_blank" rel="noreferrer" className="block border-t border-leaf/20 px-3 py-2 font-mono text-[12px] text-ui underline decoration-ui/30 underline-offset-4 hover:decoration-ui">
              Open the transaction ↗
            </a>
          )}
        </div>
      )}
      {t?.stage === "failed" && !t.hash && !(t.stage === "failed" && plan?.simulated.ok) && <p className="mt-3 rounded-xl border border-flesh/40 bg-flesh-deep/40 px-3 py-2 text-[13px] text-text">{t.error}</p>}
      <p className="mt-2 text-[12px] leading-snug text-muted">
        {plan ? `Signs through ${plan.via}, on the route checked above.` : "Signs the route shown as best, through Uniswap's routers."} Every step runs as if signed before your wallet opens. Not audited. Start small.
      </p>
    </div>
  );
}

function TrackRow({ title, detail, sub, done, bad, live, link, last }: { on?: boolean; title: string; detail: string; sub?: string; done?: boolean; bad?: boolean; live?: boolean; link?: string; last?: boolean }) {
  return (
    <li className={cx("swap-step relative grid grid-cols-[18px_1fr] gap-3 pb-3", last && "pb-0")}>
      <span aria-hidden className="relative flex justify-center">
        <span className={cx("mt-1 h-3 w-3 rounded-full border-2 transition-colors duration-300", bad ? "border-flesh bg-flesh" : done ? "border-leaf bg-leaf" : live ? "swap-pulse border-leaf bg-transparent" : "border-line bg-transparent")} />
        {!last && <span className={cx("absolute bottom-[-12px] top-5 w-px", done ? "bg-leaf/60" : "bg-line")} />}
      </span>
      <span className="min-w-0">
        <span className={cx("block text-[13.5px] font-medium", bad ? "text-flesh" : "text-text")}>{title}</span>
        <span className="block break-words font-mono text-[12px] text-muted">
          {detail}
          {link && (
            <a href={EXPLORER + link} target="_blank" rel="noreferrer" className="ml-2 text-ui underline decoration-ui/30 underline-offset-4 hover:decoration-ui">
              tx ↗
            </a>
          )}
        </span>
        {sub && <span className="mt-0.5 block font-mono text-[11.5px] text-muted/80">{sub}</span>}
      </span>
    </li>
  );
}
