"use client";

import { Chip } from "./stocks/Rows";
import { TokenAvatar } from "./TokenAvatar";

import { useEffect, useId, useState } from "react";
import { useSession } from "./session";
import { cx } from "@corbel/ui";
import { Instrument, Led, Meter, Readout, Seg } from "./kit";
import { LendMarkets, oracleGap, oracleKind, useLend, type LMarket } from "./LendMarkets";
import { usd } from "./stocks/Workspace";

const num = (s: string) => {
  const v = Number(s.replace(",", "."));
  return Number.isFinite(v) && v > 0 ? v : null;
};
const money = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const usdOf = (v: number) => "$" + money(v);
const SHOCKS = [5, 10, 15, 20, 30, 40, 50];
const MODES = [
  { id: "value", label: "By value" },
  { id: "token", label: "By token" },
] as const;

/**
 * Stocks → Loan. Pick a lending market and its limit and oracle price come from the chain; or type every number.
 * In "by token" mode the collateral is quantity × the market's oracle price, the price the market liquidates on.
 */
export function LoanCalc() {
  const [mode, setMode] = useState<"value" | "token">("value");
  const [collateral, setCollateral] = useState("");
  const [qty, setQty] = useState("");
  const [borrow, setBorrow] = useState("");
  const [lltv, setLltv] = useState("");
  // loan health lines (roadmap): drag the price down and watch the loan cross warning, act and liquidation
  const [drop, setDrop] = useState(0);
  const lend = useLend();
  const [market, setMarket] = useState<LMarket | null>(null);
  const ids = { c: useId(), q: useId(), b: useId(), l: useId() };
  const use = (m: LMarket) => {
    setMarket(m);
    setLltv(String(m.lltv));
    if (m.oraclePrice) setMode("token");
  };
  const picked = market?.oraclePrice ? { address: market.token, symbol: market.symbol, price: market.oraclePrice } : null;
  const c = mode === "value" ? num(collateral) : picked && num(qty) ? picked.price * num(qty)! : null;
  const b = num(borrow);
  const l = num(lltv);
  // the health panel never sits empty: until all three are typed it shows a stated example
  const exH = !(c && b && l);
  const hc = exH ? 10_000 : c!, hb = exH ? 5_000 : b!, hl = exH ? 77 : l!;
  const ltv = (hb / hc) * 100;
  const over = ltv >= hl;
  const liqDrop = !over ? (1 - hb / ((hc * hl) / 100)) * 100 : null;
  const liqValue = (hb / hl) * 100;


  const field = (id: string, label: string, v: string, set: (s: string) => void, unit: string) => (
    <div>
      <label htmlFor={id} className="text-[12px] font-medium text-(--stx-muted)">
        {label}
      </label>
      <div className="mt-1.5 flex overflow-hidden rounded-lg border border-(--stx-line2) bg-[#0e1013] focus-within:border-(--stx-acc)/60">
        <input id={id} inputMode="decimal" value={v} onChange={(e) => set(e.target.value)} className="min-w-0 flex-1 border-0 bg-transparent px-3 py-2.5 text-[16px] font-medium tabular-nums text-text focus:outline-none" />
        <span className="flex items-center border-l border-(--stx-line) px-3 text-[12px] text-(--stx-muted)">{unit}</span>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <LendMarkets data={lend} picked={market?.id ?? null} onPick={use} />
      <div className="grid gap-6 xl:grid-cols-[1fr_1.2fr]">
        <Instrument code="K-21" title="Position" status={<Seg label="Collateral input" value={mode} options={MODES} onChange={setMode} />} foot={<span>{market ? `Limit and price read from market ${market.id.slice(0, 10)}… on chain. Change any number to try your own.` : "Pick a market above to fill the limit and price from the chain, or type your own."}</span>}>
          <div className="space-y-5 p-5">
            {mode === "value" ? (
              field(ids.c, "Collateral value", collateral, setCollateral, "USD")
            ) : (
              <>
                {picked ? (
                  <p className="flex items-center gap-2.5 text-[13px] text-(--stx-muted)">
                    <TokenAvatar address={picked.address} symbol={picked.symbol} stock size={26} className="ring-1 ring-white/10" />
                    <span>
                      <span className="block font-medium text-text">{picked.symbol}</span>
                      <span className="block text-[11.5px]">{`oracle price ${usdOf(picked.price)}, the price this market liquidates on`}</span>
                    </span>
                  </p>
                ) : (
                  <p className="text-[13px] text-(--stx-muted)">Pick a market above: the token and its oracle price come from there.</p>
                )}
                {field(ids.q, "Quantity", qty, setQty, picked?.symbol ?? "tokens")}
              </>
            )}
            {field(ids.b, "Borrow", borrow, setBorrow, "USDG")}
            {field(ids.l, "Liquidation LTV of the market", lltv, setLltv, "%")}
            {market && (
              <div className="rounded-lg border border-(--stx-line) bg-white/[0.02] p-3">
                <p className="flex flex-wrap items-center gap-1.5">
                  <Chip tone="acc">{`${market.symbol} · limit ${market.lltv}%`}</Chip>
                  <Chip tone={market.available >= 1000 ? "up" : "warn"}>{`${usd(market.available)} free`}</Chip>
                  <Chip tone="dim">{`${market.borrowApr == null ? "—" : (market.borrowApr * 100).toFixed(2) + "%"} a year`}</Chip>
                  <Chip tone={oracleKind(market).tone}>{oracleKind(market).label}</Chip>
                  {oracleGap(market) != null && Math.abs(oracleGap(market)!) >= 1 && <Chip tone={Math.abs(oracleGap(market)!) >= 5 ? "down" : "warn"}>{`oracle ${oracleGap(market)! >= 0 ? "+" : ""}${oracleGap(market)!.toFixed(1)}% vs DEX`}</Chip>}
                </p>
                {b !== null && b > market.available && (
                  <p className="mt-2 text-[12.5px] text-flesh">{`This market has ${usd(market.available)} free. A ${usdOf(b)} loan cannot be taken there now.`}</p>
                )}
              </div>
            )}
          </div>
        </Instrument>

        <Instrument code="K-22" title="Health" status={exH ? <Chip tone="acc">Example · $10,000 collateral, $5,000 borrowed, 77% limit</Chip> : <Led tone={over ? "bad" : "on"} label={over ? "Liquidatable now" : "Open"} />}>
          <div aria-live="polite">
            <div className="grid gap-px bg-line sm:grid-cols-3">
              <Readout label="Collateral" value={usdOf(hc)} dim={exH} sub={exH ? "example" : mode === "token" ? "quantity × chain price" : "as typed"} />
              <Readout label="Your LTV" value={`${ltv.toFixed(1)}%`} dim={exH} tone={over ? "bad" : undefined} sub={`limit ${hl}%`} />
              <Readout label="Drop to liquidation" value={over ? "Now" : liqDrop === null ? "—" : `▼ ${liqDrop.toFixed(1)}%`} dim={exH} tone={over ? "bad" : liqDrop !== null && liqDrop < 15 ? "bad" : undefined} sub={`at ${usdOf(liqValue)} collateral`} />
            </div>
            <div className="border-t border-line p-5">
              <p className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">LTV against the limit</p>
              <div className="mt-3">
                <Meter label="Loan to value as a share of the liquidation limit" value={ltv / hl} cells={24} tone={over ? "bad" : ltv / hl > 0.8 ? "mid" : "good"} />
              </div>
            </div>
            {true ? (
              (() => {
                // the price drop at which the loan reaches a share of the limit: 80% warning, 90% act, 100% liquidation
                const at = (f: number) => Math.max(0, (1 - hb / ((hc * hl * f) / 100)) * 100);
                const lines = [
                  { k: "Warning", f: 0.8, tone: "#e3b341" },
                  { k: "Act", f: 0.9, tone: "#ff9a5c" },
                  { k: "Liquidation", f: 1, tone: "#ff4560" },
                ].map((x) => ({ ...x, d: at(x.f) }));
                const span = Math.max(60, Math.ceil((lines[2]!.d + 10) / 10) * 10);
                const nowLtv = (hb / (hc * (1 - drop / 100))) * 100;
                const state = nowLtv >= hl ? ["Liquidated", "#ff4560"] : nowLtv >= hl * 0.9 ? ["Act now: repay or add collateral", "#e3b341"] : nowLtv >= hl * 0.8 ? ["Warning", "#e3b341"] : ["Healthy", "#6fe7a8"];
                return (
                  <div className="border-t border-line p-5">
                    <p className="flex items-baseline justify-between font-medium text-[12px] uppercase tracking-[0.08em] text-muted">
                      <span>Health lines</span>
                      <span className="font-mono normal-case tracking-normal">drag the price down</span>
                    </p>
                    <div className="relative mt-6 h-10">
                      <div className="absolute inset-x-0 top-4 h-2 rounded-full bg-[linear-gradient(90deg,#1f3a2c,#3a3220_55%,#3a2224)]" />
                      {lines.map((x) => (
                        <span key={x.k} className="absolute top-0 flex -translate-x-1/2 flex-col items-center" style={{ left: `${Math.min(100, (x.d / span) * 100)}%` }}>
                          <span className="whitespace-nowrap font-mono text-[10.5px]" style={{ color: x.tone }}>{`${x.k} −${x.d.toFixed(0)}%`}</span>
                          <span className="mt-0.5 h-5 w-[2px] rounded-full" style={{ background: x.tone }} />
                        </span>
                      ))}
                      <span className="absolute top-3 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-white bg-[#0b0b0b] shadow-[0_0_10px_rgba(255,255,255,.5)]" style={{ left: `${(drop / span) * 100}%` }} />
                    </div>
                    <input type="range" min={0} max={span} step={1} value={drop} onChange={(e) => setDrop(Number(e.target.value))} aria-label="Price drop" className="mt-1 w-full accent-[#6fe7a8]" />
                    <p className="mt-2 flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                      <span className="font-mono text-muted">{`Price −${drop}% · collateral ${usdOf(hc * (1 - drop / 100))} · LTV ${nowLtv.toFixed(1)}%`}</span>
                      <span className="font-semibold" style={{ color: state[1] }}>{state[0]}</span>
                    </p>
                  </div>
                );
              })()
            ) : null}
          </div>
        </Instrument>
      </div>

      {(() => {
        // until all three numbers are typed, the ladder runs on a stated example instead of a column of dashes
        const ex = !(c && b && l);
        const C = ex ? 10_000 : c!, B = ex ? 5_000 : b!, Lm = ex ? 77 : l!;
        const rows = SHOCKS.map((s) => {
          const v = C * (1 - s / 100);
          const x = (B / v) * 100;
          const f = x / Lm;
          const st = f >= 1 ? (["Liquidated", "down"] as const) : f >= 0.9 ? (["Act now", "warn"] as const) : f >= 0.8 ? (["Warning", "warn"] as const) : (["Healthy", "up"] as const);
          // how much further the price can fall from here before the limit
          const room = f >= 1 ? 0 : (1 - B / ((v * Lm) / 100)) * 100;
          return { s, v, x, f, st, room };
        });
        const maxS = SHOCKS[SHOCKS.length - 1]!;
        return (
          <Instrument
            code="K-23"
            title="Weekend stress"
            status={ex ? <Chip tone="acc">Example · $10,000 collateral, $5,000 borrowed, 77% limit · type yours above</Chip> : <Chip tone="dim">{`${usdOf(C)} collateral · ${usdOf(B)} borrowed · ${Lm}% limit`}</Chip>}
            foot={<span>Mint and burn are shut on weekends: a gap can open in one move and nothing pulls the token back.</span>}
          >
            <div className="stx-tablewrap overflow-x-auto pt-2">
              <table className={cx("stx-table min-w-[44rem]", ex && "opacity-80")}>
                <caption className="sr-only">Loan to value after a drop in the collateral price</caption>
                <thead>
                  <tr>
                    <th scope="col">Price drop</th>
                    <th scope="col">{picked && mode === "token" ? `${picked.symbol} after` : "Collateral after"}</th>
                    <th scope="col" className="w-[36%]">LTV against the limit</th>
                    <th scope="col" className="num">Room left</th>
                    <th scope="col" className="text-right">State</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.s}>
                      <th scope="row">
                        <span className="flex items-center gap-3">
                          <span className="w-12 text-[15px] font-semibold tabular-nums text-text">{`−${r.s}%`}</span>
                          <span className="hidden h-[3px] w-20 overflow-hidden rounded-full bg-white/[0.06] sm:block">
                            <span className="block h-full rounded-full bg-flesh" style={{ width: `${(r.s / maxS) * 100}%` }} />
                          </span>
                        </span>
                      </th>
                      <td>
                        {picked && mode === "token" ? (
                          <span className="flex items-center gap-2.5">
                            <TokenAvatar address={picked.address} symbol={picked.symbol} stock size={26} className="ring-1 ring-white/10" />
                            <span>
                              <span className="block text-[13.5px] font-medium tabular-nums text-text">{`${usdOf(picked.price * (1 - r.s / 100))}`}</span>
                              <span className="block text-[11.5px] text-(--stx-dim)">{`collateral ${usdOf(r.v)}`}</span>
                            </span>
                          </span>
                        ) : (
                          <span>
                            <span className="block text-[13.5px] font-medium tabular-nums text-text">{usdOf(r.v)}</span>
                            <span className="block text-[11.5px] text-(--stx-dim)">{`from ${usdOf(C)}`}</span>
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="flex items-center gap-3">
                          <span className="relative h-[6px] flex-1 rounded-full bg-white/[0.06]">
                            <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, r.f * 100)}%`, background: r.f >= 1 ? "var(--stx-down)" : r.f >= 0.8 ? "var(--stx-warn)" : "var(--stx-up)" }} />
                            {[0.8, 0.9, 1].map((t) => (
                              <span key={t} aria-hidden className="absolute -top-[3px] h-[14px] w-px" style={{ left: `${t * 100}%`, background: t === 1 ? "#ff4560" : "#e3b341", opacity: 0.8 }} />
                            ))}
                          </span>
                          <span className={cx("w-16 text-right text-[13.5px] font-medium tabular-nums", r.f >= 1 ? "text-flesh" : "text-text")}>{`${r.x.toFixed(1)}%`}</span>
                        </span>
                      </td>
                      <td className="num">{r.room > 0 ? <span className="text-text">{`▼ ${r.room.toFixed(1)}%`}</span> : <span className="text-flesh">none</span>}</td>
                      <td className="text-right">
                        <Chip tone={r.st[1]}>{r.st[0]}</Chip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Instrument>
        );
      })()}
      <LoanAlert />
    </div>
  );
}
/**
 * Liquidation alert (roadmap): puts the signed-in wallet on the watchlist so its loans against stock tokens are checked
 * every 3 minutes; a message goes to My feed and to Telegram (when linked) as health falls through 1.10 and 1.03.
 */
function LoanAlert() {
  const auth = useSession();
  const [items, setItems] = useState<{ kind: string; value: string }[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const me = auth.address?.toLowerCase() ?? null;
  useEffect(() => {
    if (!me) return;
    void fetch("/api/account/watch", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ items?: { kind: string; value: string }[] }>)
      .then((j) => setItems(j.items ?? []))
      .catch(() => setItems([]));
  }, [me]);
  const on = !!me && !!items?.some((i) => i.kind === "address" && i.value.toLowerCase() === me);
  async function turnOn() {
    setMsg(null);
    const r = await fetch("/api/account/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "address", value: me, label: "My loans" }) });
    const j = (await r.json().catch(() => ({}))) as { items?: { kind: string; value: string }[]; error?: string };
    if (!r.ok) return setMsg(j.error ?? "That did not go through.");
    setItems(j.items ?? []);
  }
  return (
    <Instrument code="K-24" title="Liquidation alert" status={<Led tone={on ? "on" : "off"} label={on ? "On" : "Off"} />} foot={<span>Health is collateral at the market&apos;s oracle price times its liquidation LTV, over the debt. Liquidation at 1.00.</span>}>
      <div className="flex flex-wrap items-center gap-4 p-4">
        <p className="min-w-0 flex-1 text-[13.5px] leading-relaxed text-muted">
          {!me
            ? "Sign in with the wallet that holds the loan. We check its loans against stock tokens every 3 minutes and tell you when the health falls under 1.10, and again under 1.03."
            : on
              ? "On for this wallet. Messages go to My feed, and to Telegram if you linked it in your account."
              : "We check this wallet's loans against stock tokens every 3 minutes and tell you when the health falls under 1.10, and again under 1.03. In My feed, and in Telegram if you linked it."}
        </p>
        {me && !on && (
          <button type="button" onClick={() => void turnOn()} className="h-10 rounded-lg border border-leaf/60 px-4 text-[13.5px] text-text hover:bg-leaf/10">
            Alert me before a liquidation
          </button>
        )}
        {me && on && (
          <a href="/app/wallet/feed" className="font-mono text-[12.5px] text-leaf underline decoration-leaf/40 underline-offset-4">
            Open My feed
          </a>
        )}
      </div>
      {msg && <p className="px-4 pb-4 text-[13px] text-flesh">{msg}</p>}
    </Instrument>
  );
}
