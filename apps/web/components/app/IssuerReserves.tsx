"use client";

/**
 * Stocks · issuer reserves: what the issuer's stock tokens on this chain are worth now (supply read from each contract
 * times the chain price), next to what the issuer's own quarterly filing says backs every public stock token. Two
 * measures, two dates: shown side by side, never subtracted.
 */
import { TokenAvatar } from "./TokenAvatar";
import { cx } from "@corbel/ui";
import { Panel } from "./stocks/Workspace";
import { useEffect, useState } from "react";

type Row = { token: string; symbol: string; name: string; supply: number; price: number | null; value: number | null };
type R = {
  block: string;
  onChain: { tokens: number; priced: number; value: number };
  filing: { issuer: string; backing: string; asOf: string; says: string; url: string };
  rows: Row[];
  error?: string;
};

const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}M` : `$${Math.round(v).toLocaleString("en-US")}`);
const num = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 4 : 0 });
const SCAN = "https://robinhoodchain.blockscout.com/token/";

export function IssuerReserves() {
  const [r, setR] = useState<R | null>(null);
  useEffect(() => {
    let off = false;
    // a server that just started has not read the list yet: ask again quietly every 10 s, up to three minutes
    const get = (n: number) =>
      fetch("/api/stocks/reserves")
        .then(async (x) => {
          // 202: the server is reading every supply in the background (first read after a deploy); ask again
          if ((x.status === 503 || x.status === 202) && n < 18) return void setTimeout(() => !off && get(n + 1), 10_000);
          const j = (await x.json()) as R;
          if (!off) setR(j);
        })
        .catch(() => !off && setR({ error: "Not answering." } as R));
    void get(0);
    return () => {
      off = true;
    };
  }, []);
  // the filing's figure is text ("$185M"); read it as a number only to draw the two side by side
  const back = (() => {
    const m = r?.filing?.backing?.match(/\$\s*([\d.,]+)\s*([KMB])?/i);
    if (!m) return null;
    const k = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? "").toUpperCase() as "K" | "M" | "B"] ?? 1;
    return Number(m[1]!.replace(/,/g, "")) * k;
  })();
  const chain = r && !r.error ? r.onChain.value : null;
  const top = Math.max(chain ?? 0, back ?? 0, 1);
  const [all, setAll] = useState(false);
  const rowsAll = r?.rows ?? [];
  const rows = all ? rowsAll : rowsAll.slice(0, 20);
  const maxRow = Math.max(...rowsAll.map((x) => x.value ?? 0), 1);
  return (
    <div className="grid gap-4">
      <Panel title="Issuer reserves" note="what the stock tokens on this chain are worth, beside what the issuer says backs them">
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          <div>
            <p className="stx-label">On this chain now</p>
            <p className="mt-1 font-mono text-[30px] leading-none text-text">{chain !== null ? usd(chain) : <i className="stx-skel" />}</p>
            <p className="mt-2 text-[12px] text-muted">{r && !r.error ? `${r.onChain.priced} of ${r.onChain.tokens} issuer stock tokens with a chain price · supply read at block ${Number(r.block).toLocaleString("en-US")}` : "Reading every token's supply"}</p>
          </div>
          <div>
            <p className="stx-label">Held by the issuer to back them, by its own filing</p>
            <p className="mt-1 font-mono text-[30px] leading-none text-text">{r?.filing?.backing ?? <i className="stx-skel" />}</p>
            <p className="mt-2 text-[12px] text-muted">
              {r?.filing ? `${r.filing.issuer} · as of ${r.filing.asOf} · every public stock token, not only this chain · ` : ""}
              {r?.filing && (
                <a href={r.filing.url} target="_blank" rel="noreferrer noopener" className="text-text underline decoration-white/30 underline-offset-4 hover:decoration-white">
                  Read the filing ↗
                </a>
              )}
            </p>
          </div>
        </div>
        {/* the two figures on one scale */}
        <div className="mt-5 space-y-2">
          {(
            [
              ["On chain", chain, "bg-leaf"],
              ["Filing", back, "bg-[#8f9bff]"],
            ] as const
          ).map(([k, v, c]) => (
            <div key={k} className="grid grid-cols-[4.5rem_1fr_5rem] items-center gap-3 font-mono text-[11.5px]">
              <span className="text-(--stx-dim)">{k}</span>
              <span className="h-[8px] overflow-hidden rounded-full bg-[#15181d]">
                <span className={cx("block h-full rounded-full transition-[width] duration-1000", c)} style={{ width: v ? `${(v / top) * 100}%` : "0%" }} />
              </span>
              <span className="text-right text-muted">{v ? usd(v) : "—"}</span>
            </div>
          ))}
        </div>
      </Panel>

      {r?.error ? (
        <p className="stx-panel px-4 py-4 text-[13px] text-flesh">{r.error}</p>
      ) : (
        <Panel
          title="Every issuer token on this chain"
          note={r ? `${rowsAll.length} tokens, by worth` : "reading…"}
          flush
          foot="The filing says the issuer must buy the underlying shares and hold them as collateral, and that a token pays cash at the share's market price on redemption, with no shareholder rights. It is the issuer's own statement, not an outside audit, and it is dated: the chain figure moves every block."
        >
          <div className="overflow-x-auto">
            <table className="stx-table">
              <thead>
                <tr>
                  <th scope="col">Token</th>
                  <th scope="col" className="num">Supply on chain</th>
                  <th scope="col" className="num">Chain price</th>
                  <th scope="col" className="num">Worth now</th>
                  <th scope="col">Share</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.token}>
                    <td>
                      <span className="flex items-center gap-2.5">
                        <TokenAvatar address={x.token} symbol={x.symbol} stock size={24} />
                        <span className="min-w-0">
                          <a href={SCAN + x.token} target="_blank" rel="noreferrer noopener" className="block font-mono text-[12.5px] font-semibold text-text hover:underline">{`${x.symbol} ↗`}</a>
                          <span className="block truncate text-[11.5px] text-(--stx-dim)">{x.name}</span>
                        </span>
                      </span>
                    </td>
                    <td className="num text-text">{num(x.supply)}</td>
                    <td className="num text-muted">{x.price !== null ? `$${x.price.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "—"}</td>
                    <td className="num text-text">{x.value !== null ? usd(x.value) : "—"}</td>
                    <td className="w-[22%]">
                      <span className="flex items-center gap-2">
                        <span className="h-[5px] flex-1 overflow-hidden rounded-full bg-[#15181d]">
                          <span className="block h-full rounded-full bg-leaf/80" style={{ width: `${((x.value ?? 0) / maxRow) * 100}%` }} />
                        </span>
                        <span className="w-12 text-right font-mono text-[11.5px] text-(--stx-dim)">{chain && x.value ? `${((x.value / chain) * 100).toFixed(1)}%` : ""}</span>
                      </span>
                    </td>
                  </tr>
                ))}
                {!r && (
                  <tr>
                    <td colSpan={5} className="h-40">
                      <i className="stx-skel w-full" />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {rowsAll.length > 20 && (
              <button type="button" onClick={() => setAll((v) => !v)} className="mx-4 mb-3 mt-1 rounded-lg border border-(--stx-line2) px-3 py-1.5 text-[12px] text-text hover:border-white/30">
                {all ? "Show the top 20" : `Show all ${rowsAll.length}`}
              </button>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
