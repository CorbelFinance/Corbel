"use client";

/**
 * Delegation check (roadmap): has this wallet handed its account to a contract (EIP-7702)? One line under the wallet
 * picker: green when nothing is delegated, red with the contract when it is, grey when the address is a contract.
 */
import { useEffect, useState } from "react";

// delegate contracts we can name; anything else is unknown and shown as such
const KNOWN: Record<string, string> = { "0x63c0c19a282a1b52b07dd5a65b58948a07dae32b": "MetaMask smart account" };

type R = { kind?: "plain" | "delegated" | "contract"; delegate?: string | null; delegateHasCode?: boolean; error?: string };

export function Delegation({ address }: { address: string | null }) {
  const [r, setR] = useState<{ a: string; r: R } | null>(null);
  useEffect(() => {
    if (!address) return;
    let off = false;
    fetch(`/api/wallet/delegation?a=${address}`)
      .then((x) => x.json() as Promise<R>)
      .then((j) => !off && setR({ a: address, r: j }))
      .catch(() => !off && setR({ a: address, r: { error: "No answer." } }));
    return () => {
      off = true;
    };
  }, [address]);
  if (!address || !r || r.a !== address) return null;
  const x = r.r;
  if (x.error) return <p className="px-5 pb-3 font-mono text-[12px] text-muted">{`Delegation check: ${x.error}`}</p>;
  const tone = x.kind === "delegated" ? (KNOWN[(x.delegate ?? "").toLowerCase()] ? "#e3b341" : "#ff5d6c") : x.kind === "plain" ? "#6fe7a8" : "#8d9aa6";
  return (
    <div className="mx-5 mb-4 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5 text-[13px]" style={{ borderColor: `${tone}55`, background: `${tone}0d` }}>
      <span className="font-mono text-[11px] uppercase tracking-[0.1em]" style={{ color: tone }}>
        Delegation
      </span>
      {x.kind === "plain" && <span className="text-text">Nothing delegated: this wallet runs no contract code.</span>}
      {x.kind === "contract" && <span className="text-text">This address is a contract, not a wallet.</span>}
      {x.kind === "delegated" && (
        <span className="text-text">
          {"This wallet is delegated to "}
          <a href={`https://robinhoodchain.blockscout.com/address/${x.delegate}`} target="_blank" rel="noreferrer" className="font-mono text-flesh underline underline-offset-2">
            {`${x.delegate!.slice(0, 8)}…${x.delegate!.slice(-6)}`}
          </a>
          {KNOWN[x.delegate!.toLowerCase()]
            ? ` (${KNOWN[x.delegate!.toLowerCase()]}). This is the smart account your wallet app sets when you turn it on; if you never did, move your funds to a new wallet.`
            : x.delegateHasCode
              ? ", a contract we cannot name. It can act for the wallet. If you did not set it, move your funds to a new wallet."
              : ". The target has no code yet."}
        </span>
      )}
    </div>
  );
}
