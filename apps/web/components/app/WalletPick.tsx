"use client";

/**
 * The address bar the wallet tools share: any 0x address, or the linked wallet in one click. Inside the Wallet desk the
 * desk's own bar is the one the visitor sees: this one draws nothing and only hands the desk's address to its tool.
 */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useLinked } from "./wallet";
import { getAddr, isAddr, onAddr, setAddr } from "./wallet/addr";
import { AddrMark } from "./wallet/AddrMark";

/** True inside the Wallet desk: the desk draws the address bar once for every tab. */
export const InDesk = createContext(false);

/**
 * `ask`: inside the desk, a tool whose read is long or public (a report that joins a public board, a two-minute
 * simulation) does not start by itself when the desk's address changes: it shows the address and starts on a press.
 */
export function WalletPick({ onPick, busy, cta = "Read", ask }: { onPick: (a: string) => void; busy?: boolean; cta?: string; ask?: string }) {
  const desk = useContext(InDesk);
  const [held, setHeld] = useState<string | null>(null);
  const { linked } = useLinked();
  const [a, setA] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  const pickRef = useRef(onPick);
  useEffect(() => {
    pickRef.current = onPick;
  }, [onPick]);
  const hand = (v: string) => {
    if (last.current?.toLowerCase() === v.toLowerCase()) return;
    last.current = v;
    setA(v);
    if (desk && ask) setHeld(v);
    else pickRef.current(v);
  };

  // the first address: the page's, else the one picked on another tab, else the linked wallet
  useEffect(() => {
    if (last.current) return;
    const first = getAddr() ?? linked?.address ?? null;
    if (isAddr(first)) void Promise.resolve().then(() => hand(first));
  }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onAddr((v) => isAddr(v) && hand(v)), []);

  const go = (v: string) => {
    if (!isAddr(v)) return setErr("Paste a 0x address, 42 characters.");
    setErr(null);
    setAddr(v);
    hand(v);
  };
  if (desk && ask && held)
    return (
      <section className="stx-panel flex flex-wrap items-center gap-3 px-4 py-3">
        <AddrMark address={held} size={30} className="rounded-[8px]" />
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] text-(--stx-text)">{`${cta} for ${held.slice(0, 6)}…${held.slice(-4)}`}</span>
          <span className="block text-[12px] text-(--stx-muted)">{ask}</span>
        </span>
        <button type="button" disabled={busy} onClick={() => pickRef.current(held)} className="wd-go disabled:opacity-60">
          {busy ? "Reading…" : cta}
        </button>
      </section>
    );
  if (desk) return null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        go(a.trim());
      }}
      className="mx-5 flex flex-wrap items-center gap-2 rounded-2xl border border-(--bay-edge) bg-(--bay-bg2) p-2"
    >
      <input value={a} onChange={(e) => setA(e.target.value.trim())} placeholder="Wallet address 0x…" aria-label="Wallet address" spellCheck={false} className="h-10 min-w-60 flex-1 rounded-xl border border-(--bay-edge) bg-(--bay-bg) px-3 font-mono text-[12px] text-text outline-none focus:border-(--bay-acc)" />
      {linked && linked.address.toLowerCase() !== a.toLowerCase() && (
        <button type="button" onClick={() => go(linked.address)} className="bay-ghost h-10">
          My wallet
        </button>
      )}
      <button type="submit" disabled={busy} className="bay-btn">
        {busy ? "Reading…" : cta}
      </button>
      {err && <p className="w-full px-1 text-[12px] text-flesh">{err}</p>}
    </form>
  );
}
