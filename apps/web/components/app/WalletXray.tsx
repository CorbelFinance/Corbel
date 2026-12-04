"use client";

/**
 * Wallet · X-ray. What a wallet is worth at spot against what selling each holding would really pay right now:
 * every whole balance is sold into ETH in a simulation on every route at the latest block. Read-only.
 */
import { useUnits } from "./useNet";
import { useCallback, useContext, useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Bay } from "./Bay";
import { Verdict, short } from "./kit";
import { InDesk, WalletPick } from "./WalletPick";
import { TokenAvatar } from "./TokenAvatar";

type Row = { token: string; symbol: string | null; copy: boolean; amount: number; spot: number | null; exit: number | null; impact: number | null; route: string | null; reason: string | null; kind: "ok" | "none" | "unread" };
type R = { address: string; block: string; eth: number; usdgPerEth: number | null; rows: Row[]; more: number; totals: { spot: number; exit: number; stuck: number; unread: number; unpriced?: number; copies?: number }; at: number; error?: string };

const SCAN = "https://robinhoodchain.blockscout.com";
const eth = (v: number) => (v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(3) : v >= 0.0001 ? v.toFixed(4) : v >= 0.000001 ? v.toFixed(6) : v > 0 ? "<0.000001" : "0");
const amt = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : v.toLocaleString("en-US", { maximumFractionDigits: 4 }));

/** Seconds since a read started, for the wait of up to two minutes. */
function useElapsed(on: boolean) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t0 = Date.now();
    void Promise.resolve().then(() => setS(0));
    const t = setInterval(() => setS(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, [on]);
  return s;
}

