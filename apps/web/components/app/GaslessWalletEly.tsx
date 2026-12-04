"use client";

/**
 * Trade · swap without gas on Elysium: sell USDC for HYPE with an empty HYPE balance. Your wallet signs two messages (a
 * USDC permit for exactly the amount, and the swap: the v4 pool, the floor, the relayer fee, the deadline); the relayer
 * sends them and pays the gas, and the contract pays it the signed fee. The pool is the one that pays most among those
 * the relayer can afford to send (its swap gas is measured first). Nothing here can change the pool, floor or fee.
 */
import { useEffect, useState } from "react";
import { encodeAbiParameters, formatUnits, keccak256, parseEther, parseUnits, type Hex } from "viem";
import { niceError, ready, txLink } from "./walletTx";
import { useSession } from "./session";
import { useLinked } from "./wallet";

const USDC = "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65" as Hex;
type Cfg = { mode: "live" | "off"; contract?: Hex; minFee?: string | null; maxGas?: string | null; relayer?: boolean; error?: string };
type Row = { pool: string; with: string; out: number | null; gas?: number | null };
type Key = { currency0: Hex; currency1: Hex; fee: number; tickSpacing: number; hooks: Hex };
const KEY_T = [{ type: "tuple", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] }] as const;

/** The clock, read when the swap is signed (never during a render). */
const nowMs = () => Date.now();
const nowSec = () => Math.floor(nowMs() / 1000);

