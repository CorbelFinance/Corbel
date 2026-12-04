"use client";

/**
 * Pay per call · try it from your own wallet. One token check for 0.01 USDG, paid the way an agent pays: the page asks
 * the tool, gets 402 with the price and the wallet to pay, your wallet signs USDG's ReceiveWithAuthorization (no gas,
 * nothing moves until the check is done), and the page calls again with the signature. The answer and the payment's
 * transaction come back together. Nothing is kept here; the payment lands in the public list below.
 */
import { useState } from "react";
import type { Hex } from "viem";
import { ready, EXPLORER } from "./walletTx";
import { useSession } from "./session";

const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const CORBEL = "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1";
type Req = { accepts?: { maxAmountRequired: string; payTo: string; asset: string; network: string; maxTimeoutSeconds: number; extra?: { name?: string; version?: string } }[]; error?: string };
type Check = { name?: string; symbol?: string; verdict?: string; score?: number; checks?: { id?: string; label?: string; ok?: boolean; pass?: boolean }[] } & Record<string, unknown>;

const randomNonce = () => `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;

export function PayFromWallet() {
  const auth = useSession();
  const [token, setToken] = useState(CORBEL);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [result, setResult] = useState<{ tx: string; body: Check } | null>(null);

  async function go() {
    setMsg(null);
    setResult(null);
    if (!auth.address) return setMsg({ ok: false, text: "Sign in with your wallet first: the payment comes from it." });
    if (!/^0x[0-9a-fA-F]{40}$/.test(token.trim())) return setMsg({ ok: false, text: "Paste a token address (0x and 40 characters)." });
    setBusy(true);
    try {
      const url = `/api/x402/token?q=${token.trim()}`;
      // 1. ask: the price and what to sign
      const first = await fetch(url);
      if (first.status !== 402) throw new Error(first.ok ? "The tool answered without asking for payment." : "Paid calls are not open right now.");
      const req = (await first.json()) as Req;
      const a = req.accepts?.[0];
      if (!a || a.asset.toLowerCase() !== USDG) throw new Error("The price could not be read.");
      // 2. sign USDG's ReceiveWithAuthorization for exactly that price, valid for a few minutes
      const p = await ready();
      const me = auth.address as Hex;
      const now = Math.floor(Date.now() / 1000);
      const authorization = { from: me, to: a.payTo as Hex, value: a.maxAmountRequired, validAfter: "0", validBefore: String(now + Math.min(300, a.maxTimeoutSeconds || 300)), nonce: randomNonce() };
      const typed = {
        domain: { name: a.extra?.name ?? "Global Dollar", version: a.extra?.version ?? "1", chainId: 4663, verifyingContract: USDG },
        types: {
          EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
          ReceiveWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }],
        },
        primaryType: "ReceiveWithAuthorization",
        message: authorization,
      };
      const signature = (await p.request({ method: "eth_signTypedData_v4", params: [me, JSON.stringify(typed)] })) as Hex;
      // 3. call again with the signature; the answer comes once the payment is in a block
      const header = btoa(JSON.stringify({ x402Version: 1, scheme: "exact", network: a.network, payload: { signature, authorization } }));
      const second = await fetch(url, { headers: { "x-payment": header } });
      const body = (await second.json().catch(() => ({}))) as Check & { error?: string };
      if (!second.ok) throw new Error(body.error ?? "The payment did not go through.");
      const pr = second.headers.get("x-payment-response");
      const tx = pr ? (JSON.parse(atob(pr)) as { transaction?: string }).transaction ?? "" : "";
      setResult({ tx, body });
      setMsg({ ok: true, text: "Paid and answered. Your call is now in the public list below." });
    } catch (e) {
      const t = e instanceof Error ? e.message : "Something went wrong.";
      setMsg({ ok: false, text: /reject|denied|cancel/i.test(t) ? "You cancelled the signature. Nothing was paid." : t });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-[#242424] bg-[#141414] p-4">
      <p className="text-[14px] font-semibold text-text">Try it from your own wallet</p>
      <p className="mt-1 text-[13px] text-muted">One token check for 0.01 USDG, paid exactly the way an agent pays: your wallet signs, no gas, and nothing moves unless the check comes back.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} aria-label="Token address" className="h-10 min-w-0 flex-1 rounded-md border border-line bg-[#101010] px-3 font-mono text-[12.5px] text-text outline-none focus:border-[#c3b5f2]" />
        <button type="button" onClick={go} disabled={busy} className="h-10 rounded-md bg-[#c3b5f2] px-4 text-[13px] font-semibold text-[#120d1f] transition-opacity disabled:opacity-60">
          {busy ? "Waiting for the chain…" : "Pay 0.01 USDG and check"}
        </button>
      </div>
      {msg && <p className={`mt-3 text-[13px] ${msg.ok ? "text-leaf" : "text-[#ff8a8a]"}`}>{msg.text}</p>}
      {result && (
        <div className="mt-3 rounded-md border border-line bg-[#101010] p-3 text-[12.5px]">
          <p className="text-text">{`${result.body.name ?? result.body.symbol ?? "Token"}${result.body.verdict ? ` · ${result.body.verdict}` : ""}${typeof result.body.score === "number" ? ` · score ${result.body.score}` : ""}`}</p>
          {result.tx && (
            <a href={`${EXPLORER}${result.tx}`} target="_blank" rel="noreferrer noopener" className="mt-1 block font-mono text-[12px] text-[#c3b5f2] hover:underline">
              {`Payment ${result.tx.slice(0, 10)}…${result.tx.slice(-6)} ↗`}
            </a>
          )}
        </div>
      )}
    </section>
  );
}
