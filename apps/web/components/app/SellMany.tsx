"use client";

/**
 * Trade · Sell many. Clear several holdings into ETH from your own wallet. On Robinhood Chain all of them go in ONE
 * transaction (lib/sellBatch.ts through /api/swap/sell-many): each token on its best route the swap can sign (Uniswap v4
 * or V2), each run first on its own as if signed so a token that cannot be sold, keeps most of the sale or costs more
 * in fees than it pays is left out with the reason; then an approval of Permit2 per token where none exists yet, one
 * signature for all of them, one sale. On Elysium each token is its own sale. Corbel never holds anything.
 */
import { useMemo, useState } from "react";
import { encodeAbiParameters, encodeFunctionData, formatUnits, parseAbi, type Hex } from "viem";
import { cx } from "@corbel/ui";
import { Instrument, Led, Seg } from "./kit";
import { linesOf, usePortfolio } from "./walletData";
import { useLinked } from "./wallet";
import { approveIfNeeded, niceError, ready, send, txLink } from "./walletTx";
import { useNet } from "./useNet";
import { SellManyDemo } from "./SellManyDemo";

const ROUTER = "0x89e5db8b5aa49aa85ac63f691524311aeb649eba";
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const NATIVE = "0x0000000000000000000000000000000000000000";
const DUST_USD = 10;
const SLIPS = [
  { id: "0.01", label: "1%" },
  { id: "0.03", label: "3%" },
  { id: "0.05", label: "5%" },
] as const;
const SELL = [{ type: "function", name: "swapExactTokensForETH", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], outputs: [{ type: "uint256[]" }] }] as const;

type Hop = { venue: string; from: string; to: string };
type Q = { routes: { hops: Hop[]; amountOut: string | null; ok: boolean; reason?: string | null }[]; best: number | null; impact: number | null; error?: string };
type Row = { token: string; symbol: string; raw: string; decimals: number; amount: number; usd: number };
type ElyPlan = { steps: { label: string; to: string; data: string; value: string }[]; simulated: { ok: boolean; reason: string | null }; error?: string };
type St = { quote?: { out: bigint; path: Hex[]; impact: number | null; via?: string | null; kept?: number | null } | { skip: string }; sell?: { state: "busy" | "done" | "error"; hash?: string; msg?: string } };
type Batch = {
  rows: { token: string; symbol: string; via: string | null; out: string | null; gas: number | null; keep: boolean; reason: string | null; kept: number | null }[];
  approvals: { token: string; label: string; to: string; data: Hex }[];
  permit: { domain: { name: string; chainId: number; verifyingContract: string }; details: { token: string; amount: string; expiration: number; nonce: number }[]; spender: string; sigDeadline: string } | null;
  commands: Hex;
  inputs: Hex[];
  deadline: string;
  simulated: { ok: boolean; out: string | null; gas: number | null; reason: string | null };
  gasPriceWei: string | null;
  error?: string;
};
const UR = "0x8876789976decbfcbbbe364623c63652db8c0904";
const EXEC = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const PERMIT_BATCH = [
  { type: "tuple", components: [{ type: "tuple[]", name: "details", components: [{ type: "address", name: "token" }, { type: "uint160", name: "amount" }, { type: "uint48", name: "expiration" }, { type: "uint48", name: "nonce" }] }, { type: "address", name: "spender" }, { type: "uint256", name: "sigDeadline" }] },
  { type: "bytes" },
] as const;

const eth = (wei: bigint) => Number(formatUnits(wei, 18)).toLocaleString("en-US", { maximumFractionDigits: 6 });

