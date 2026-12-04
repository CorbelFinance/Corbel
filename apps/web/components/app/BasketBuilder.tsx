"use client";

import { Panel, Toggle } from "./stocks/Workspace";
import { AvatarStack, Delta, Spark, TokenCell } from "./stocks/Rows";
/** One colour per part of a basket, so the share reads at a glance. */
const WEIGHT_TONES = ["#6fe7a8", "#5cc8e0", "#8f9bff", "#e3b341", "#ff9a5c", "#c77dff", "#ff7d95", "#7fd1b9"];
import { TokenAvatar } from "./TokenAvatar";
/**
 * Stocks · Baskets (2026-11-30): several stock tokens bought in one go, from ready baskets or your own pick, with no
 * contract of ours in the middle. Each part is quoted on its best route at the latest block (/api/quote, every venue);
 * on Buy, each part's calls come from /api/swap/plan (already run as if signed) and go to your wallet as one batch
 * (EIP-5792 wallet_sendCalls) when it can batch, otherwise one by one. Every token lands in your own wallet.
 */
import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { marketState } from "@/lib/marketHours";
import { useLinked } from "./wallet";
import { useSession } from "./session";
import { niceError, ready, txLink } from "./walletTx";

const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
type Stock = { token: string; symbol: string; name: string; volume: number; liquidity: number; change: number | null; price: number | null };
type Basket = { id: string; name: string; line: string; pick: (s: Stock[]) => Stock[] };
type Quote = { token: string; symbol: string; part: number; out: number | null; impact: number | null; err?: string };
type Step = { kind: string; label: string; to: string; data: `0x${string}`; value: string };

