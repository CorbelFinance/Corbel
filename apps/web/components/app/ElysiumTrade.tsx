"use client";

/**
 * Elysium terminal panes: the chart (candles from every swap of the token's deepest pools), the tape, and the ticket
 * that swaps from the person's own wallet through Uniswap's Universal Router on Elysium. Before the first signature the
 * whole sequence (approval, Permit2, swap) is run as if signed; a pool that refuses the router is never offered.
 */
import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { toBars, type Tick } from "./Candles";
import { Chart } from "./Chart";
import { Idle, Instrument, Led } from "./kit";
import { useLinked } from "./wallet";

const TEAL = "#33bfe0";
const CHAIN = 99901;
const EXPLORER = "https://elysium.kinetiq.xyz/explorer";
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(v < 10 ? 2 : 0)}`);
const px = (v: number | null) => (v === null ? "—" : v >= 1 ? `$${v.toFixed(4)}` : `$${v.toPrecision(4)}`);
const num = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 3 : 6 });

type Trade = { t: number; price: number; usd: number; amount: number; side: "buy" | "sell"; tx: string; venue: string; pool: string };
type Trades = { price: number | null; change: number | null; volume: number; buys: number; sells: number; trades: Trade[]; pools: { pool: string; venue: string; liquidity: number; trades: number }[]; error?: string };

function useTrades(token: string | null) {
  const [d, setD] = useState<Trades | null>(null);
  useEffect(() => {
    if (!token) return;
    let live = true;
    void Promise.resolve().then(() => live && setD(null));
    const get = () =>
      fetch(`/api/elysium/trades?token=${token}&hours=24`)
        .then((r) => r.json() as Promise<Trades>)
        .then((j) => live && setD(j))
        .catch(() => undefined);
    void get();
    const t = setInterval(get, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [token]);
  return d;
}

/** The chart: candles from every swap of the last 24 hours, in dollars. */
export function ElyChart({ token, symbol }: { token: string | null; symbol: string | null }) {
  const d = useTrades(token);
  const [tf, setTf] = useState<60 | 300 | 900 | 3600>(300);
  const bars = useMemo(() => (d?.trades?.length ? toBars(d.trades.map((x): Tick => ({ t: x.t, price: x.price, vol: x.usd, side: x.side })), tf) : []), [d, tf]);
  return (
    <Instrument
      code="EL-7"
      title={symbol ? `${symbol} · chart` : "Chart"}
      status={d && !d.error ? <span className="font-mono text-[12px] tabular-nums text-muted">{`${px(d.price)}${d.change !== null ? ` · ${d.change >= 0 ? "+" : ""}${(d.change * 100).toFixed(1)}%` : ""}`}</span> : undefined}
      foot={<span>{d?.pools?.length ? `Every swap on ${d.pools.length} pool${d.pools.length === 1 ? "" : "s"} (${d.pools.map((p) => p.venue).join(", ")}), read from the chain and priced in dollars. Refreshes every 30 seconds.` : "Every swap of the token's deepest pools, read from the chain."}</span>}
    >
      <div className="flex items-center gap-1 border-b border-line px-3 py-2" role="group" aria-label="Candle size">
        {([60, 300, 900, 3600] as const).map((s) => (
          <button key={s} type="button" aria-pressed={tf === s} onClick={() => setTf(s)} className={cx("rounded-md px-2 py-1 font-mono text-[12px]", tf === s ? "bg-white/[0.07] text-text" : "text-muted hover:text-text")}>
            {s === 60 ? "1m" : s === 300 ? "5m" : s === 900 ? "15m" : "1h"}
          </button>
        ))}
        {d && !d.error && <span className="ml-auto font-mono text-[12px] text-muted">{`24h ${usd(d.volume)} · ${d.buys} buys / ${d.sells} sells`}</span>}
      </div>
      {!token ? <Idle className="min-h-72">Pick a token</Idle> : !d ? <Idle className="min-h-72">Reading every swap from the chain</Idle> : d.error ? <Idle className="min-h-72">{d.error}</Idle> : bars.length < 2 ? <Idle className="min-h-72">Too few swaps in the last 24 hours to draw</Idle> : <Chart bars={bars} mode="candles" unit="USD" height={360} />}
    </Instrument>
  );
}

/** The tape: the newest swaps, buys and sells, each linked to its transaction. */
export function ElyTape({ token, symbol }: { token: string | null; symbol: string | null }) {
  const d = useTrades(token);
  return (
    <Instrument code="EL-8" title="Trades" status={d?.trades ? <Led tone="on" live label={`${d.trades.length}`} /> : undefined} foot={<span>Newest first, last 24 hours. Each line opens its transaction.</span>}>
      {!d ? (
        <Idle className="min-h-32">{token ? "Reading swaps" : "Pick a token"}</Idle>
      ) : (
        <ol className="max-h-[420px] divide-y divide-line overflow-y-auto font-mono text-[12px]">
          {(d.trades ?? []).slice(0, 150).map((x) => (
            <li key={`${x.tx}${x.amount}`}>
              <a href={`${EXPLORER}/tx/${x.tx}`} target="_blank" rel="noreferrer" className="grid grid-cols-[52px_40px_minmax(0,1fr)_auto] items-baseline gap-2 px-3 py-1.5 hover:bg-white/[0.03]">
                <span className="text-muted">{new Date(x.t * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
                <span className={x.side === "buy" ? "text-leaf" : "text-flesh"}>{x.side}</span>
                <span className="truncate text-text">{`${num(x.amount)} ${symbol ?? ""}`}</span>
                <span className="text-right tabular-nums text-text">{usd(x.usd)}</span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </Instrument>
  );
}

type Provider = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
type Step = { kind: "approve" | "permit2" | "swap"; label: string; to: string; data: string; value: string };
type Plan = { pool: string; venue: string; side: "buy" | "sell"; quoteOut: number; minOut: number; steps: Step[]; simulated: { ok: boolean; reason: string | null }; error?: string };

function findProvider(rdns?: string): Promise<Provider | null> {
  return new Promise((done) => {
    let found: Provider | null = null;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ info: { rdns: string }; provider: Provider }>).detail;
      if (!found && (!rdns || d.info.rdns === rdns)) found = d.provider;
    };
    window.addEventListener("eip6963:announceProvider", on);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", on);
      done(found ?? (window as unknown as { ethereum?: Provider }).ethereum ?? null);
    }, 300);
  });
}
async function waitReceipt(p: Provider, hash: string) {
  for (let i = 0; i < 90; i++) {
    const r = (await p.request({ method: "eth_getTransactionReceipt", params: [hash] })) as { status: string } | null;
    if (r) return r.status === "0x1";
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error("No receipt yet. Check the transaction on the explorer.");
}

type Quote = { pool: string; venue: string; with: string; out: number | null; error: string | null; liquidity: number };

/** The ticket: quote every pool, then swap from your own wallet through the Universal Router when a pool takes it. */
export function ElyTicket({ token, symbol }: { token: string | null; symbol: string | null }) {
  const { linked } = useLinked();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("0.1");
  const [slip, setSlip] = useState(0.01);
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ hash: string; ok: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reset = () => {
    setQuotes(null);
    setPlan(null);
    setDone(null);
    setErr(null);
  };
  useEffect(() => {
    void Promise.resolve().then(reset);
  }, [token, side]);

  async function quote() {
    if (!token || !(Number(amount) > 0)) return;
    reset();
    setBusy("Quoting every pool at the latest block");
    try {
      const q = (await fetch(`/api/elysium/quote?token=${token}&side=${side}&amount=${encodeURIComponent(amount)}`).then((r) => r.json())) as { quotes?: Quote[]; error?: string };
      if (q.error) throw new Error(q.error);
      setQuotes(q.quotes ?? []);
      if (linked?.via === "wallet") {
        setBusy("Running the swap as if signed");
        const pl = (await fetch(`/api/elysium/swap?token=${token}&side=${side}&amount=${encodeURIComponent(amount)}&slippage=${slip}&wallet=${linked.address}`).then((r) => r.json())) as Plan;
        setPlan(pl);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No answer. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function swap() {
    if (!plan?.simulated.ok || !linked) return;
    setErr(null);
    try {
      const p = await findProvider(linked.rdns);
      if (!p) throw new Error("No wallet found in this browser.");
      await p.request({ method: "eth_requestAccounts" });
      const chain = Number((await p.request({ method: "eth_chainId" })) as string);
      if (chain !== CHAIN) {
        setBusy("Switching your wallet to Elysium");
        try {
          await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${CHAIN.toString(16)}` }] });
        } catch {
          await p.request({ method: "wallet_addEthereumChain", params: [{ chainId: `0x${CHAIN.toString(16)}`, chainName: "Elysium", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: ["https://rpc.elysium.kinetiq.xyz"], blockExplorerUrls: [EXPLORER] }] });
        }
      }
      let last = "";
      for (const s of plan.steps) {
        setBusy(`${s.label}: confirm in your wallet`);
        last = (await p.request({ method: "eth_sendTransaction", params: [{ from: linked.address, to: s.to, data: s.data, value: `0x${BigInt(s.value).toString(16)}` }] })) as string;
        setBusy(`${s.label}: waiting for the block`);
        if (!(await waitReceipt(p, last))) throw new Error(`${s.label} failed on chain. Nothing after it was sent.`);
      }
      setDone({ hash: last, ok: true });
    } catch (e) {
      setErr(e instanceof Error ? e.message.slice(0, 200) : "The wallet did not send it.");
    } finally {
      setBusy(null);
    }
  }

  const main = (x: Quote) => /^(W?HYPE|USDC|USDT0?|USDH|USDe)$/i.test(x.with);
  const rows = (quotes ?? []).filter(main).concat((quotes ?? []).filter((x) => !main(x)));
  const unit = side === "buy" ? "HYPE" : symbol ?? "";
  return (
    <Instrument code="EL-5" title="Swap" busy={!!busy} foot={<span>Swaps go through Uniswap&apos;s Universal Router on Elysium, signed in your wallet. Before you sign, every step is run as if signed. Not audited, start small.</span>}>
      <div className="space-y-3 p-3">
        <div className="flex items-center gap-1" role="group" aria-label="Side">
          {(["buy", "sell"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide(s)} className={cx("flex-1 rounded-md px-3 py-1.5 text-[13px]", side === s ? (s === "buy" ? "bg-leaf/15 text-leaf" : "bg-flesh/15 text-flesh") : "text-muted hover:text-text")}>
              {s === "buy" ? `Buy ${symbol ?? ""}` : `Sell ${symbol ?? ""}`}
            </button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void quote();
          }}
        >
          <input value={amount} onChange={(e) => (setAmount(e.target.value.replace(/[^0-9.]/g, "")), setPlan(null), setDone(null))} inputMode="decimal" aria-label="Amount" className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 font-mono text-[14px] text-text" />
          <span className="self-center font-mono text-[12px] text-muted">{unit}</span>
          <button type="submit" disabled={!token || !!busy} className="h-10 rounded-lg px-3.5 text-[13px] font-medium text-[#04161b] disabled:opacity-50" style={{ background: TEAL }}>
            Quote
          </button>
        </form>
        <div className="flex items-center gap-1.5 text-[12px] text-muted" role="group" aria-label="Slippage">
          <span>Slippage</span>
          {[0.005, 0.01, 0.03, 0.05].map((v) => (
            <button key={v} type="button" aria-pressed={slip === v} onClick={() => (setSlip(v), setPlan(null))} className={cx("rounded-md px-2 py-0.5 font-mono", slip === v ? "bg-white/[0.07] text-text" : "hover:text-text")}>
              {`${v * 100}%`}
            </button>
          ))}
        </div>
        {busy && <p className="text-[12.5px] text-muted">{busy}…</p>}
        {err && <p className="text-[13px] text-flesh">{err}</p>}
        {plan && !plan.error && (
          <div className="rounded-xl border border-line p-3 text-[13px]">
            <p className="flex justify-between">
              <span className="text-muted">{`Through ${plan.venue}`}</span>
              <span className="font-mono tabular-nums">{`${num(plan.quoteOut)} ${side === "buy" ? symbol ?? "" : "HYPE"}`}</span>
            </p>
            <p className="mt-1 flex justify-between text-[12px] text-muted">
              <span>{`At least, with ${slip * 100}% slippage`}</span>
              <span className="font-mono tabular-nums">{num(plan.minOut)}</span>
            </p>
            <ol className="mt-2 space-y-0.5 text-[12px] text-muted">
              {plan.steps.map((s, i) => (
                <li key={s.kind}>{`${i + 1}. ${s.label}`}</li>
              ))}
            </ol>
            {plan.simulated.ok ? (
              <button type="button" onClick={() => void swap()} disabled={!!busy || !!done} className={cx("mt-3 h-10 w-full rounded-lg text-[13.5px] font-semibold", side === "buy" ? "bg-leaf text-[#04120a]" : "bg-flesh text-[#1a0508]", "disabled:opacity-60")}>
                {done ? "Sent" : `${side === "buy" ? "Buy" : "Sell"} with my wallet`}
              </button>
            ) : (
              <p className="mt-2 text-[12.5px] text-[#f4c152]">{plan.simulated.reason}</p>
            )}
          </div>
        )}
        {plan?.error && <p className="text-[12.5px] text-[#f4c152]">{plan.error}</p>}
        {quotes && !linked && <p className="text-[12.5px] text-muted">Connect a wallet (top right) to swap from it.</p>}
        {done && (
          <a href={`${EXPLORER}/tx/${done.hash}`} target="_blank" rel="noreferrer" className="block rounded-lg border border-leaf/40 px-3 py-2 text-[13px] text-leaf">
            Done: open the transaction ↗
          </a>
        )}
        {rows.length > 0 && (
          <ol className="divide-y divide-line rounded-xl border border-line text-[12.5px]">
            {rows.map((x, i) => (
              <li key={x.pool} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 px-3 py-1.5">
                <span className="truncate">
                  {i === 0 && x.out !== null && <span className="mr-1.5 rounded px-1 font-mono text-[10.5px] uppercase" style={{ color: TEAL, border: `1px solid ${TEAL}66` }}>best</span>}
                  {`${x.venue} · ${side === "buy" ? `pay ${x.with}` : `get ${x.with}`}`}
                </span>
                <span className="text-right font-mono tabular-nums">{x.out === null ? <span className="text-muted">{x.error ?? "—"}</span> : num(x.out)}</span>
                <span className="font-mono text-[11px] text-muted">{`${usd(x.liquidity)} in the pool`}</span>
                <span />
              </li>
            ))}
          </ol>
        )}
      </div>
    </Instrument>
  );
}