export function SellMany() {
  const { linked } = useLinked();
  const net = useNet();
  const ely = net === "elysium";
  const unit = ely ? "HYPE" : "ETH";
  const addr = linked?.via === "wallet" ? linked.address : null;
  const { p, err, busy } = usePortfolio(addr ? `/api/portfolio?address=${addr}` : null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [st, setSt] = useState<Record<string, St>>({});
  const [slip, setSlip] = useState<(typeof SLIPS)[number]["id"]>("0.03");
  const [phase, setPhase] = useState<"idle" | "quoting" | "selling">("idle");
  const [batch, setBatch] = useState<Batch | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [bErr, setBErr] = useState<string | null>(null);

  const rows: Row[] = useMemo(() => {
    if (!p) return [];
    const raw = new Map(p.holdings.map((h) => [h.token.toLowerCase(), h]));
    return linesOf(p)
      .lines.filter((l) => l.kind !== "base" && raw.has(l.token.toLowerCase()))
      .map((l) => {
        const h = raw.get(l.token.toLowerCase())!;
        return { token: h.token, symbol: l.symbol, raw: h.raw, decimals: h.decimals, amount: l.amount, usd: l.usd };
      })
      .sort((a, b) => a.usd - b.usd);
  }, [p]);
  const set = (t: string, s: Partial<St>) => setSt((x) => ({ ...x, [t]: { ...x[t], ...s } }));
  const toggle = (t: string) => setPick((x) => { const n = new Set(x); if (n.has(t)) n.delete(t); else n.add(t); return n; });

  async function quoteAll() {
    setPhase("quoting");
    if (!ely) {
      // Robinhood Chain: one plan for all of them, each sale already run as if signed from this wallet
      setBatch(null);
      setBErr(null);
      try {
        const items = rows.filter((x) => pick.has(x.token)).map((r) => ({ token: r.token, amount: formatUnits(BigInt(r.raw), r.decimals) }));
        const r = await fetch("/api/swap/sell-many", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: addr, slippage: Number(slip), items }) });
        const j = (await r.json()) as Batch;
        if (!r.ok || j.error) throw new Error(j.error ?? "No answer.");
        setBatch(j);
        setSt((x) => {
          const n = { ...x };
          for (const row of j.rows) n[row.token.toLowerCase()] = { quote: row.keep && row.out ? { out: BigInt(row.out), path: [], impact: null, via: row.via, kept: row.kept } : { skip: row.reason ?? "Left out." } };
          return n;
        });
      } catch (e) {
        setBErr((e as Error).message);
      } finally {
        setPhase("idle");
      }
      return;
    }
    for (const r of rows.filter((x) => pick.has(x.token))) {
      try {
        const q = (await (await fetch(`/api/quote?from=${r.token}&to=ETH&amount=${formatUnits(BigInt(r.raw), r.decimals)}`)).json()) as Q;
        const best = q.best !== null && !q.error ? q.routes[q.best] : null;
        if (!best?.ok || !best.amountOut) set(r.token, { quote: { skip: q.error ?? "No route fills it right now." } });
        // Elysium sells go through the Universal Router on any pool kind: the plan is made at sale time
        else if (ely) set(r.token, { quote: { out: BigInt(best.amountOut), path: [], impact: q.impact } });
        else if (best.hops.some((h) => h.venue !== "v2")) set(r.token, { quote: { skip: "Best route is a v4 pool: sell it in Swap." } });
        else set(r.token, { quote: { out: BigInt(best.amountOut), path: [r.token as Hex, ...best.hops.map((h) => (h.to === NATIVE ? WETH : h.to) as Hex)], impact: q.impact } });
      } catch {
        set(r.token, { quote: { skip: "The quote did not answer." } });
      }
    }
    setPhase("idle");
  }

  async function sellAll() {
    if (!addr) return;
    setPhase("selling");
    let p0;
    try {
      p0 = await ready(linked?.rdns, ely ? "elysium" : "robinhood");
    } catch (e) {
      setPhase("idle");
      return alert(niceError(e, "No wallet."));
    }
    if (!ely) {
      if (!batch?.simulated.ok) return setPhase("idle");
      const keep = batch.rows.filter((r) => r.keep).map((r) => r.token.toLowerCase());
      setBErr(null);
      try {
        for (const a of batch.approvals) {
          setStage(a.label);
          await send(p0, addr, a.to, a.data, a.label);
        }
        let commands = batch.commands,
          inputs = batch.inputs;
        if (batch.permit) {
          setStage(`Sign once: the router may take these ${batch.permit.details.length} tokens, for 30 minutes`);
          const typed = {
            types: {
              EIP712Domain: [{ name: "name", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
              PermitDetails: [{ name: "token", type: "address" }, { name: "amount", type: "uint160" }, { name: "expiration", type: "uint48" }, { name: "nonce", type: "uint48" }],
              PermitBatch: [{ name: "details", type: "PermitDetails[]" }, { name: "spender", type: "address" }, { name: "sigDeadline", type: "uint256" }],
            },
            primaryType: "PermitBatch",
            domain: batch.permit.domain,
            message: { details: batch.permit.details, spender: batch.permit.spender, sigDeadline: batch.permit.sigDeadline },
          };
          const sig = (await p0.request({ method: "eth_signTypedData_v4", params: [addr, JSON.stringify(typed)] })) as Hex;
          commands = `0x03${batch.commands.slice(2)}` as Hex;
          inputs = [encodeAbiParameters(PERMIT_BATCH, [{ details: batch.permit.details.map((d) => ({ token: d.token as Hex, amount: BigInt(d.amount), expiration: d.expiration, nonce: d.nonce })), spender: batch.permit.spender as Hex, sigDeadline: BigInt(batch.permit.sigDeadline) }, sig]), ...batch.inputs];
        }
        setStage(`Sell ${keep.length} token${keep.length === 1 ? "" : "s"} in one transaction`);
        for (const t of keep) set(t, { sell: { state: "busy" } });
        const hash = await send(p0, addr, UR, encodeFunctionData({ abi: EXEC, functionName: "execute", args: [commands, inputs, BigInt(batch.deadline)] }), "The sale");
        for (const t of keep) set(t, { sell: { state: "done", hash } });
        setBatch(null);
      } catch (e) {
        const msg = niceError(e, "Not sold.");
        setBErr(msg);
        for (const t of keep) set(t, { sell: { state: "error", msg } });
      } finally {
        setStage(null);
        setPhase("idle");
      }
      return;
    }
    for (const r of rows.filter((x) => pick.has(x.token))) {
      const q = st[r.token]?.quote;
      if (!q || "skip" in q || st[r.token]?.sell?.state === "done") continue;
      set(r.token, { sell: { state: "busy" } });
      if (ely) {
        try {
          // every step of the sale (approve, Permit2, swap) already run as if signed by the server; one pool that takes it
          const plan = (await (await fetch(`/api/elysium/swap?token=${r.token}&side=sell&amount=${formatUnits(BigInt(r.raw), r.decimals)}&slippage=${slip}&wallet=${addr}`)).json()) as ElyPlan;
          if (plan.error) throw new Error(plan.error);
          if (!plan.simulated.ok) throw new Error(plan.simulated.reason ?? "No pool takes this sale right now.");
          let hash = "";
          for (const step of plan.steps) {
            if (BigInt(step.value) !== 0n) throw new Error("A sale never sends HYPE: stopped.");
            hash = await send(p0, addr, step.to, step.data as Hex, step.label);
          }
          set(r.token, { sell: { state: "done", hash } });
        } catch (e) {
          set(r.token, { sell: { state: "error", msg: niceError(e, "Not sold.") } });
        }
        continue;
      }
      try {
        const amountIn = BigInt(r.raw);
        await approveIfNeeded(p0, addr, r.token, ROUTER, amountIn);
        const minOut = (q.out * BigInt(Math.round((1 - Number(slip)) * 10_000))) / 10_000n;
        const data = encodeFunctionData({ abi: SELL, functionName: "swapExactTokensForETH", args: [amountIn, minOut, q.path, addr as Hex, BigInt(Math.floor(Date.now() / 1000) + 600)] });
        const hash = await send(p0, addr, ROUTER, data, "The sale");
        set(r.token, { sell: { state: "done", hash } });
      } catch (e) {
        set(r.token, { sell: { state: "error", msg: niceError(e, "Not sold.") } });
      }
    }
    setPhase("idle");
  }

  const chosen = rows.filter((r) => pick.has(r.token));
  const stOf = (t: string) => st[t] ?? st[t.toLowerCase()];
  const ready2 = chosen.filter((r) => { const q = stOf(r.token)?.quote; return q && !("skip" in q) && stOf(r.token)?.sell?.state !== "done"; });
  const expect = !ely && batch?.simulated.ok && batch.simulated.out ? BigInt(batch.simulated.out) : ready2.reduce((s, r) => s + ((stOf(r.token)?.quote as { out: bigint }).out ?? 0n), 0n);
  const sold = rows.filter((r) => stOf(r.token)?.sell?.state === "done").length;

  return (
    <Instrument
      code="T-41"
      title="Sell many at once"
      busy={busy || phase !== "idle"}
      status={<Led tone={addr ? "on" : "off"} label={addr ? (sold ? `${sold} sold` : `${rows.length} tokens held`) : "Connect a wallet"} />}
      foot={<span>{ely ? "Each sale is its own transaction in your wallet on Elysium, through Uniswap's Universal Router on any pool kind; every step is run as if signed before you sign. Not audited: start small." : "All of them in one transaction through Uniswap's Universal Router, on v4 and V2 pools, each with its own minimum (quote − slippage). A token needs one approval of Permit2 the first time; then one signature covers all of them. Not audited: start small."}</span>}
    >
      {!addr ? (
        ely ? <p className="p-5 text-[14px] text-muted">Connect your wallet from the top bar: the list of what you hold appears here.</p> : <SellManyDemo />
      ) : err ? (
        <p className="p-5 text-[14px] text-flesh">{err}</p>
      ) : !p ? (
        <p className="caret p-5 font-mono text-[13px] text-muted">Reading your holdings</p>
      ) : rows.length === 0 ? (
        <p className="p-5 text-[14px] text-muted">{ely ? "No Elysium tokens to sell besides HYPE in this wallet." : "No tokens to sell besides ETH and USDG in what Corbel read this week."}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
            <button type="button" onClick={() => setPick(new Set(rows.filter((r) => r.usd < DUST_USD).map((r) => r.token)))} className="ibtn-ghost h-9 px-3">{`Pick all under $${DUST_USD}`}</button>
            <button type="button" onClick={() => setPick(new Set())} className="ibtn-ghost h-9 px-3">Clear</button>
            <span className="ml-auto text-[12px] text-muted">Slippage</span>
            <Seg label="Slippage" value={slip} options={SLIPS} onChange={setSlip} />
          </div>
          <div className="max-h-[30rem] overflow-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-[13.5px]">
              <thead className="sticky top-0 bg-bg">
                <tr className="border-b border-line text-[12px] uppercase tracking-[0.08em] text-muted">
                  {["", "Token", "You hold", "Value", "You get", ""].map((h, i) => (
                    <th key={i} scope="col" className="px-4 py-2.5 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const s = st[r.token] ?? st[r.token.toLowerCase()];
                  const q = s?.quote;
                  return (
                    <tr key={r.token} className={cx("border-b border-line/50", pick.has(r.token) && "bg-[color-mix(in_oklab,var(--leaf)_5%,transparent)]")}>
                      <td className="px-4 py-2.5">
                        <input type="checkbox" aria-label={`Sell ${r.symbol}`} checked={pick.has(r.token)} onChange={() => toggle(r.token)} disabled={phase !== "idle"} className="h-4 w-4 accent-[var(--leaf)]" />
                      </td>
                      <td className="px-4 py-2.5 font-mono text-text">{r.symbol}</td>
                      <td className="px-4 py-2.5 font-mono text-muted">{r.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                      <td className="px-4 py-2.5 font-mono text-text">{`$${r.usd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`}</td>
                      <td className="px-4 py-2.5 font-mono">
                        {!q ? <span className="text-muted">—</span> : "skip" in q ? <span className="text-[12.5px] text-amber">{q.skip}</span> : (
                          <span className="text-text">
                            {`${eth(q.out)} ${unit}`}
                            {q.via && <span className="ml-2 text-[12px] text-muted">{q.via}</span>}
                            {q.kept != null && <span className="ml-2 text-[12px] text-amber">{`keeps ${(q.kept * 100).toFixed(1)}%`}</span>}
                            {q.impact != null && <span className="ml-2 text-[12px] text-muted">{`${(q.impact * 100).toFixed(1)}% impact`}</span>}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[12.5px]">
                        {s?.sell?.state === "busy" && <span className="text-text">Confirm in wallet…</span>}
                        {s?.sell?.state === "done" && <a href={txLink(s.sell.hash!, net)} target="_blank" rel="noreferrer" className="text-leaf underline underline-offset-4">Sold ↗</a>}
                        {s?.sell?.state === "error" && <span className="text-flesh">{s.sell.msg}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-line p-4">
            <button type="button" disabled={!chosen.length || phase !== "idle"} onClick={() => void quoteAll()} className="ibtn-ghost h-11 px-5">
              {phase === "quoting" ? "Quoting…" : `Quote ${chosen.length || ""}`.trim()}
            </button>
            <button type="button" disabled={!ready2.length || phase !== "idle"} onClick={() => void sellAll()} className="ibtn h-11 px-5">
              {phase === "selling" ? (ely ? "Selling one by one…" : "Selling…") : ready2.length ? `Sell ${ready2.length} for ~${eth(expect)} ${unit}` : "Sell"}
            </button>
            <p className="text-[12.5px] text-muted">
              {stage ??
                (ely
                  ? "Your wallet asks once per token to approve (if needed) and once to sell."
                  : batch?.simulated.ok
                    ? `${batch.approvals.length ? `${batch.approvals.length} approval${batch.approvals.length === 1 ? "" : "s"}, then ` : ""}${batch.permit ? "one signature, then " : ""}one transaction for all ${ready2.length}${batch.gasPriceWei && batch.simulated.gas ? ` · network fee about ${eth(BigInt(batch.gasPriceWei) * BigInt(batch.simulated.gas))} ${unit}` : ""}.`
                    : batch && !batch.simulated.ok
                      ? (batch.simulated.reason ?? "Nothing to sell.")
                      : "Quote first: every sale is run as if signed before anything is asked of your wallet.")}
            </p>
            {bErr && <p className="w-full text-[12.5px] text-flesh">{bErr}</p>}
          </div>
        </>
      )}
    </Instrument>
  );
}
