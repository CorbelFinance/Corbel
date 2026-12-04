"use client";

/**
 * Trade · orders on Elysium, from your own wallet (CorbelOrdersV4): limit, DCA or TWAP between HYPE and an Elysium token.
 * The input waits in the contract until a slice is due and a Uniswap v4 pool pays your floor; a keeper fills it in the
 * pool that pays most and takes a small tip from that slice; the output goes straight to you; you can cancel any time
 * for what is left. The floor is set from the best v4 pool's quote now, plus the premium you ask.
 */
import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData, formatUnits, parseUnits, type Hex } from "viem";
import { cx } from "@corbel/ui";
import { approveIfNeeded, niceError, ready, send, txLink } from "./walletTx";
import { useSession } from "./session";
import { useLinked } from "./wallet";

const NATIVE = "0x0000000000000000000000000000000000000000" as Hex;
const ABI = [
  { type: "function", name: "place", stateMutability: "payable", inputs: [{ type: "address" }, { type: "address" }, { type: "uint96" }, { type: "uint128" }, { type: "uint128" }, { type: "uint32" }, { type: "uint32" }, { type: "uint16" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "cancel", stateMutability: "nonpayable", inputs: [{ type: "uint256" }], outputs: [] },
] as const;
type O = { id: number; tokenIn: string; tokenOut: string; fillsLeft: number; fills: number; perFill: string; floor: string; interval: number; nextAt: number; tx: string };
type Cfg = { mode: "live" | "off"; contract?: Hex; tipBps?: number; orders?: O[]; error?: string };
type Tok = { address: string; symbol: string; decimals?: number };
type Q = { to?: { decimals: number }; routes?: { hops: { pool: string }[]; amountOut: string | null; ok: boolean }[]; error?: string };
const KINDS = { limit: { fills: 1, every: 0, label: "Limit" }, dca: { fills: 7, every: 86_400, label: "DCA, daily" }, twap: { fills: 6, every: 600, label: "TWAP, 10 min" } } as const;
type Kind = keyof typeof KINDS;

export function OrdersWalletEly() {
  const auth = useSession();
  const { linked } = useLinked();
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [mine, setMine] = useState<O[]>([]);
  const [toks, setToks] = useState<Tok[]>([]);
  const [tok, setTok] = useState<Tok | null>(null);
  const [sellHype, setSellHype] = useState(true);
  const [kind, setKind] = useState<Kind>("limit");
  const [amount, setAmount] = useState("0.1");
  const [premium, setPremium] = useState("2");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);

  const load = useCallback(async () => {
    const base = (await fetch("/api/orders/mine", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ mode: "off" }))) as Cfg;
    setCfg(base);
    if (base.mode === "live" && auth.address) {
      const m = (await fetch(`/api/orders/mine?owner=${auth.address}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null)) as Cfg | null;
      setMine(m?.orders ?? []);
    }
  }, [auth.address]);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);
  useEffect(() => {
    void fetch("/api/elysium/tokens")
      .then((r) => r.json())
      .then((j: { rows?: { address: string; symbol: string }[] }) => {
        const list = (j.rows ?? []).slice(0, 40).map((r) => ({ address: r.address, symbol: r.symbol }));
        setToks(list);
        setTok((t) => t ?? list[0] ?? null);
      })
      .catch(() => undefined);
  }, []);

  const tin = sellHype ? { address: NATIVE, symbol: "HYPE" } : tok;
  const tout = sellHype ? tok : { address: NATIVE, symbol: "HYPE" };

  async function place() {
    if (!auth.address || !cfg?.contract || !tin || !tout) return setMsg({ ok: false, text: "Sign in with your wallet first." });
    setBusy(true);
    setMsg(null);
    try {
      const k = KINDS[kind];
      // decimals and the floor: the best Uniswap v4 pool's quote for one slice (the contract fills in v4 pools only)
      const tip = BigInt(cfg.tipBps ?? 0);
      const dIn = tin.address === NATIVE ? 18 : ((await (await fetch(`/api/quote?from=${tin.address}&to=HYPE&amount=1`)).json()) as { from?: { decimals: number } }).from?.decimals ?? 18;
      const total = parseUnits(amount || "0", dIn);
      if (!(total > 0n)) throw new Error("Enter an amount above zero.");
      const per = total / BigInt(k.fills);
      const net = per - (per * tip) / 10_000n;
      const q = (await (await fetch(`/api/quote?from=${tin.address === NATIVE ? "HYPE" : tin.address}&to=${tout.address === NATIVE ? "HYPE" : tout.address}&amount=${formatUnits(net, dIn)}`)).json()) as Q;
      const v4 = (q.routes ?? []).filter((r) => r.ok && r.amountOut && r.hops.length === 1 && r.hops[0]!.pool.length === 66).sort((a, b) => (BigInt(b.amountOut!) > BigInt(a.amountOut!) ? 1 : -1))[0];
      if (!v4) throw new Error(q.error ?? "No Uniswap v4 pool of this pair takes the order right now.");
      const prem = BigInt(Math.round(Number(premium || "0") * 100));
      const floor = (BigInt(v4.amountOut!) * (10_000n + prem)) / 10_000n;
      const p = await ready(linked?.rdns, "elysium");
      const me = auth.address as Hex;
      if (tin.address !== NATIVE) await approveIfNeeded(p, me, tin.address, cfg.contract, per * BigInt(k.fills));
      const data = encodeFunctionData({ abi: ABI, functionName: "place", args: [tin.address as Hex, tout.address as Hex, BigInt(k.fills), per, floor, k.every, 0, Number(tip)] });
      const tx = await send(p, me, cfg.contract, data, "Placing the order", tin.address === NATIVE ? per * BigInt(k.fills) : undefined);
      setMsg({ ok: true, text: `Placed: ${k.fills} slice${k.fills > 1 ? "s" : ""} of ${formatUnits(per, dIn)} ${tin.symbol}, each only at ${formatUnits(floor, q.to?.decimals ?? 18)} ${tout.symbol} or more.`, tx });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "The order did not go through.") });
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: number) {
    if (!auth.address || !cfg?.contract) return;
    setBusy(true);
    try {
      const p = await ready(linked?.rdns, "elysium");
      const tx = await send(p, auth.address, cfg.contract, encodeFunctionData({ abi: ABI, functionName: "cancel", args: [BigInt(id)] }), "Cancelling");
      setMsg({ ok: true, text: `Order ${id} cancelled; what was left is back in your wallet.`, tx });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "Only the order's owner can cancel it.") });
    } finally {
      setBusy(false);
    }
  }

  if (!cfg) return <div className="h-40 animate-pulse rounded-lg bg-[#161616]" />;
  if (cfg.mode !== "live") return null;
  return (
    <section className="overflow-hidden rounded-lg border border-[#242424] bg-[#141414]">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <span className="text-[14px] font-semibold text-text">Orders on Elysium</span>
        <span className="font-mono text-[12px] text-muted">{`keeper tip ${(cfg.tipBps ?? 0) / 100}% of each slice · filled in the Uniswap v4 pool that pays most`}</span>
      </header>
      <div className="grid gap-px bg-[#242424] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="space-y-3 bg-[#141414] p-4">
          <div className="flex gap-1">
            {(Object.keys(KINDS) as Kind[]).map((k) => (
              <button key={k} type="button" onClick={() => setKind(k)} className={cx("h-8 rounded-md border px-3 text-[12.5px]", kind === k ? "border-leaf text-text" : "border-line text-muted")}>
                {KINDS[k].label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => setSellHype(true)} className={cx("h-8 rounded-md border px-3 font-mono text-[12.5px]", sellHype ? "border-leaf text-text" : "border-line text-muted")}>
              {`Buy ${tok?.symbol ?? "…"} with HYPE`}
            </button>
            <button type="button" onClick={() => setSellHype(false)} className={cx("h-8 rounded-md border px-3 font-mono text-[12.5px]", !sellHype ? "border-leaf text-text" : "border-line text-muted")}>
              {`Sell ${tok?.symbol ?? "…"} for HYPE`}
            </button>
          </div>
          <label className="block">
            <span className="text-[12px] text-muted">Token</span>
            <span className="mt-1 flex flex-wrap gap-1">
              {toks.slice(0, 14).map((t) => (
                <button key={t.address} type="button" onClick={() => setTok(t)} className={cx("h-7 rounded-md border px-2 font-mono text-[12px]", tok?.address === t.address ? "border-leaf text-text" : "border-line text-muted hover:text-text")}>
                  {t.symbol}
                </button>
              ))}
            </span>
          </label>
          <label className="block">
            <span className="text-[12px] text-muted">{`Total ${tin?.symbol ?? ""}`}</span>
            <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" className="mt-1 h-10 w-full rounded-lg border border-[#2a2a2a] bg-[#0b0b0b] px-3 font-mono text-[14px] text-text outline-none" />
          </label>
          <label className="block">
            <span className="text-[12px] text-muted">Fill only when the pool pays at least this much more than now, %</span>
            <input value={premium} onChange={(e) => setPremium(e.target.value.replace(/[^0-9.-]/g, ""))} inputMode="decimal" className="mt-1 h-10 w-full rounded-lg border border-[#2a2a2a] bg-[#0b0b0b] px-3 font-mono text-[14px] text-text outline-none" />
          </label>
          <button type="button" disabled={busy || !tok} onClick={() => void place()} className="h-11 w-full rounded-lg bg-leaf text-[14px] font-medium text-[#07130c] disabled:opacity-50">
            {busy ? "Waiting for your wallet…" : !auth.address ? "Sign in to place an order" : `Place: sell ${amount || 0} ${tin?.symbol ?? ""} for ${tout?.symbol ?? ""}`}
          </button>
          {msg && (
            <p className={`text-[12.5px] ${msg.ok ? "text-[#c9ccca]" : "text-flesh"}`}>
              {msg.text}{" "}
              {msg.tx && (
                <a href={txLink(msg.tx, "elysium")} target="_blank" rel="noreferrer noopener" className="text-muted hover:text-text">
                  View ↗
                </a>
              )}
            </p>
          )}
        </div>
        <ul className="max-h-[26rem] divide-y divide-line/60 overflow-y-auto bg-[#141414]">
          {mine.length === 0 && <li className="px-4 py-6 text-[13px] text-muted">{auth.address ? "No orders from this wallet on Elysium yet." : "Sign in to see your orders."}</li>}
          {mine.map((o) => (
            <li key={o.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-[13px]">
              <span className="min-w-0">
                <span className="block text-text">{`#${o.id} · ${o.fills > 1 ? `${o.fills - o.fillsLeft} of ${o.fills} slices` : "limit"} · ${o.perFill} ${o.tokenIn} → ${o.tokenOut}`}</span>
                <span className="block font-mono text-[11.5px] text-muted">{`floor ${o.floor} ${o.tokenOut}${o.fillsLeft ? ` · next from ${new Date(o.nextAt * 1000).toISOString().slice(5, 16).replace("T", " ")} UTC` : " · done"}`}</span>
              </span>
              {o.fillsLeft > 0 && (
                <button type="button" disabled={busy} onClick={() => void cancel(o.id)} className="rounded-md border border-line px-2.5 py-1 text-[12px] text-muted hover:text-flesh">
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
      <p className="border-t border-line px-4 py-2.5 text-[12px] text-muted">Your input waits in the contract; only a fill at your floor or better can move it, and only you can take it back. Not audited: start small.</p>
    </section>
  );
}