/**
 * The swap button of the quote page on Elysium: HYPE in for a buy, the token in for a sell. The plan comes from
 * /api/elysium/swap (every step already run as if signed); the wallet switches to Elysium and signs each step in turn.
 */
export function ElySwapAction({ from, to, amount, slippage }: { from: string; to: string; amount: string; slippage: number }) {
  const { linked } = useLinked();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const hype = (k: string) => /^(ETH|HYPE|WETH|WHYPE)$/i.test(k) || /^0x0{40}$/i.test(k);
  const side: "buy" | "sell" | null = hype(from) && !hype(to) ? "buy" : !hype(from) && hype(to) ? "sell" : null;
  const token = side === "buy" ? to : side === "sell" ? from : null;
  async function go() {
    if (!linked || !token || !side) return;
    setErr(null);
    setDone(null);
    try {
      setBusy("Running the swap as if signed");
      const plan = (await fetch(`/api/elysium/swap?token=${token}&side=${side}&amount=${encodeURIComponent(amount)}&slippage=${slippage}&wallet=${linked.address}`).then((r) => r.json())) as Plan;
      if (plan.error) throw new Error(plan.error);
      if (!plan.simulated.ok) throw new Error(plan.simulated.reason ?? "No pool takes this swap right now.");
      const p = await findProvider(linked.rdns);
      if (!p) throw new Error("No wallet found in this browser.");
      await p.request({ method: "eth_requestAccounts" });
      if (Number((await p.request({ method: "eth_chainId" })) as string) !== CHAIN) {
        setBusy("Switching your wallet to Elysium");
        try {
          await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${CHAIN.toString(16)}` }] });
        } catch {
          await p.request({ method: "wallet_addEthereumChain", params: [{ chainId: `0x${CHAIN.toString(16)}`, chainName: "Elysium", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: ["https://rpc.elysium.kinetiq.xyz"], blockExplorerUrls: [EXPLORER] }] });
        }
      }
      let last = "";
      for (const s of plan.steps) {
        setBusy(`${s.label}: confirm in your wallet`);
        last = (await p.request({ method: "eth_sendTransaction", params: [{ from: linked.address, to: s.to, data: s.data, value: `0x${BigInt(s.value).toString(16)}` }] })) as string;
        setBusy(`${s.label}: waiting for the block`);
        if (!(await waitReceipt(p, last))) throw new Error(`${s.label} failed on chain. Nothing after it was sent.`);
      }
      setDone(last);
    } catch (e) {
      setErr(e instanceof Error ? e.message.slice(0, 200) : "The wallet did not send it.");
    } finally {
      setBusy(null);
    }
  }
  if (!side) return <p className="mt-4 text-[13px] text-muted">On Elysium a swap goes between HYPE and a token: put HYPE on one side.</p>;
  if (!linked) return <p className="mt-4 text-[13px] text-muted">Connect a wallet (top right) to swap from it on Elysium.</p>;
  return (
    <div className="mt-4 space-y-2">
      <button type="button" onClick={() => void go()} disabled={!!busy || !!done} className={cx("h-12 w-full rounded-xl text-[15px] font-semibold disabled:opacity-60", side === "buy" ? "bg-leaf text-[#04120a]" : "bg-flesh text-[#1a0508]")}>
        {done ? "Sent" : busy ? `${busy}…` : `${side === "buy" ? "Buy" : "Sell"} on Elysium with my wallet`}
      </button>
      {err && <p className="text-[13px] text-flesh">{err}</p>}
      {done && (
        <a href={`${EXPLORER}/tx/${done}`} target="_blank" rel="noreferrer" className="block text-[13px] text-leaf">
          Done: open the transaction ↗
        </a>
      )}
      <p className="text-[12px] text-muted">Through Uniswap&apos;s Universal Router on Elysium. Every step is run as if signed before you sign. Not audited, start small.</p>
    </div>
  );
}
