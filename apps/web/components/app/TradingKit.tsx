"use client";

/**
 * Trade → Trading kit: the everyday calculators in one place (idea from a holder).
 *  - PnL: entry, exit, size and fees → result, and the price that breaks even after fees.
 *  - Position size: account, risk per trade, entry and stop → how big the position may be.
 *  - DCA: several buys → average price, coins held, and the result at a price you set.
 *  - Slippage: a real quote at your size from /api/quote: what arrives, the price impact, the minimum at each tolerance.
 *  - Gas: the chain's gas price now (/api/net) and ETH in dollars → what common actions cost.
 *  - Market cap: price × supply both ways, and what a target market cap means for the price.
 * Everything is computed in the browser except the two live reads; nothing is signed.
 */
import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Instrument, Readout, Seg } from "./kit";

const TOOLS = [
  { id: "pnl", label: "PnL" },
  { id: "size", label: "Position size" },
  { id: "dca", label: "DCA" },
  { id: "slip", label: "Slippage" },
  { id: "gas", label: "Gas" },
  { id: "mcap", label: "Market cap" },
] as const;
type ToolId = (typeof TOOLS)[number]["id"];

const n = (s: string) => {
  const v = Number(s.replace(/,/g, ""));
  return Number.isFinite(v) ? v : 0;
};
const usd = (v: number) => (!Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 1 ? 2 : 6 })}`);
const num = (v: number) => (!Number.isFinite(v) ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 4 : 8 }));
const pct = (v: number) => (!Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);

function Field({ label, value, set, unit }: { label: string; value: string; set: (s: string) => void; unit?: string }) {
  return (
    <label className="block">
      <span className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">{label}</span>
      <span className="mt-2 flex border border-line focus-within:border-ui/60">
        <input inputMode="decimal" value={value} onChange={(e) => set(e.target.value.replace(/[^\d.,]/g, ""))} className="min-w-0 flex-1 bg-transparent px-3 py-2.5 font-mono text-sm text-text focus:outline-none" />
        {unit && <span className="flex items-center px-3 font-medium text-[12px] uppercase tracking-[0.08em] text-muted">{unit}</span>}
      </span>
    </label>
  );
}

function Pnl() {
  const [entry, setEntry] = useState("0.0001");
  const [exit, setExit] = useState("0.00015");
  const [size, setSize] = useState("500");
  const [fee, setFee] = useState("1");
  const E = n(entry), X = n(exit), S = n(size), F = n(fee) / 100;
  const coins = E > 0 ? (S * (1 - F)) / E : 0;
  const out = coins * X * (1 - F);
  const res = out - S;
  const breakeven = coins > 0 ? S / (coins * (1 - F)) : 0;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <div className="space-y-4">
        <Field label="Entry price" value={entry} set={setEntry} unit="USD" />
        <Field label="Exit price" value={exit} set={setExit} unit="USD" />
        <Field label="Size" value={size} set={setSize} unit="USD" />
        <Field label="Fees and slippage, each way" value={fee} set={setFee} unit="%" />
      </div>
      <div className="grid self-start content-start gap-px bg-line sm:grid-cols-2">
        <Readout label="Result" value={usd(res)} tone={res >= 0 ? "good" : "bad"} sub={S > 0 ? pct((res / S) * 100) : "—"} />
        <Readout label="You get back" value={usd(out)} sub="after the exit fee" />
        <Readout label="Coins bought" value={num(coins)} sub="after the entry fee" />
        <Readout label="Break-even price" value={usd(breakeven)} sub={E > 0 ? `${pct((breakeven / E - 1) * 100)} from entry` : "—"} />
      </div>
    </div>
  );
}

function Size() {
  const [acct, setAcct] = useState("2000");
  const [risk, setRisk] = useState("2");
  const [entry, setEntry] = useState("1.00");
  const [stop, setStop] = useState("0.90");
  const A = n(acct), R = n(risk) / 100, E = n(entry), St = n(stop);
  const lose = A * R;
  const dist = E > 0 ? Math.abs(E - St) / E : 0;
  const pos = dist > 0 ? lose / dist : 0;
  const capped = Math.min(pos, A);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <div className="space-y-4">
        <Field label="Account" value={acct} set={setAcct} unit="USD" />
        <Field label="Risk per trade" value={risk} set={setRisk} unit="%" />
        <Field label="Entry price" value={entry} set={setEntry} unit="USD" />
        <Field label="Stop price" value={stop} set={setStop} unit="USD" />
      </div>
      <div className="grid self-start content-start gap-px bg-line sm:grid-cols-2">
        <Readout label="Position size" value={usd(capped)} sub={pos > A ? "capped at the whole account" : `${A > 0 ? ((capped / A) * 100).toFixed(1) : "0"}% of the account`} />
        <Readout label="Coins" value={E > 0 ? num(capped / E) : "—"} sub="at the entry price" />
        <Readout label="Lost at the stop" value={usd(Math.min(lose, capped * dist))} tone="bad" sub={`${(R * 100).toFixed(1)}% of the account`} />
        <Readout label="Stop distance" value={`${(dist * 100).toFixed(2)}%`} sub="from entry" />
      </div>
    </div>
  );
}

function Dca() {
  const [buys, setBuys] = useState<{ p: string; a: string }[]>([
    { p: "0.00012", a: "100" },
    { p: "0.00009", a: "100" },
    { p: "0.00007", a: "100" },
  ]);
  const [now, setNow] = useState("0.0001");
  const set = (i: number, k: "p" | "a", v: string) => setBuys((b) => b.map((x, j) => (j === i ? { ...x, [k]: v.replace(/[^\d.,]/g, "") } : x)));
  const spent = buys.reduce((s, b) => s + n(b.a), 0);
  const coins = buys.reduce((s, b) => s + (n(b.p) > 0 ? n(b.a) / n(b.p) : 0), 0);
  const avg = coins > 0 ? spent / coins : 0;
  const value = coins * n(now);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
      <div>
        <ul className="space-y-2">
          {buys.map((b, i) => (
            <li key={i} className="grid grid-cols-[2rem_1fr_1fr_1.5rem] items-center gap-2">
              <span className="font-mono text-[12px] text-muted">{String(i + 1).padStart(2, "0")}</span>
              <input aria-label={`Buy ${i + 1} price`} inputMode="decimal" value={b.p} onChange={(e) => set(i, "p", e.target.value)} placeholder="price" className="min-w-0 border border-line bg-transparent px-2.5 py-2 font-mono text-[13px] text-text focus:border-ui/60 focus:outline-none" />
              <input aria-label={`Buy ${i + 1} amount in USD`} inputMode="decimal" value={b.a} onChange={(e) => set(i, "a", e.target.value)} placeholder="USD" className="min-w-0 border border-line bg-transparent px-2.5 py-2 font-mono text-[13px] text-text focus:border-ui/60 focus:outline-none" />
              <button type="button" aria-label={`Remove buy ${i + 1}`} onClick={() => setBuys((x) => (x.length > 1 ? x.filter((_, j) => j !== i) : x))} className="text-muted hover:text-flesh">
                ×
              </button>
            </li>
          ))}
        </ul>
        <button type="button" disabled={buys.length >= 12} onClick={() => setBuys((x) => [...x, { p: "", a: "" }])} className="mt-3 rounded-md border border-line px-3 py-1.5 text-[12.5px] text-muted hover:text-text disabled:opacity-40">
          + Add a buy
        </button>
        <div className="mt-4">
          <Field label="Price now" value={now} set={setNow} unit="USD" />
        </div>
      </div>
      <div className="grid self-start content-start gap-px bg-line sm:grid-cols-2">
        <Readout label="Average price" value={usd(avg)} sub={`${buys.length} buys`} />
        <Readout label="Coins held" value={num(coins)} sub={`${usd(spent)} spent`} />
        <Readout label="Worth now" value={usd(value)} sub={`at ${usd(n(now))}`} />
        <Readout label="Result" value={usd(value - spent)} tone={value >= spent ? "good" : "bad"} sub={spent > 0 ? pct((value / spent - 1) * 100) : "—"} />
      </div>
    </div>
  );
}

type QuoteR = { from?: { symbol: string; decimals: number }; to?: { symbol: string; decimals: number }; routes?: { amountOut: string | null }[]; best?: number | null; impact?: number | null; error?: string };
function Slip() {
  const [from, setFrom] = useState("ETH");
  const [to, setTo] = useState("USDG");
  const [amt, setAmt] = useState("1");
  const [q, setQ] = useState<{ key: string; r: QuoteR } | null>(null);
  const key = `${from}|${to}|${amt}`;
  useEffect(() => {
    if (!(n(amt) > 0) || !from.trim() || !to.trim()) return;
    let off = false;
    const t = setTimeout(() => {
      fetch(`/api/quote?from=${encodeURIComponent(from.trim())}&to=${encodeURIComponent(to.trim())}&amount=${encodeURIComponent(amt)}&ask=1`)
        .then((r) => r.json() as Promise<QuoteR>)
        .then((j) => !off && setQ({ key, r: j }))
        .catch(() => !off && setQ({ key, r: { error: "No answer." } }));
    }, 500);
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [key, amt, from, to]);
  const r = q && q.key === key ? q.r : null;
  const best = r && r.best != null && r.routes ? r.routes[r.best] : null;
  const out = best?.amountOut && r?.to ? Number(best.amountOut) / 10 ** r.to.decimals : null;
  const impact = r?.impact != null ? Math.max(0, r.impact) : null;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <div className="space-y-4">
        <label className="block">
          <span className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">Sell</span>
          <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="ETH, USDG or a token address" spellCheck={false} className="mt-2 w-full border border-line bg-transparent px-3 py-2.5 font-mono text-sm text-text focus:border-ui/60 focus:outline-none" />
        </label>
        <label className="block">
          <span className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">For</span>
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="ETH, USDG or a token address" spellCheck={false} className="mt-2 w-full border border-line bg-transparent px-3 py-2.5 font-mono text-sm text-text focus:border-ui/60 focus:outline-none" />
        </label>
        <Field label="Amount" value={amt} set={setAmt} unit={r?.from?.symbol ?? from.slice(0, 6)} />
        <p className="text-[12px] text-muted">A real quote at the latest block, every route compared. Nothing is signed.</p>
      </div>
      <div>
        <div className="grid gap-px bg-line sm:grid-cols-2">
          <Readout label="You get" value={out == null ? (r?.error ? "—" : "…") : num(out)} sub={r?.error ?? (r?.to ? `${r.to.symbol}, best of ${r.routes?.length ?? 0} routes` : "quoting")} />
          <Readout label="Price impact" value={impact == null ? "—" : `${(impact * 100).toFixed(2)}%`} tone={impact != null && impact > 0.05 ? "bad" : undefined} sub={impact == null ? "—" : impact < 0.01 ? "small for this pool" : impact < 0.05 ? "noticeable" : "large: cut the size"} />
        </div>
        {out != null && (
          <table className="mt-4 w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-line font-medium text-[12px] uppercase tracking-[0.08em] text-muted">
                <th className="py-2 font-medium">Slippage tolerance</th>
                <th className="py-2 text-right font-medium">Minimum you accept</th>
              </tr>
            </thead>
            <tbody>
              {[0.005, 0.01, 0.03, 0.05].map((s) => (
                <tr key={s} className="border-b border-line/60 font-mono">
                  <td className="py-2 text-muted">{`${s * 100}%`}</td>
                  <td className="py-2 text-right text-text">{`${num(out * (1 - s))} ${r?.to?.symbol ?? ""}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// typical gas units per action on Robinhood Chain; the swap screen always shows the exact figure for a real route