export function GaslessWalletEly() {
  const auth = useSession();
  const { linked } = useLinked();
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [amt, setAmt] = useState("5");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  useEffect(() => {
    fetch("/api/gasless/relay", { cache: "no-store" }).then((r) => r.json()).then(setCfg).catch(() => setCfg({ mode: "off", error: "Not answering." }));
  }, []);
  const fee = cfg?.minFee ? BigInt(cfg.minFee) : 0n;
  const amountIn = (() => {
    try {
      return parseUnits(amt || "0", 6);
    } catch {
      return 0n;
    }
  })();

  async function go() {
    if (!auth.address || !cfg?.contract) return setMsg({ ok: false, text: "Sign in with your wallet first." });
    setBusy(true);
    setMsg(null);
    try {
      const me = auth.address as Hex;
      // the pool: native HYPE pools of USDC, quoted by running the sale at the latest block, each with its swap gas
      const q = (await (await fetch(`/api/elysium/quote?token=${USDC}&side=sell&amount=${formatUnits(amountIn - fee, 6)}`)).json()) as { quotes?: Row[]; error?: string };
      const cap = Number(cfg.maxGas ?? 3_000_000) - 300_000;
      const best = (q.quotes ?? []).filter((r) => r.out !== null && r.pool.length === 66 && r.with === "HYPE" && (r.gas ?? Infinity) <= cap).sort((a, b) => b.out! - a.out!)[0];
      if (!best) throw new Error(q.error ?? "No HYPE pool of USDC takes this sale at a gas cost the relayer can cover right now.");
      const k = (await (await fetch(`/api/elysium/poolkey?id=${best.pool}`)).json()) as { key?: Key; error?: string };
      if (!k.key) throw new Error(k.error ?? "The pool could not be read.");
      const key = k.key;
      const minOut = (parseEther(best.out!.toFixed(18)) * 99n) / 100n;
      const p = await ready(linked?.rdns, "elysium");
      const nonce = BigInt((await p.request({ method: "eth_call", params: [{ to: USDC, data: `0x7ecebe00${me.slice(2).toLowerCase().padStart(64, "0")}` }, "latest"] })) as string);
      const deadline = BigInt(nowSec() + 600);
      const intentNonce = BigInt(nowMs());
      const poolHash = keccak256(encodeAbiParameters(KEY_T, [key]));
      const intent = { owner: me, tokenIn: USDC, amountIn, poolHash, minOut, fee, deadline, nonce: intentNonce };
      const typed = (domain: object, types: object, primaryType: string, message: object) =>
        JSON.stringify({ domain, types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }], ...types }, primaryType, message }, (_, v) => (typeof v === "bigint" ? v.toString() : v));
      // Elysium's USDC signs permits under the domain name "USDC", version "1" (checked against its DOMAIN_SEPARATOR)
      const permitSig = (await p.request({
        method: "eth_signTypedData_v4",
        params: [me, typed({ name: "USDC", version: "1", chainId: 99901, verifyingContract: USDC }, { Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] }, "Permit", { owner: me, spender: cfg.contract, value: amountIn, nonce, deadline })],
      })) as Hex;
      const intentSig = (await p.request({
        method: "eth_signTypedData_v4",
        params: [me, typed({ name: "Corbel gasless", version: "2", chainId: 99901, verifyingContract: cfg.contract }, { Intent: [{ name: "owner", type: "address" }, { name: "tokenIn", type: "address" }, { name: "amountIn", type: "uint256" }, { name: "poolHash", type: "bytes32" }, { name: "minOut", type: "uint256" }, { name: "fee", type: "uint256" }, { name: "deadline", type: "uint256" }, { name: "nonce", type: "uint256" }] }, "Intent", intent)],
      })) as Hex;
      const split = (s: Hex) => ({ r: `0x${s.slice(2, 66)}`, s: `0x${s.slice(66, 130)}`, v: parseInt(s.slice(130, 132), 16) < 27 ? parseInt(s.slice(130, 132), 16) + 27 : parseInt(s.slice(130, 132), 16) });
      const a = split(intentSig), b = split(permitSig);
      const body = JSON.stringify({ intent: { ...intent, amountIn: amountIn.toString(), minOut: minOut.toString(), fee: fee.toString(), deadline: deadline.toString(), nonce: intentNonce.toString() }, key, v: a.v, r: a.r, s: a.s, pv: b.v, pr: b.r, ps: b.s });
      const r = await fetch("/api/gasless/relay", { method: "POST", headers: { "content-type": "application/json" }, body });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; tx?: string; error?: string };
      if (!r.ok || !j.ok) throw new Error(j.error ?? "The relayer refused it.");
      setMsg({ ok: true, text: `Swapped with no gas. At least ${formatUnits(minOut, 18)} HYPE reached your wallet; the relayer took ${formatUnits(fee, 6)} USDC.`, tx: j.tx });
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "The swap did not go through.") });
    } finally {
      setBusy(false);
    }
  }

  if (!cfg) return <div className="h-40 animate-pulse rounded-lg bg-[#161616]" />;
  if (cfg.mode !== "live") return null;
  return (
    <section className="overflow-hidden rounded-lg border border-[#242424] bg-[#141414]">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <span className="text-[14px] font-semibold text-text">Swap without gas on Elysium</span>
        <span className={`rounded-md px-2 py-0.5 text-[12px] ${cfg.relayer ? "bg-leaf/15 text-leaf" : "bg-[#1f1f1f] text-muted"}`}>{cfg.relayer ? "Relayer online" : "Relayer offline"}</span>
      </header>
      <div className="space-y-3 p-4">
        <label className="block">
          <span className="text-[12px] text-muted">Sell USDC for HYPE</span>
          <span className="mt-1 flex h-11 items-center rounded-lg border border-[#2a2a2a] bg-[#0f0f0f] px-3">
            <input value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" className="w-full bg-transparent font-mono text-[16px] text-text outline-none" />
            <span className="font-mono text-[12px] text-muted">USDC</span>
          </span>
        </label>
        <p className="text-[12.5px] text-muted">{`Relayer fee ${formatUnits(fee, 6)} USDC, taken from the amount. Floor: 1% under the best HYPE pool's quote at the moment you sign.`}</p>
        <button type="button" disabled={busy || !cfg.relayer || !(amountIn > fee)} onClick={() => void go()} className="h-11 w-full rounded-lg bg-leaf font-medium text-[14px] text-[#07130c] disabled:opacity-50">
          {busy ? "Sign the two messages in your wallet…" : !auth.address ? "Sign in to swap" : "Sign and swap, no HYPE needed"}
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
        <p className="text-[12px] text-muted">Two signatures, no transaction from you. The relayer cannot change the pool, the floor or the fee: they are signed. Not audited: start small.</p>
      </div>
    </section>
  );
}