const bySymbols = (want: string[]) => (s: Stock[]) => want.map((w) => s.find((x) => x.symbol.toUpperCase() === w)).filter((x): x is Stock => !!x && x.liquidity >= 20_000);
/** Ready baskets: fixed lists of names, kept only where the token trades with real depth on the chain today. */
const BASKETS: Basket[] = [
  { id: "tech", name: "Big tech", line: "The largest tech names, equal parts.", pick: bySymbols(["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA"]) },
  { id: "ai", name: "AI leaders", line: "Chips, cloud and AI labs, equal parts.", pick: bySymbols(["NVDA", "ANT", "MSFT", "GOOGL", "AMD", "AVGO", "PLTR"]) },
  { id: "index", name: "Index", line: "Broad index funds on the chain.", pick: bySymbols(["QQQ", "SPY", "VOO", "IWM", "DIA"]) },
  { id: "busiest", name: "Most traded today", line: "The five stock tokens with the most volume in the last 24 hours.", pick: (s) => [...s].filter((x) => x.liquidity >= 20_000).sort((a, b) => b.volume - a.volume).slice(0, 5) },
  { id: "deep", name: "Deepest pools", line: "The five with the most liquidity: the cheapest to buy and to sell.", pick: (s) => [...s].sort((a, b) => b.liquidity - a.liquidity).slice(0, 5) },
];
const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v < 100 ? 2 : 0 })}`;
const pc = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);

export function BasketBuilder() {
  const [stocks, setStocks] = useState<Stock[] | null>(null);
  const [basket, setBasket] = useState("tech");
  const [custom, setCustom] = useState<string[]>([]);
  const [amount, setAmount] = useState("100");
  const [weighting, setWeighting] = useState<"equal" | "depth">("equal");
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ ok: boolean; text: string; txs: string[] } | null>(null);
  const { linked } = useLinked();
  const auth = useSession();
  const market = useMemo(() => marketState(), []);

  useEffect(() => {
    let off = false;
    void fetch("/api/stockmarket")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { stocks?: Stock[] } | null) => !off && j?.stocks && setStocks(j.stocks))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);

  const tokens = useMemo(() => {
    if (!stocks) return [];
    if (basket === "custom") return custom.map((t) => stocks.find((s) => s.token === t)).filter((x): x is Stock => !!x);
    return BASKETS.find((b) => b.id === basket)?.pick(stocks) ?? [];
  }, [stocks, basket, custom]);
  const A = Math.max(0, Number(amount.replace(/,/g, "")) || 0);
  const weights = useMemo(() => {
    if (!tokens.length) return [];
    if (weighting === "equal") return tokens.map(() => 1 / tokens.length);
    const sum = tokens.reduce((s, t) => s + Math.sqrt(t.liquidity), 0);
    return tokens.map((t) => Math.sqrt(t.liquidity) / sum);
  }, [tokens, weighting]);
  const parts = tokens.map((t, i) => ({ t, part: Math.floor(A * weights[i]! * 100) / 100 }));
  const key = parts.map((p) => `${p.t.token}:${p.part}`).join(",");

  // quote every part on its best route, at the latest block
  useEffect(() => {
    if (!key || A < 1) return;
    let off = false;
    const id = setTimeout(async () => {
      if (off) return;
      setQuotes(null);
      const out: Quote[] = [];
      const one = async ({ t, part }: { t: Stock; part: number }): Promise<Quote> => {
        try {
          // a quote that has not come back in 45 s is said, never left at "quoting" (2026-11-30: TSLA hung)
          const r = await fetch(`/api/quote?from=${USDG}&to=${t.token}&amount=${part}`, { signal: AbortSignal.timeout(45_000) });
          const j = (await r.json()) as { best?: number | null; impact?: number | null; routes?: { amountOut: string | null }[]; to?: { decimals: number }; error?: string };
          const best = j.best !== null && j.best !== undefined ? j.routes?.[j.best] : null;
          return { token: t.token, symbol: t.symbol, part, out: best?.amountOut ? Number(best.amountOut) / 10 ** (j.to?.decimals ?? 18) : null, impact: j.impact ?? null, err: best ? undefined : (j.error ?? "No route") };
        } catch {
          return { token: t.token, symbol: t.symbol, part, out: null, impact: null, err: "No answer in 45 s, try again" };
        }
      };
      // three parts at a time: quick, without crowding the quote route
      for (let i = 0; i < parts.length; i += 3) {
        out.push(...(await Promise.all(parts.slice(i, i + 3).map(one))));
        if (off) return;
        setQuotes([...out]);
      }
    }, 500);
    return () => {
      off = true;
      clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key holds tokens and parts
  }, [key]);

  async function buy() {
    if (!linked || !auth.address) return setDone({ ok: false, text: "Sign in with your wallet first: the tokens go to your own wallet.", txs: [] });
    setDone(null);
    try {
      // every part's calls, already run as if signed, in order: approvals first, then the swap, part by part
      const calls: Step[] = [];
      // a part whose pool refuses the swap right now is left out, the rest still goes through, and its USDG stays in
      // the wallet (2026-12-01: one stock pool's hook refused every route and stopped the whole basket)
      const bought: string[] = [], skipped: string[] = [];
      for (const { t, part } of parts) {
        setBusy(`Planning ${t.symbol}…`);
        const r = await fetch(`/api/swap/plan?from=${USDG}&to=${t.token}&amount=${part}&slippage=0.01&wallet=${linked.address}`, { cache: "no-store" });
        const j = (await r.json().catch(() => ({}))) as { plan?: { steps: Step[]; simulated?: { ok: boolean; reason: string | null } }; error?: string };
        if (!r.ok || !j.plan?.steps?.length || (j.plan.simulated && !j.plan.simulated.ok)) {
          skipped.push(t.symbol);
          continue;
        }
        bought.push(t.symbol);
        calls.push(...j.plan.steps);
      }
      if (!calls.length) throw new Error(`No part goes through right now: ${skipped.join(", ")} refuse the swap when run as if signed. Nothing was sent.`);
      const p = await ready(linked.rdns, "robinhood");
      const txs: string[] = [];
      let batched = false;
      try {
        setBusy(`Confirm ${calls.length} calls in one go in your wallet…`);
        const chainId = (await p.request({ method: "eth_chainId" })) as string;
        const res = (await p.request({ method: "wallet_sendCalls", params: [{ version: "2.0.0", chainId, from: linked.address, atomicRequired: false, calls: calls.map((c) => ({ to: c.to, data: c.data, value: `0x${BigInt(c.value).toString(16)}` })) }] })) as { id?: string } | string;
        const id = typeof res === "string" ? res : res.id;
        batched = true;
        setBusy("Sent as one batch: waiting for the block…");
        for (let i = 0; i < 120 && id; i++) {
          const st = (await p.request({ method: "wallet_getCallsStatus", params: [id] })) as { status?: number | string; receipts?: { transactionHash: string }[] };
          if (st.status === 200 || st.status === "CONFIRMED") {
            txs.push(...(st.receipts ?? []).map((x) => x.transactionHash));
            break;
          }
          if (typeof st.status === "number" && st.status >= 400) throw new Error("The batch failed on chain.");
          await new Promise((res2) => setTimeout(res2, 1500));
        }
      } catch (e) {
        if (batched || (e as { code?: number }).code === 4001) throw e;
        // no batching in this wallet: one confirmation per call, in the same order
        for (let i = 0; i < calls.length; i++) {
          setBusy(`Your wallet cannot batch: confirm ${i + 1} of ${calls.length} (${calls[i]!.label})`);
          const h = (await p.request({ method: "eth_sendTransaction", params: [{ from: linked.address, to: calls[i]!.to, data: calls[i]!.data, value: `0x${BigInt(calls[i]!.value).toString(16)}` }] })) as string;
          for (let k = 0; k < 120; k++) {
            const rc = (await p.request({ method: "eth_getTransactionReceipt", params: [h] })) as { status?: string } | null;
            if (rc) {
              if (rc.status !== "0x1") throw new Error(`${calls[i]!.label} did not go through.`);
              break;
            }
            await new Promise((res2) => setTimeout(res2, 1500));
          }
          txs.push(h);
        }
      }
      setDone({ ok: true, text: `Bought: ${bought.join(", ")}. Every token is in your wallet.${skipped.length ? ` Left out: ${skipped.join(", ")}, their pool refuses the swap right now, so that USDG stayed in your wallet.` : ""}`, txs: [...new Set(txs)] });
    } catch (e) {
      setDone({ ok: false, text: niceError(e, "The basket did not go through."), txs: [] });
    } finally {
      setBusy(null);
    }
  }

  const total = quotes?.reduce((s, q) => s + (q.out !== null ? q.part : 0), 0) ?? 0;
  const worst = quotes?.reduce((m, q) => Math.max(m, q.impact ?? 0), 0) ?? 0;
  const failed = quotes?.filter((q) => q.err) ?? [];

  return (
    <div className="grid gap-4">
      {market.id !== "open" && (
        <p className="rounded-[10px] border border-[#e3b341]/25 bg-[#e3b341]/[0.04] px-4 py-2.5 text-[12.5px] text-[#ecd9a8]">
          {`New York is closed (${market.note.toLowerCase()}). Stock tokens still trade on the chain, but their prices can jump when the market opens.`}
        </p>
      )}
      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
      <div className="flex min-w-0 flex-col gap-4">
      {/* ready baskets */}
      <Panel title="Baskets" note="ready sets, or your own pick" flush className="flex flex-1 flex-col [&>div]:flex [&>div]:flex-1 [&>div]:flex-col">
      <section className="grid flex-1 auto-rows-fr gap-px border-t border-(--stx-line) bg-(--stx-line) sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2">
        {[...BASKETS.filter((b) => !stocks || b.pick(stocks).length >= 2), { id: "custom", name: "Your own", line: "Pick up to eight stock tokens yourself.", pick: () => [] } as Basket].map((b) => {
          const list = b.id === "custom" ? [] : stocks ? b.pick(stocks) : [];
          const move = list.length ? list.reduce((s, x) => s + (x.change ?? 0), 0) / list.length : null;
          return (
            <button key={b.id} type="button" aria-pressed={basket === b.id} onClick={() => (setBasket(b.id), setDone(null))} className={cx("relative bg-(--stx-panel) p-4 text-left transition-colors", basket === b.id ? "bg-[#140f17]" : "hover:bg-[#0f1114]")}>
              {basket === b.id && <span aria-hidden className="absolute inset-y-0 left-0 w-[2px] bg-(--stx-acc)" />}
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-[13.5px] font-semibold text-text">{b.name}</span>
                {move !== null && <span className={cx("font-mono text-[12.5px]", move >= 0 ? "text-leaf" : "text-flesh")}>{`${pc(move)} 24h`}</span>}
              </span>
              <span className="mt-1 block text-[12px] text-muted">{b.line}</span>
              {b.id === "custom" && (
                <span className="mt-3 flex flex-wrap items-center gap-2">
                  {Array.from({ length: 8 }, (_, i) => {
                    const t = custom[i] ? stocks?.find((x) => x.token === custom[i]) : undefined;
                    return t ? (
                      <span key={i} className="flex items-center gap-1.5 rounded-full bg-white/[0.05] py-1 pl-1 pr-2.5 text-[11.5px] text-text ring-1 ring-white/10">
                        <TokenAvatar address={t.token} symbol={t.symbol} stock size={20} />
                        {t.symbol}
                      </span>
                    ) : (
                      <span key={i} aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-(--stx-line2) text-[11px] text-(--stx-dim)">
                        {i + 1}
                      </span>
                    );
                  })}
                  <span className="ml-1 text-[11.5px] text-(--stx-muted)">{`${custom.length} of 8 picked${basket === "custom" ? "" : " · open to choose"}`}</span>
                </span>
              )}
              {list.length > 0 && (
                <span className="mt-3 flex min-w-0 items-center gap-2.5">
                  <AvatarStack items={list.map((x) => ({ token: x.token, symbol: x.symbol }))} size={26} max={6} />
                  <span className="truncate text-[11.5px] text-(--stx-muted)">{list.map((x) => x.symbol).join(" · ")}</span>
                </span>
              )}
            </button>
          );
        })}
      </section>
      </Panel>

      {basket === "custom" && stocks && (
        <section className="stx-panel p-4">
          <p className="text-[12.5px] text-muted">{`Pick up to eight · ${custom.length} picked`}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[...stocks].filter((s) => s.liquidity >= 20_000).sort((a, b) => b.volume - a.volume).map((s) => {
              const on = custom.includes(s.token);
              return (
                <button key={s.token} type="button" onClick={() => setCustom((c) => (on ? c.filter((x) => x !== s.token) : c.length < 8 ? [...c, s.token] : c))} className={cx("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[12px] transition-colors", on ? "border-(--stx-acc)/70 bg-(--stx-acc)/[0.07] text-text" : "border-(--stx-line2) text-muted hover:text-text")}>
                  <TokenAvatar address={s.token} symbol={s.symbol} stock size={14} />
                  {s.symbol}
                </button>
              );
            })}
          </div>
        </section>
      )}

      </div>
      {/* the ticket: amount, split and the quote of every part */}
      <section className="stx-panel flex flex-col">
        <header className="stx-head">
          <h2 className="stx-title">Buy the basket</h2>
          <span className="stx-note">every part quoted on its best route at the latest block</span>
        </header>
        <div className="flex flex-wrap items-end gap-4 border-b border-(--stx-line) px-4 pb-4">
          <label className="block">
            <span className="stx-label">Spend, USDG</span>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))} className="mt-1.5 h-11 w-44 rounded-lg border px-3 font-mono text-[20px] text-text" />
          </label>
          <div>
            <span className="stx-label">Split</span>
            <div className="mt-1.5">
              <Toggle label="Split" value={weighting} onChange={setWeighting} options={[{ id: "equal", label: "Equal parts" }, { id: "depth", label: "By pool depth" }] as const} />
            </div>
          </div>
          <p className="max-w-[22rem] text-[11.5px] text-(--stx-dim)">By pool depth puts more into tokens whose pools are deeper, so the whole basket moves prices less.</p>
        </div>
        {!stocks ? (
          <p className="px-4 py-8 text-[14px] text-muted">Reading the stock tokens…</p>
        ) : !tokens.length ? (
          <p className="px-4 py-8 text-[14px] text-muted">{basket === "custom" ? "Pick the tokens above." : "None of this basket's tokens trades with enough depth on the chain right now."}</p>
        ) : (
          <table className="stx-table">
            <thead>
              <tr>
                <th>Token</th>
                <th>Part</th>
                <th className="num">You get</th>
                <th className="num">Price impact</th>
                <th className="num hidden sm:table-cell">24h</th>
              </tr>
            </thead>
            <tbody>
              {parts.map(({ t, part }, i) => {
                const q = quotes?.find((x) => x.token === t.token);
                return (
                  <tr key={t.token}>
                    <td>
                      <TokenCell token={t.token} symbol={t.symbol} name={t.name} size={28} />
                    </td>
                    <td>
                      <span className="flex items-center gap-2.5">
                        <span className="rounded-full px-2 py-[2px] text-[11.5px] font-semibold tabular-nums text-[#07080a]" style={{ background: WEIGHT_TONES[i % WEIGHT_TONES.length] }}>{`${Math.round(weights[i]! * 100)}%`}</span>
                        <span className="text-[12.5px] tabular-nums text-muted">{usd(part)}</span>
                      </span>
                    </td>
                    <td className="num text-text">{!q ? "quoting…" : q.out === null ? <span className="text-flesh">{q.err}</span> : q.out.toLocaleString("en-US", { maximumFractionDigits: q.out < 1 ? 5 : 3 })}</td>
                    <td className={cx("num", (q?.impact ?? 0) > 0.02 ? "text-flesh" : "text-muted")}>{q?.impact === null || q?.impact === undefined ? "—" : `${(q.impact * 100).toFixed(2)}%`}</td>
                    <td className={cx("num hidden sm:table-cell", (t.change ?? 0) >= 0 ? "text-leaf" : "text-flesh")}>{pc(t.change)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-(--stx-line) p-4">
          <button type="button" disabled={!!busy || !tokens.length || A < 1 || !quotes || quotes.length < tokens.length || failed.length > 0} onClick={() => void buy()} className="h-11 w-full rounded-lg bg-leaf px-5 text-[14px] font-semibold text-[#04140c] shadow-[0_8px_24px_-12px_rgba(111,231,168,0.7)] transition-[filter] hover:brightness-110 disabled:opacity-40 disabled:shadow-none sm:w-auto">
            {busy ? "Working…" : `Buy the basket for ${usd(A)}`}
          </button>
          <span className={cx("text-[12px]", done ? (done.ok ? "text-leaf" : "text-flesh") : "text-muted")}>
            {busy ?? done?.text ?? (quotes && quotes.length === tokens.length ? (failed.length ? `${failed.map((f) => f.symbol).join(", ")} cannot be bought right now: remove it to go on.` : `Quoted ${usd(total)} across ${tokens.length} tokens · the largest price impact ${(worst * 100).toFixed(2)}% · 1% slippage limit per part.`) : "One confirmation if your wallet can batch calls; otherwise one per step.")}
          </span>
        </div>
        {done?.txs.length ? (
          <p className="flex flex-wrap gap-2 border-t border-(--stx-line) px-4 py-3">
            {done.txs.map((h) => (
              <a key={h} href={txLink(h)} target="_blank" rel="noreferrer" className="font-mono text-[12.5px] text-leaf hover:underline">
                {`${h.slice(0, 10)}… ↗`}
              </a>
            ))}
          </p>
        ) : null}
      </section>
      </div>
      {/* the chosen basket at a glance: shares as a ring, the basket's move in its middle, each part with its week */}
      {tokens.length > 0 && (
        <Panel title="Inside this basket" note={`${tokens.length} stock tokens · ${weighting === "equal" ? "equal parts" : "weighted by pool depth"}`}>
          <div className="grid items-center gap-5 sm:grid-cols-[10rem_minmax(0,1fr)]">
            {(() => {
              const R = 62, C = 2 * Math.PI * R;
              let acc = 0;
              const move = tokens.reduce((a, t, i) => a + (t.change ?? 0) * weights[i]!, 0);
              return (
                <svg viewBox="0 0 160 160" className="mx-auto h-40 w-40" role="img" aria-label="Share of each part">
                  <circle cx="80" cy="80" r={R} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="14" />
                  {tokens.map((t, i) => {
                    const len = weights[i]! * C;
                    const el = <circle key={t.token} cx="80" cy="80" r={R} fill="none" stroke={WEIGHT_TONES[i % WEIGHT_TONES.length]} strokeWidth="14" strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-acc} transform="rotate(-90 80 80)" style={{ transition: "stroke-dasharray .6s, stroke-dashoffset .6s" }} />;
                    acc += len;
                    return el;
                  })}
                  <text x="80" y="76" textAnchor="middle" className="fill-(--stx-dim) text-[10px]">
                    basket, 24h
                  </text>
                  <text x="80" y="96" textAnchor="middle" className="text-[20px] font-semibold" fill={move >= 0 ? "#6fe7a8" : "#ff4560"}>
                    {`${move >= 0 ? "+" : ""}${move.toFixed(2)}%`}
                  </text>
                </svg>
              );
            })()}
            <ul className="min-w-0 divide-y divide-white/[0.04]">
              {tokens.map((t, i) => (
                <li key={t.token} className="grid grid-cols-[minmax(0,1fr)_3.5rem_4.5rem_4.5rem] items-center gap-4 py-2 sm:grid-cols-[minmax(11rem,15rem)_3.5rem_6rem_5rem_minmax(0,1fr)]">
                  <TokenCell token={t.token} symbol={t.symbol} name={t.name} size={26} />
                  <span className="justify-self-start rounded-full px-2 py-[2px] text-[11px] font-semibold tabular-nums text-[#07080a]" style={{ background: WEIGHT_TONES[i % WEIGHT_TONES.length] }}>{`${Math.round(weights[i]! * 100)}%`}</span>
                  <span className="text-right text-[12px] tabular-nums text-muted">
                    <span className="block text-text">{usd(t.liquidity)}</span>
                    <span className="block text-[10.5px] text-(--stx-dim)">depth</span>
                  </span>
                  <span className="text-right text-[12.5px]">
                    <Delta v={t.change} />
                  </span>
                  <span className="hidden min-w-0 sm:block">
                    <Spark token={t.token} w={400} h={30} stretch />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}
      <p className="px-1 text-[11.5px] leading-relaxed text-(--stx-dim)">Each part is its own swap on its best route, signed from your wallet: no contract of ours holds anything in between. Stock tokens are debt instruments of the issuer, not shares, and can move far from the last close while New York is shut.</p>
    </div>
  );
}
