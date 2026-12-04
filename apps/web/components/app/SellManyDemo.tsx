"use client";

/**
 * Trade · Sell many, before a wallet is connected: the same sale run for an example wallet (5,000,000 CORBEL, 25 USDG
 * and 1,000,000 Paper), from /api/swap/sell-many?demo=1, ready at once. Each token's own run, what it pays in ETH, the
 * pool kind, and the one that is left out with the reason; then the whole sale as one transaction. Nothing can be
 * signed here: the example wallet exists only inside the simulation.
 */
import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { cx } from "@corbel/ui";

type Row = { token: string; symbol: string; decimals: number; amountIn: string; via: string | null; out: string | null; gas: number | null; keep: boolean; reason: string | null; kept: number | null };
type Demo = { rows: Row[]; simulated: { ok: boolean; out: string | null; gas: number | null; reason: string | null }; gasPriceWei: string | null; age?: number; error?: string };

const eth = (wei: bigint | string) => Number(formatUnits(BigInt(wei), 18)).toLocaleString("en-US", { maximumFractionDigits: 6 });
const num = (raw: string, d: number) => Number(formatUnits(BigInt(raw), d)).toLocaleString("en-US", { maximumFractionDigits: 2 });

export function SellManyDemo() {
  const [d, setD] = useState<Demo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    // 202 while the server's first run of the example goes: ask again every 3 s
    const get = (n: number): void =>
      void fetch("/api/swap/sell-many?demo=1")
        .then(async (r) => {
          if (off) return;
          if (r.status === 202 && n < 40) return void setTimeout(() => get(n + 1), 3_000);
          const j = (await r.json()) as Demo;
          if (j.error) setErr(j.error);
          else setD(j);
        })
        .catch(() => !off && setErr("The demo did not answer."));
    get(0);
    return () => {
      off = true;
    };
  }, []);
  const kept = d?.rows.filter((r) => r.keep) ?? [];
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-3">
        <p className="text-[14px] text-text">
          <span className="mr-2 rounded-md bg-amber/12 px-1.5 py-0.5 font-mono text-[11.5px] text-amber">DEMO</span>
          An example wallet, run on the chain as if it signed. Connect yours from the top bar to sell your own.
        </p>
        {d?.age !== undefined && <span className="font-mono text-[12px] text-muted">{d.age < 60 ? "run just now" : `run ${Math.round(d.age / 60)} min ago`}</span>}
      </div>
      {err ? (
        <p className="p-5 text-[14px] text-flesh">{err}</p>
      ) : !d ? (
        <div className="space-y-2 p-5" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="swap-busy h-10 rounded-lg bg-[#181818]" />
          ))}
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-150 border-collapse text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-line text-[12px] text-muted">
                  {["Token", "Held", "Pool", "Gets in ETH", ""].map((h, i) => (
                    <th key={i} scope="col" className={cx("px-4 py-2.5 font-normal", i >= 3 && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r, i) => (
                  <tr key={r.token} className={cx("swap-flow-row border-b border-line/50", !r.keep && "text-muted")} style={{ animationDelay: `${i * 0.08}s` }}>
                    <td className="px-4 py-2.5 font-mono text-text">{r.symbol}</td>
                    <td className="px-4 py-2.5 font-mono">{num(r.amountIn, r.decimals)}</td>
                    <td className="px-4 py-2.5 font-mono text-[12.5px]">{r.via ?? "—"}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{r.keep && r.out ? <span className="text-text">{eth(r.out)}</span> : "—"}</td>
                    <td className="px-4 py-2.5 text-right text-[12.5px]">{r.keep ? <span className="text-leaf">sells</span> : <span className="text-amber">{r.reason ?? "left out"}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 p-5">
            <p className="font-display text-[30px] leading-none text-text">{d.simulated.ok && d.simulated.out ? `${eth(d.simulated.out)} ETH` : "—"}</p>
            <p className="text-[13.5px] text-muted">
              {d.simulated.ok
                ? `for ${kept.length} token${kept.length === 1 ? "" : "s"} in one transaction${d.gasPriceWei && d.simulated.gas ? `, network fee about ${eth(BigInt(d.gasPriceWei) * BigInt(d.simulated.gas))} ETH` : ""}. A real wallet signs once for Permit2 per token the first time, then once for all of them.`
                : (d.simulated.reason ?? "Nothing in the example sells right now.")}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
