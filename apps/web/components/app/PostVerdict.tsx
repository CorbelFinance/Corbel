"use client";

/**
 * Writes a token's check on chain: the server signs the result (/api/verdict/signed), the visitor's own wallet posts it
 * to CorbelVerdicts and pays the gas. Before that, it reads what the contract already holds for the token straight from
 * the chain's public node, so anyone can see whether a contract reading it today would get a fresh answer.
 */
import { useEffect, useState } from "react";
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { PUBLIC_NODE } from "@/lib/proofCheck";
import { VERDICTS, VERDICTS_ABI } from "@/lib/verdicts";
import { niceError, ready, send, txLink } from "./walletTx";

const ABI = parseAbi(VERDICTS_ABI);
const DAY = 86_400;
const RESULT = ["no record", "pass", "warn", "fail"] as const;

type OnChain = { score: number; result: number; issuedAt: number; fresh: boolean } | null;

async function readOnChain(token: string): Promise<OnChain> {
  const data = encodeFunctionData({ abi: ABI, functionName: "verdictOf", args: [token as Hex, BigInt(DAY)] });
  const r = await fetch(PUBLIC_NODE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: VERDICTS.address, data }, "latest"] }), signal: AbortSignal.timeout(15_000) });
  const out = ((await r.json()) as { result?: Hex }).result;
  if (!out || out === "0x") return null;
  const [v, fresh] = decodeFunctionResult({ abi: ABI, functionName: "verdictOf", data: out }) as unknown as [{ score: number; result: number; issuedAt: bigint }, boolean];
  return v.issuedAt === 0n ? null : { score: Number(v.score), result: Number(v.result), issuedAt: Number(v.issuedAt), fresh };
}

const ago = (t: number) => {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - t);
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 2 * DAY ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / DAY)} days ago`;
};

export function PostVerdict({ token }: { token: string }) {
  const [now, setNow] = useState<OnChain | undefined>(undefined);
  const [state, setState] = useState<{ busy?: string; err?: string; tx?: string }>({});

  useEffect(() => {
    let live = true;
    setNow(undefined);
    readOnChain(token)
      .then((x) => live && setNow(x))
      .catch(() => live && setNow(null));
    return () => {
      live = false;
    };
  }, [token, state.tx]);

  async function post() {
    setState({ busy: "Signing the check…" });
    try {
      const r = await fetch(`/api/verdict/signed?token=${token}`, { cache: "no-store" });
      const j = (await r.json()) as { error?: string; score: number; result: number; failed: number; checkedBlock: string; issuedAt: number; v: number; r: Hex; s: Hex };
      if (!r.ok || j.error) throw new Error(j.error ?? "The check could not be signed.");
      setState({ busy: "Confirm in your wallet…" });
      const p = await ready();
      const [me] = (await p.request({ method: "eth_accounts" })) as string[];
      const data = encodeFunctionData({ abi: ABI, functionName: "postVerdict", args: [token as Hex, j.score, j.result, j.failed, BigInt(j.checkedBlock), BigInt(j.issuedAt), j.v, j.r, j.s] });
      const tx = await send(p, me!, VERDICTS.address, data, "Posting the verdict");
      setState({ tx });
    } catch (e) {
      setState({ err: niceError(e, "Posting did not go through.") });
    }
  }

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#131313] p-4">
      <p className="text-[15px] font-semibold text-text">On chain</p>
      <p className="mt-1 text-[12px] text-muted">Contracts and agents read this check from CorbelVerdicts before they buy.</p>
      <p className="mt-3 font-mono text-[12.5px] text-text">
        {now === undefined
          ? "reading the contract…"
          : now === null
            ? "no verdict stored yet"
            : `score ${now.score} · ${RESULT[now.result] ?? "?"} · ${ago(now.issuedAt)}${now.fresh ? "" : " · stale"}`}
      </p>
      {state.tx ? (
        <a href={txLink(state.tx)} target="_blank" rel="noreferrer" className="mt-3 block text-[13px] text-leaf hover:underline">
          Posted. See the transaction →
        </a>
      ) : (
        <button type="button" onClick={post} disabled={!!state.busy} className="ibtn mt-3 h-10 w-full">
          {state.busy ?? (now ? "Post today's check" : "Post this check on chain")}
        </button>
      )}
      {state.err && <p className="mt-2 text-[12px] text-flesh">{state.err}</p>}
      <p className="mt-2 text-[11.5px] text-muted">Your wallet sends it and pays the gas. Corbel only signs the result.</p>
    </div>
  );
}