export function WalletXray() {
  const desk = useContext(InDesk);
  const U = useUnits();
  const [r, setR] = useState<R | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (a: string) => {
    setBusy(true);
    setErr(null);
    try {
      let res = await fetch(`/api/xray?address=${a}`, { cache: "no-store" });
      // a wallet with many tokens takes longer than one request: the answer keeps being read, so ask again
      for (let i = 0; res.status === 202 && i < 12; i++) {
        await new Promise((r) => setTimeout(r, 2_000));
        res = await fetch(`/api/xray?address=${a}`, { cache: "no-store" });
      }
      if (res.status === 202) return setErr("Still reading this wallet. Try again in a minute.");
      const j = (await res.json()) as R;
      if (!res.ok || j.error) return setErr(j.error ?? "The chain did not answer.");
      setR(j);
    } catch {
      setErr("No answer. Try again.");
    } finally {
      setBusy(false);
    }
  }, []);

  const secs = useElapsed(busy);
  const t = r?.totals;
  const kept = t && t.spot > 0 ? t.exit / t.spot : null;
  const usd = (v: number) => {
    if (!r?.usdgPerEth) return "";
    const d = v * r.usdgPerEth;
    return ` · ${d >= 100 ? `$${d.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : d >= 0.01 ? `$${d.toFixed(2)}` : "under a cent"}`;
  };
  return (
    <div className="space-y-4">
      {desk && <WalletPick onPick={(a) => void load(a)} busy={busy} cta="X-ray it" ask="Sells every holding whole in a simulation at the latest block. Up to two minutes; nothing is signed." />}
      {desk && busy && (
        <section className="stx-panel px-4 py-4">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[13.5px] text-(--stx-text)">{`Selling every holding whole into ${U.native}, in a simulation at the latest block`}</p>
            <span className="font-mono text-[12px] text-(--stx-muted)">{`${secs}s · up to 120s`}</span>
          </div>
          <div className="wd-bar mt-3">
            <i style={{ width: `${Math.min(96, (secs / 120) * 100)}%`, background: "var(--stx-acc)", transition: "width 1s linear" }} />
          </div>
          <p className="mt-2 text-[12px] text-(--stx-dim)">Every route is tried for each token; nothing is signed or sent.</p>
        </section>
      )}
      {desk && err && <p className="stx-panel px-4 py-3 text-[13px] text-(--stx-down)">{err}</p>}
      {desk && !r && !busy && (
        <section aria-label="How the X-ray is read" className="stx-panel overflow-hidden">
          <header className="stx-head">
            <span className="stx-title">How the X-ray is read</span>
            <span className="stx-note">kept = what a whole sale pays ÷ the price of a small sale</span>
          </header>
          <div className="grid divide-y divide-(--stx-line) md:grid-cols-3 md:divide-x md:divide-y-0">
            {[
              ["good", "Mostly sellable", "90% or more kept", "The pools are deep enough for what it holds. The price on the screen is close to what it would get.", [90, 100]],
              ["mid", "Thin exits", "50% to 90% kept", "Selling everything at once costs real money in price impact. Selling in parts costs less.", [50, 90]],
              ["bad", "Worth far less than it shows", "under 50% kept", "The balance looks big only at a small sale's price. Tokens with no route out count as zero.", [0, 50]],
            ].map(([tone, k, rule, line, band]) => (
              <div key={k as string} className="space-y-2 px-5 py-4">
                <span className="wd-tag" data-tone={tone as string}>{k}</span>
                <p className="font-mono text-[12.5px] text-(--stx-text)">{rule}</p>
                {/* the band of "kept" this verdict covers, on a 0 to 100% scale */}
                <div className="wd-bar" aria-hidden>
                  <i style={{ left: `${(band as [number, number])[0]}%`, width: `${(band as [number, number])[1] - (band as [number, number])[0]}%`, background: tone === "good" ? "#6fe7a8" : tone === "mid" ? "#e3b341" : "#ff4560" }} />
                </div>
                <p className="text-[13px] text-(--stx-muted)">{line}</p>
              </div>
            ))}
          </div>
          <p className="stx-foot">{`Each holding is sold whole into ${U.native} on every route, in a simulation at the latest block. Tokens that only wear a base asset's ticker are left out.`}</p>
        </section>
      )}
      {!desk && (
      <Bay
        tone="violet"
        kicker="X-ray"
        title="What this wallet could really sell for"
        busy={busy}
        foot={<span>{`Each holding is sold whole into ${U.native} in a simulation at the latest block, on every route. Nothing is signed. Takes up to two minutes.`}</span>}
      >
        <div className="py-4">
          <WalletPick onPick={(a) => void load(a)} busy={busy} cta="X-ray it" />
          {err && <p className="mx-5 mt-3 text-[13px] text-flesh">{err}</p>}
        </div>
      </Bay>
      )}

      {r && t && (
        <Verdict
          kicker={kept === null ? "Nothing to sell" : kept >= 0.9 ? "Mostly sellable" : kept >= 0.5 ? "Thin exits" : "Worth far less than it shows"}
          tone={kept === null ? "good" : kept >= 0.9 ? "good" : kept >= 0.5 ? "caution" : "bad"}
          value={kept === null ? "0" : kept > 1 ? "100%" : `${Math.round(kept * 100)}%`}
          valueLabel="of the price shown is what a whole sale pays"
          source={`chain · block ${Number(r.block).toLocaleString("en-US")} · ${new Date(r.at).toUTCString().slice(17, 22)} UTC`}
          facts={[
            ["At a small sale's price", `${eth(t.spot)} ${U.native}${usd(t.spot)}`],
            ["A sale pays", `${eth(t.exit)} ${U.native}${usd(t.exit)}`],
            ["No exit at all", t.unread ? `${t.stuck} · ${t.unread} not simulated` : String(t.stuck)],
            [`${U.native} and ${U.wrapped} held`, `${eth(r.eth)} ${U.native}`],
          ]}
        >
          {kept === null
            ? `This wallet holds no token with a pool price, only ${U.native} or nothing.`
            : `At the price of a small sale the tokens are worth ${eth(t.spot)} ${U.native}. Selling each one whole would pay ${eth(t.exit)} ${U.native}${kept < 0.995 ? ": the rest is price impact" : ", almost all of it"}${t.stuck ? `, and ${t.stuck} token${t.stuck === 1 ? " has" : "s have"} no route out` : ""}.${t.unpriced ? ` Tokens with no spot price would pay ${eth(t.unpriced)} ${U.native} more.` : ""}${t.copies ? ` ${t.copies} tokens only wear the ticker of a base asset: they are bait and are left out.` : ""}`}
        </Verdict>
      )}

      {r && r.rows.length > 0 && (
        <section className="stx-panel overflow-hidden">
          <header className="stx-head">
            <span className="stx-title">Each holding, sold whole</span>
            <span className="stx-note">{`${r.rows.length} tokens · block ${Number(r.block).toLocaleString("en-US")}`}</span>
          </header>
          <div className="overflow-x-auto px-3 pb-2">
            <table className="wd-rows min-w-[780px]">
              <thead>
                <tr>
                  {["Token", `Small-sale price, ${U.native}`, `A whole sale pays, ${U.native}`, "Kept", "Route"].map((h, i) => (
                    <th key={h} scope="col" className={i === 1 || i === 2 ? "text-right" : undefined}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.rows.map((x) => {
                  const k = x.spot && x.exit !== null ? x.exit / x.spot : null;
                  return (
                    <tr key={x.token}>
                      <td>
                        <span className="flex items-center gap-2.5">
                          <TokenAvatar address={x.token} symbol={x.symbol} size={30} />
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5">
                              <a href={`/app/trust/check?q=${x.token}`} className="font-medium text-text hover:underline">{x.symbol ?? short(x.token)}</a>
                              {x.copy && <span className="wd-tag" data-tone="bad" title={`Not the real ${x.symbol}: another contract, ${short(x.token)}`}>copy</span>}
                            </span>
                            <span className="sub">{`${amt(x.amount)} held · ${short(x.token)}`}</span>
                          </span>
                        </span>
                      </td>
                      <td className="num">{x.spot === null ? "—" : eth(x.spot)}<span className="sub">{x.spot === null ? "no pool price" : usd(x.spot).replace(" · ", "") || " "}</span></td>
                      <td className="num">
                        {x.kind === "none" ? <span className="wd-tag" data-tone="bad">No exit</span> : x.kind === "unread" ? <span className="wd-tag" data-tone="dim">Not read</span> : eth(x.exit ?? 0)}
                        <span className="sub">{x.kind === "ok" && x.exit !== null ? usd(x.exit).replace(" · ", "") || " " : " "}</span>
                      </td>
                      <td className="min-w-[8rem]">
                        <span className={cx("font-mono text-[12.5px]", k === null ? "text-muted" : k >= 0.9 ? "text-(--stx-up)" : k >= 0.5 ? "text-(--stx-warn)" : "text-(--stx-down)")}>{k === null ? "—" : `${Math.round(Math.min(k, 9.99) * 100)}%`}</span>
                        <span className="wd-bar mt-1.5 block">
                          <i style={{ width: `${k === null ? 0 : Math.min(100, k * 100)}%`, background: k === null ? "#2a2e35" : k >= 0.9 ? "#6fe7a8" : k >= 0.5 ? "#e3b341" : "#ff4560" }} />
                        </span>
                      </td>
                      <td className="text-[12px] text-muted">{x.route ?? x.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="stx-foot">
            {`Pool math only: a token that taxes or blocks its own sells pays less than this; open it in the token check. ${r.more ? `${r.more} smaller holding${r.more === 1 ? " is" : "s are"} not shown. ` : ""}`}
            <a href={`${SCAN}/address/${r.address}`} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-text">The wallet on the explorer ↗</a>
          </p>
        </section>
      )}
    </div>
  );
}