const ACTIONS = [
  { k: "Send ETH", gas: 21_000 },
  { k: "Send a token", gas: 55_000 },
  { k: "Approve or revoke", gas: 46_000 },
  { k: "Swap on a V2 pool", gas: 150_000 },
  { k: "Swap on a v4 pool", gas: 320_000 },
  { k: "Add liquidity", gas: 280_000 },
];
function Gas() {
  const [g, setG] = useState<{ gwei: number; eth: number | null } | null>(null);
  useEffect(() => {
    let off = false;
    const load = () =>
      Promise.all([
        fetch("/api/net").then((r) => r.json() as Promise<{ gasPriceGwei?: string }>),
        fetch("/api/quote?from=ETH&to=USDG&amount=1")
          .then((r) => r.json() as Promise<QuoteR>)
          .catch(() => null),
      ])
        .then(([net, q]) => {
          if (off) return;
          const b = q && q.best != null && q.routes ? q.routes[q.best] : null;
          setG({ gwei: Number(net.gasPriceGwei ?? 0), eth: b?.amountOut && q?.to ? Number(b.amountOut) / 10 ** q.to.decimals : null });
        })
        .catch(() => undefined);
    void load();
    const id = setInterval(load, 30_000);
    return () => {
      off = true;
      clearInterval(id);
    };
  }, []);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <div className="grid self-start content-start gap-px bg-line">
        <Readout label="Gas price now" value={g ? `${g.gwei.toFixed(3)} gwei` : "…"} sub="Robinhood Chain, refreshed every 30 s" />
        <Readout label="ETH" value={g?.eth ? usd(g.eth) : "…"} sub="best route to USDG" />
      </div>
      <table className="w-full border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-line font-medium text-[12px] uppercase tracking-[0.08em] text-muted">
            <th className="py-2 font-medium">Action</th>
            <th className="py-2 text-right font-medium">Typical gas</th>
            <th className="py-2 text-right font-medium">Cost now</th>
          </tr>
        </thead>
        <tbody>
          {ACTIONS.map((a) => {
            const eth = g ? (a.gas * g.gwei) / 1e9 : null;
            return (
              <tr key={a.k} className="border-b border-line/60">
                <td className="py-2.5 text-text">{a.k}</td>
                <td className="py-2.5 text-right font-mono text-muted">{a.gas.toLocaleString("en-US")}</td>
                <td className="py-2.5 text-right font-mono text-text">{eth == null ? "…" : g?.eth ? usd(eth * g.eth) : `${num(eth)} ETH`}</td>
              </tr>
            );
          })}
        </tbody>
        <caption className="caption-bottom pt-3 text-left text-[12px] text-muted">Typical figures: the swap screen shows the exact gas of your route before you sign.</caption>
      </table>
    </div>
  );
}

