"use client";

/**
 * Creator fees, from the creator-fee escrow's events (lib/creatorFees, /api/creator-fees).
 * CreatorEarned: one wallet's record as a creator: credited, claimed and what waits in the escrow now.
 * CreatorFeeLedger: every wallet earning creator fees, by ETH credited in the last 7 days or all time.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Instrument, Led } from "./kit";

type Cur = { token: string; symbol: string | null; decimals: number; credited: string; claimed: string; waiting: string | null; credits: number; lastCredit: number | null };
type Earned = { wallet: string; ethUsd: number | null; currencies: Cur[]; depositors: { address: string; credits: number }[]; error?: string };
type LRow = { wallet: string; eth: string; claimedEth: string; credits: number; tokens: number; last: number };
type Ledger = { ethUsd: number | null; week: LRow[]; all: LRow[]; covered: { from: number | null; to: number | null }; error?: string };

const units = (raw: string | null, dec: number) => (raw === null ? null : Number(BigInt(raw)) / 10 ** dec);
const num = (v: number | null) => (v === null ? "—" : v === 0 ? "0" : v < 0.0001 ? v.toExponential(1) : v.toLocaleString("en-US", { maximumSignificantDigits: 4 }));
const usd = (v: number | null) => (v === null ? "" : `$${v.toLocaleString("en-US", { maximumFractionDigits: v < 100 ? 2 : 0 })}`);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ago = (ms: number | null) => {
  if (!ms) return "—";
  const s = (Date.now() - ms) / 1000;
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m ago` : s < 86_400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86_400)}d ago`;
};

export function CreatorEarned({ wallet }: { wallet: string }) {
  const [d, setD] = useState<Earned | null>(null);
  useEffect(() => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) return;
    let off = false;
    fetch(`/api/creator-fees?wallet=${wallet}`)
      .then((r) => r.json() as Promise<Earned>)
      .then((j) => !off && setD(j))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [wallet]);
  if (!d || d.error) return null;
  const eth = d.currencies.find((c) => c.token === "eth");
  const ethUsd = d.ethUsd ?? null;
  return (
    <Instrument
      code="C-32"
      title="What this creator earned in fees"
      status={<Led tone={d.currencies.length ? "on" : "off"} label={d.currencies.length ? `${d.currencies.reduce((s, c) => s + c.credits, 0)} credits` : "No creator fees found"} />}
      foot={<span>From the creator-fee escrow&apos;s own events: a launchpad hook keeps each swap&apos;s creator fee, a keeper credits it here about hourly, and the creator claims it. &quot;Waiting&quot; is read live.</span>}
    >
      {d.currencies.length === 0 ? (
        <p className="px-4 py-4 text-[13.5px] text-muted">No creator fee was ever credited to this wallet in the part of the chain read so far.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-[13.5px]">
            <thead>
              <tr className="border-b border-line font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
                {["Currency", "Credited", "Claimed", "Waiting now", "Credits", "Last credit"].map((h) => (
                  <th key={h} className="px-4 py-2 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.currencies.map((c) => {
                const cr = units(c.credited, c.decimals), cl = units(c.claimed, c.decimals), wt = units(c.waiting, c.decimals);
                const isEth = c.token === "eth";
                return (
                  <tr key={c.token} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5 font-mono text-text">{c.symbol ?? short(c.token)}</td>
                    <td className="px-4 py-2.5 font-mono text-leaf">{`${num(cr)}${isEth && ethUsd && cr ? ` · ${usd(cr * ethUsd)}` : ""}`}</td>
                    <td className="px-4 py-2.5 font-mono text-text">{num(cl)}</td>
                    <td className={cx("px-4 py-2.5 font-mono", wt ? "text-amber" : "text-muted")}>{`${num(wt)}${isEth && ethUsd && wt ? ` · ${usd(wt * ethUsd)}` : ""}`}</td>
                    <td className="px-4 py-2.5 font-mono text-muted">{c.credits}</td>
                    <td className="px-4 py-2.5 font-mono text-muted">{ago(c.lastCredit)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {eth && d.depositors.length > 0 && (
            <p className="border-t border-line px-4 py-2 font-mono text-[11.5px] text-muted">{`Credited by ${d.depositors.map((x) => `${short(x.address)} (${x.credits})`).join(", ")}`}</p>
          )}
        </div>
      )}
    </Instrument>
  );
}

export function CreatorFeeLedger() {
  const [d, setD] = useState<Ledger | null>(null);
  const [span, setSpan] = useState<"week" | "all">("week");
  useEffect(() => {
    let off = false;
    const load = () =>
      fetch("/api/creator-fees")
        .then((r) => r.json() as Promise<Ledger>)
        .then((j) => !off && setD(j))
        .catch(() => undefined);
    void load();
    const id = setInterval(load, 120_000);
    return () => {
      off = true;
      clearInterval(id);
    };
  }, []);
  const rows = d && !d.error ? d[span] : [];
  const ethUsd = d?.ethUsd ?? null;
  return (
    <Instrument
      code="L-14"
      title="Creator fee ledger"
      busy={!d}
      status={<Led tone={rows.length ? "on" : "off"} label={d?.error ? "Not open right now" : `${rows.length} wallets`} />}
      foot={<span>Every wallet credited creator fees on Robinhood Chain launchpads, from the creator-fee escrow&apos;s events. ETH is what the keeper credited; token credits are counted, not priced. Open a wallet for its full record.</span>}
    >
      <div className="flex gap-1 border-b border-line px-4 py-2">
        {(["week", "all"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={span === k} onClick={() => setSpan(k)} className={cx("rounded-md border px-2.5 py-1 font-mono text-[12px]", span === k ? "border-leaf text-text" : "border-line text-muted hover:text-text")}>
            {k === "week" ? "Last 7 days" : "All read"}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-[13.5px] text-muted">{d ? "Reading the escrow's history: the first rows appear within minutes of a restart." : "Reading…"}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-[13.5px]">
            <thead>
              <tr className="border-b border-line font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
                {["#", "Wallet", "ETH credited", "ETH claimed", "Credits", "Tokens", "Last"].map((h) => (
                  <th key={h} className="px-4 py-2 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 25).map((r, i) => {
                const e = units(r.eth, 18)!, c = units(r.claimedEth, 18)!;
                return (
                  <tr key={r.wallet} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 font-mono text-muted">{i + 1}</td>
                    <td className="px-4 py-2 font-mono">
                      <Link href={`/app/trust/check?mode=creator&address=${r.wallet}`} className="text-text hover:text-leaf">{short(r.wallet)}</Link>
                    </td>
                    <td className="px-4 py-2 font-mono text-leaf">{`${num(e)}${ethUsd ? ` · ${usd(e * ethUsd)}` : ""}`}</td>
                    <td className="px-4 py-2 font-mono text-text">{num(c)}</td>
                    <td className="px-4 py-2 font-mono text-muted">{r.credits}</td>
                    <td className="px-4 py-2 font-mono text-muted">{r.tokens}</td>
                    <td className="px-4 py-2 font-mono text-muted">{ago(r.last)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Instrument>
  );
}
