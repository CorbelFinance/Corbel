"use client";

/**
 * Paper hands board (roadmap): every wallet report read on Robinhood Chain, most left on the table first. Worked out on
 * the server from each report (lib/paperBoard), so nothing here can be sent in from a browser. Facts, not advice: a
 * price today says nothing about what selling that size would have paid.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";

type Scan = { wallet: string; missed: number; got: number; worth: number; tokens: number; top: string | null; at: number };
const usd = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 })}`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ago = (t: number) => {
  const m = Math.max(1, Math.round((Date.now() - t) / 60_000));
  return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export function PaperBoard({ onOpen, refresh }: { onOpen?: (wallet: string) => void; refresh?: unknown }) {
  const [d, setD] = useState<{ rows: Scan[]; scanned: number } | null>(null);
  useEffect(() => {
    let off = false;
    fetch("/api/paperhands", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !off && j && setD(j))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [refresh]);
  if (!d || !d.rows.length) return null;
  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-line bg-bg">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted">Paper hands board · sales at today&apos;s price</p>
        <p className="font-mono text-[12.5px] text-muted">{`${d.scanned} wallets scanned · every report joins`}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-line text-[12px] uppercase tracking-[0.08em] text-muted">
              {["#", "Wallet", "Sold for", "Worth today", "Left on the table", "Most of it in", "Scanned"].map((h, i) => (
                <th key={h} scope="col" className={cx("px-4 py-2.5 font-normal", i >= 2 && i <= 4 && "text-right")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r, i) => (
              <tr key={r.wallet} className="border-b border-line last:border-0">
                <td className="px-4 py-2 font-mono text-muted">{i + 1}</td>
                <td className="px-4 py-2 font-mono">
                  {onOpen ? (
                    <button type="button" onClick={() => onOpen(r.wallet)} className="text-text underline decoration-line underline-offset-4 hover:decoration-text">
                      {short(r.wallet)}
                    </button>
                  ) : (
                    short(r.wallet)
                  )}
                </td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-text">{usd(r.got)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-text">{usd(r.worth)}</td>
                <td className={cx("px-4 py-2 text-right font-mono tabular-nums", r.missed > 0 ? "text-[#e3b341]" : "text-leaf")}>{r.missed > 0 ? usd(r.missed) : `${usd(-r.missed)} avoided`}</td>
                <td className="px-4 py-2 font-mono text-muted">{r.top ?? "—"}</td>
                <td className="px-4 py-2 font-mono text-muted">{ago(r.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-4 py-3 text-[12.5px] text-muted">Up to eight sold tokens per wallet, at the pool price now. A price today is not what selling that size would have paid.</p>
    </div>
  );
}