function Mcap() {
  const [price, setPrice] = useState("0.00005");
  const [supply, setSupply] = useState("1000000000");
  const [target, setTarget] = useState("1000000");
  const P = n(price), S = n(supply), T = n(target);
  const mcap = P * S;
  const tp = S > 0 ? T / S : 0;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <div className="space-y-4">
        <Field label="Price" value={price} set={setPrice} unit="USD" />
        <Field label="Supply" value={supply} set={setSupply} unit="coins" />
        <Field label="Target market cap" value={target} set={setTarget} unit="USD" />
      </div>
      <div className="grid self-start content-start gap-px bg-line sm:grid-cols-2">
        <Readout label="Market cap now" value={usd(mcap)} sub="price × supply" />
        <Readout label="Price at the target" value={usd(tp)} sub={P > 0 ? `${(tp / P).toFixed(2)}× the price now` : "—"} />
        <Readout label="Needed move" value={P > 0 ? pct((tp / P - 1) * 100) : "—"} tone={tp >= P ? "good" : "bad"} sub="from the price now" />
        <Readout label="$1,000 at this price" value={P > 0 ? `${num(1000 / P)} coins` : "—"} sub={P > 0 && S > 0 ? `${((1000 / P / S) * 100).toFixed(4)}% of supply` : "—"} />
      </div>
    </div>
  );
}

export function TradingKit() {
  const [tool, setTool] = useState<ToolId>("pnl");
  const body = useMemo(() => ({ pnl: <Pnl />, size: <Size />, dca: <Dca />, slip: <Slip />, gas: <Gas />, mcap: <Mcap /> })[tool], [tool]);
  const label = TOOLS.find((t) => t.id === tool)!.label;
  return (
    <Instrument code="T-09" title={`Trading kit · ${label}`} status={<Seg label="Calculator" value={tool} options={TOOLS} onChange={setTool} />} foot={<span>Calculators run in your browser. Slippage and gas read the chain live; nothing is signed.</span>}>
      <div className={cx("p-5")}>{body}</div>
    </Instrument>
  );
}
