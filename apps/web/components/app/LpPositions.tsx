"use client";

/**
 * Earn · your positions. Any address (the linked wallet by default): its LP tokens in the pools on Earn, the share
 * of each pool, what that share holds now and its cut of the last day's fees. Read from the chain, nothing signed.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Instrument, Led, short } from "./kit";
import { TokenAvatar } from "./TokenAvatar";
import { useLinked } from "./wallet";
import { useEarn } from "./earn/EarnHub";

type Pos = { token: string; symbol: string; base: string; pair: string; kind?: string; id?: string; inRange?: boolean; share: number; value: number; feesDay: number; apr: number | null };
type Res = { positions: Pos[]; total: number; feesDay: number; pools: number; error?: string; warming?: boolean; partial?: boolean; moreV3?: number };
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(2)}`);

export function LpPositions() {
  const { pools } = useEarn();
  const sample = (pools ?? []).filter((p) => p.liquidity >= 5000 && p.fees > 0).sort((a, b) => b.fees / b.liquidity - a.fees / a.liquidity).slice(0, 3);
  const { linked } = useLinked();
  const [addr, setAddr] = useState("");
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (linked?.address && !addr) void Promise.resolve().then(() => setAddr(linked.address));
  }, [linked, addr]);
  const read = async (a: string) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return setRes({ positions: [], total: 0, feesDay: 0, pools: 0, error: "Paste a 0x address." });
    setBusy(true);
    try {
      setRes((await fetch(`/api/lp?address=${a}`).then((r) => r.json())) as Res);
    } catch {
      setRes({ positions: [], total: 0, feesDay: 0, pools: 0, error: "No answer. Try again." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Instrument code="E-03" title="Your LP positions" busy={busy} status={<Led tone={res && !res.error ? "on" : "off"} label={res && !res.error ? `${res.positions.length} in ${res.pools} pools` : "Any address"} />} foot={<span>LP tokens (v2) and range positions (v3) in the pools listed on Earn, valued at the pool now. Fees are your share of the last day: in v2 every fee is added to the pool as it is paid; a v3 range earns only while the price is inside it, and its fees wait in the position until collected.</span>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void read(addr.trim());
        }}
        className="flex gap-2 p-3"
      >
        <input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Wallet address 0x…" aria-label="Wallet address" spellCheck={false} className="h-10 min-w-0 flex-1 rounded-lg border border-[#242424] bg-[#101010] px-3 font-mono text-[12px] text-text outline-none focus:border-ui/60" />
        <button type="submit" disabled={busy} className="ibtn h-10 px-5">
          {busy ? "Reading…" : "Read positions"}
        </button>
      </form>
      {!res && (
        <div className="border-t border-line">
          <p className="px-4 pt-3 text-[13px] text-muted">{linked ? "Press Read positions to see yours." : "Connect a wallet or paste any address."} Until then: $1,000 in each of today&apos;s three best-paying pools, at today&apos;s fees.</p>
          <div className="mt-2 grid grid-cols-[auto_1fr_6rem_6rem_6rem_auto] items-center gap-3 px-4 pb-1 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
            <span className="w-[26px]" />
            <span>Pool</span>
            <span className="text-right">Your share</span>
            <span className="text-right">Value</span>
            <span className="text-right">Fees a day</span>
            <span className="w-[4.2rem]" />
          </div>
          <ul className="mb-3 divide-y divide-line/60 border-y border-dashed border-line">
            {pools === null && <li className="px-4 py-3 text-[13px] text-muted">Reading the pools…</li>}
            {sample.map((p) => (
              <li key={p.pair} className="grid grid-cols-[auto_1fr_6rem_6rem_6rem_auto] items-center gap-3 px-4 py-2.5 text-[13px]">
                <TokenAvatar address={p.token} symbol={p.symbol} size={26} />
                <span className="font-mono text-text">
                  {p.symbol} <span className="text-muted">/ {p.base}</span>
                </span>
                <span className="text-right tabular-nums text-muted">{`${((1000 / p.liquidity) * 100).toFixed(3)}%`}</span>
                <span className="text-right tabular-nums text-text">$1,000</span>
                <span className="text-right tabular-nums text-leaf">{`${usd((p.fees * 1000) / p.liquidity)}/d`}</span>
                <span className="w-[4.2rem] rounded-md border border-line px-1.5 text-center text-[12px] text-muted">Example</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {res?.error && <p className="border-t border-line px-4 py-3 text-[13px] text-muted">{res.error}</p>}
      {res?.warming && <p className="border-t border-line px-4 py-3 text-[13px] text-muted">The pools are still being read. Try again in a minute.</p>}
      {res && !res.error && !res.warming && (
        <>
          <div className="grid grid-cols-3 gap-px border-t border-line bg-line">
            {[
              ["Value in pools", usd(res.total)],
              ["Fees a day", usd(res.feesDay)],
              ["Positions", String(res.positions.length)],
            ].map(([k, v]) => (
              <div key={k} className="bg-[#131313] px-4 py-3">
                <p className="text-[12px] text-muted">{k}</p>
                <p className="mt-1 font-mono text-[16px] text-text">{v}</p>
              </div>
            ))}
          </div>
          {res.positions.length === 0 ? (
            <p className="border-t border-line px-4 py-4 text-[13px] text-muted">{res.partial ? `Part of the chain did not answer for ${short(addr)}. Try again in a minute.` : `No LP tokens or ranges in these pools for ${short(addr)}.`}</p>
          ) : (
            <ul className="divide-y divide-line/60 border-t border-line">
              {res.positions.map((p) => (
                <li key={`${p.pair}-${p.id ?? ""}`} className="grid grid-cols-[auto_1fr_6rem_6rem_6rem] items-center gap-3 px-4 py-2.5 text-[13px]">
                  <TokenAvatar address={p.token} symbol={p.symbol} size={26} />
                  <span className="font-mono text-text">
                    {p.symbol} <span className="text-muted">/ {p.base}</span>
                    {p.kind && <span className="ml-2 text-[11px] text-muted">{p.kind === "v3" && p.id ? `v3 #${p.id}` : p.kind}</span>}
                    {p.inRange === false && <span className="ml-2 text-[11px] text-[#f4c152]">out of range</span>}
                  </span>
                  <span className="text-right tabular-nums text-muted">{`${(p.share * 100).toFixed(p.share < 0.001 ? 4 : 2)}%`}</span>
                  <span className="text-right tabular-nums text-text">{usd(p.value)}</span>
                  <span className={cx("text-right tabular-nums", p.feesDay > 0 ? "text-leaf" : "text-muted")}>{`${usd(p.feesDay)}/d`}</span>
                </li>
              ))}
            </ul>
          )}
          {(res.partial || (res.moreV3 ?? 0) > 0) && res.positions.length > 0 && (
            <p className="border-t border-line px-4 py-2.5 text-[12px] text-muted">
              {res.partial ? "Part of the chain did not answer, so this list may be short. " : ""}
              {(res.moreV3 ?? 0) > 0 ? `The newest 12 v3 positions are read; ${res.moreV3} older ones are not shown.` : ""}
            </p>
          )}
        </>
      )}
    </Instrument>
  );
}
