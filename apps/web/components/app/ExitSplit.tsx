"use client";

/**
 * Trade · Sell in parts. One large sell against the same sell cut into parts, each part simulated at the
 * latest block. In a thin pool one big sell pays its own price impact; parts pay less each, if other buyers
 * bring the pool back between them. The curve shows what each split would pay, the plan spaces the parts out
 * in time (with optional jitter so the pattern is less obvious), and the risk line says what can go wrong.
 */
import { useUnits } from "./useNet";
import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Bay, CountUp, SubTabs } from "./Bay";
import { short } from "./kit";
import { TokenAvatar } from "./TokenAvatar";

type Q = Record<string, never>;
type Split = { token: string; amount: number; to: "USDG" | "ETH"; symbol: string; decimals: number; outSymbol: string; outDecimals: number; block: string; gasPriceWei: string | null; rows: { parts: number; per: string | null; recovered: string | null; inARow: string | null; gasEach: number | null; impact: number | null; reason: string | null }[] };
const PARTS = [1, 2, 3, 5, 8, 12] as const;
const units = (raw: string, d: number) => Number(raw) / 10 ** d;
const fmt = (v: number, sym: string) => `${v.toLocaleString("en", { maximumFractionDigits: v < 1 ? 6 : 2 })} ${sym}`;
/** A difference as a percentage, precise enough that small gaps do not read as zero. */
const pctD = (v: number) => (Math.abs(v) < 0.000005 ? "same" : `${v > 0 ? "+" : "-"}${(Math.abs(v) * 100).toFixed(Math.abs(v) < 0.001 ? 3 : 2)}%`);
const JIT = { off: 0, light: 0.2, heavy: 0.5 } as const;
const CORBEL = "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1";
/** Same plan every time for the same inputs: a small seeded generator, not Math.random. */
const rnd = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648);

export function ExitSplit() {
  const U = useUnits();
  const [hot, setHot] = useState<{ token: string; symbol: string; price: number | null; liquidity: number }[]>([]);
  const [token, setToken] = useState("");
  const [amount, setAmount] = useState("1000");
  const [to, setTo] = useState<"USDG" | "ETH">("USDG");
  const [n, setN] = useState<(typeof PARTS)[number]>(5);
  const [gap, setGap] = useState(30);
  const [jit, setJit] = useState<keyof typeof JIT>("light");
  const [q, setQ] = useState<Record<number, Q | null> | null>(null);
  const [busy, setBusy] = useState(false);

  // start at once on the token in the link, else CORBEL (its pool always routes through the router): no waiting on the market list
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    const t = u.get("token");
    void Promise.resolve().then(() => {
      if (t && /^0x[0-9a-fA-F]{40}$/.test(t)) {
        setToken((v) => v || t);
        if (Number(u.get("amount")) > 0) setAmount(String(Number(u.get("amount"))));
      } else {
        setToken((v) => v || CORBEL);
        setAmount("5000000");
      }
    });
  }, []);
  useEffect(() => {
    fetch("/api/trending")
      .then((r) => r.json())
      .then((j: { rows?: { token: string; symbol: string | null; price?: number | null; liquidity?: number }[] }) => {
        const h = (j.rows ?? [])
          .filter((r) => r.symbol !== "ETH" && r.symbol !== "WETH")
          .slice(0, 8)
          .map((r) => ({ token: r.token, symbol: r.symbol ?? short(r.token), price: r.price ?? null, liquidity: r.liquidity ?? 0 }));
        setHot(h);

      })
      .catch(() => undefined);
  }, []);

  const [res, setRes] = useState<Split | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  // how this pool came back after big sells: the day's sells of $500+ from the Big swaps store, price an hour later
  const [back, setBack] = useState<{ n: number; up: number } | null>(null);
  useEffect(() => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return;
    let off = false;
    fetch("/api/whales?min=500")
      .then((r) => r.json())
      .then((j: { rows?: { token: string; side: string; after60?: number | null }[] }) => {
        const sells = (j.rows ?? []).filter((r) => r.side === "sell" && r.token.toLowerCase() === token.toLowerCase() && typeof r.after60 === "number");
        if (!off) setBack({ n: sells.length, up: sells.filter((r) => r.after60! >= 0).length });
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [token]);
  useEffect(() => {
    fetch("/api/quote?from=ETH&to=USDG&amount=1")
      .then((r) => r.json())
      .then((j: { routes?: { amountOut: string | null }[]; best?: number | null }) => {
        const o = j.best != null ? j.routes?.[j.best]?.amountOut : null;
        if (o) setEthUsd(Number(o) / 1e6);
      })
      .catch(() => undefined);
  }, []);

  const run = async () => {
    const a = Number(amount);
    if (!/^0x[0-9a-fA-F]{40}$/.test(token) || !(a > 0)) return;
    setBusy(true);
    setErr(null);
    setQ({});
    try {
      // the server answers 202 while its first reading of this sale runs: ask again every 3 s, up to 2 minutes
      let r = await fetch(`/api/split?token=${token}&amount=${a}&to=${to}`);
      for (let n = 0; r.status === 202 && n < 40; n++) {
        await new Promise((ok) => setTimeout(ok, 3_000));
        r = await fetch(`/api/split?token=${token}&amount=${a}&to=${to}`);
      }
      const j = (await r.json()) as Split & { error?: string };
      if (!r.ok || j.error) throw new Error(j.error ?? "No answer.");
      setRes(j);
    } catch (e) {
      setRes(null);
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // compare once on its own as soon as the first token and amount are in, so the chart is never an empty box
  const [auto, setAuto] = useState(false);
  useEffect(() => {
    if (auto || !token || !(Number(amount) > 0)) return;
    void Promise.resolve().then(() => {
      setAuto(true);
      void run();
    });
  }, [auto, token, amount]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = hot.find((h) => h.token.toLowerCase() === token.toLowerCase());
  const sym = res?.symbol ?? cur?.symbol ?? (token.toLowerCase() === CORBEL ? "CORBEL" : token ? short(token) : "token");
  const worth = cur?.price && Number(amount) > 0 ? cur.price * Number(amount) : null;
  const outSym = res?.outSymbol ?? to;
  // every figure net of the network fee of its swaps, in what you receive
  const pts = useMemo(() => {
    if (!res) return PARTS.map((k) => ({ k, per: null, hi: null, lo: null, gas: null, impact: null, reason: null as string | null }));
    const d = res.outDecimals;
    const gasOut = (g: number | null, k: number) => {
      if (g === null || !res.gasPriceWei) return 0;
      const ethCost = (g * k * Number(res.gasPriceWei)) / 1e18;
      return res.to === "ETH" ? ethCost : ethUsd ? ethCost * ethUsd : 0;
    };
    return PARTS.map((k) => {
      const r = res.rows.find((x) => x.parts === k);
      const gas = r ? gasOut(r.gasEach, k) : null;
      return {
        k,
        per: r?.per ? units(r.per, d) : null,
        hi: r?.recovered ? units(r.recovered, d) - (gas ?? 0) : null,
        lo: r?.inARow ? units(r.inARow, d) - (gas ?? 0) : null,
        gas,
        impact: r?.impact ?? null,
        reason: r?.reason ?? null,
      };
    });
  }, [res, ethUsd]);
  const one = pts[0]!.lo ?? pts[0]!.hi;
  const sel = pts.find((p) => p.k === n)!;
  const bestHi = pts.reduce<(typeof pts)[number] | null>((m, p) => (p.hi !== null && (!m || p.hi > m.hi!) ? p : m), null);
  const vals = pts.flatMap((p) => [p.hi, p.lo]).filter((v): v is number => v !== null);
  const maxT = vals.length ? Math.max(...vals) : 1, minT = vals.length ? Math.min(...vals) : 0;
  const verdict = (() => {
    if (!res || one === null) return null;
    const k = sel.k;
    if (k === 1) return bestHi && bestHi.k > 1 && one ? `One sell pays ${fmt(one, outSym)} after the network fee. Splitting can add up to ${pctD((bestHi.hi! - one) / one)} at ${bestHi.k} parts, and only if buyers bring the price back between parts.` : `One sell pays ${fmt(one, outSym)} after the network fee. The pool is deep enough at this size: splitting adds nothing.`;
    if (sel.hi === null || sel.lo === null) return sel.reason ?? `The ${k}-part run did not go through.`;
    return `${k} parts pay between ${fmt(sel.lo, outSym)} and ${fmt(sel.hi, outSym)}: ${pctD((sel.lo - one) / one)} if nobody trades between the parts, ${pctD((sel.hi - one) / one)} if the pool comes all the way back each time.`;
  })();

  const plan = useMemo(() => {
    const r = rnd(n * 7919 + gap * 31 + JIT[jit] * 1000);
    const out: number[] = [];
    let t = 0;
    for (let i = 0; i < n; i++) {
      if (i) t += gap * (1 + (r() * 2 - 1) * JIT[jit]);
      out.push(Math.round(t));
    }
    return out;
  }, [n, gap, jit]);
  const span = plan[plan.length - 1] ?? 0;

  return (
    <Bay
      tone="violet"
      kicker="One big sell pays its own impact"
      title="Sell in parts"
      busy={busy}
      right={<span className="text-[12px] text-muted">Simulated at the latest block · nothing is signed</span>}
      foot={<span>Parts only pay more if other buyers bring the price back between them. If the price keeps falling, waiting costs more than the impact saved.</span>}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
        className="mx-5 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--bay-edge)] bg-[var(--bay-bg2)] p-2"
      >
        <span className="px-2 text-[13px] text-muted">Sell</span>
        <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" aria-label="Amount to sell" className="h-10 w-32 rounded-xl bg-transparent px-2 text-right tabular-nums text-[18px] text-text outline-none" />
        <div className="flex h-10 min-w-[15rem] flex-1 items-center gap-2 rounded-xl border border-[var(--bay-edge)] bg-[var(--bay-bg)] pl-2 focus-within:border-[var(--bay-acc)]">
          {token && <TokenAvatar address={token} symbol={sym} size={22} />}
          <span className="text-[13px] font-semibold text-text">{sym}</span>
          <input value={token} onChange={(e) => setToken(e.target.value.trim())} placeholder="Token address 0x…" spellCheck={false} aria-label="Token address" className="h-full min-w-0 flex-1 bg-transparent pr-2 font-mono text-[12px] text-muted outline-none focus:text-text" />
        </div>
        {worth !== null && <span className="font-mono text-[12px] text-muted">{`≈ $${worth.toLocaleString("en", { maximumFractionDigits: worth < 10 ? 2 : 0 })}`}</span>}
        <span className="flex items-center gap-1">
          <span className="px-1 text-[13px] text-muted">for</span>
          <SubTabs label="Receive" value={to} onChange={setTo} tabs={[{ id: "USDG", label: U.usd }, { id: "ETH", label: U.native }]} />
        </span>
        <button type="submit" disabled={busy} className="bay-btn">
          {busy ? "Simulating…" : "Compare splits →"}
        </button>
      </form>
      {hot.length > 0 && (
        <div className="mx-5 mt-2 flex flex-wrap gap-1.5">
          {hot.map((h) => (
            <button key={h.token} type="button" onClick={() => (setToken(h.token), h.price && setAmount(String(Number((1000 / h.price).toPrecision(3)))), setQ(null))} aria-pressed={token.toLowerCase() === h.token.toLowerCase()} className="bay-ghost !rounded-full !py-0.5 !pl-0.5">
              <TokenAvatar address={h.token} symbol={h.symbol} size={18} />
              {h.symbol}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 grid border-t border-[var(--bay-edge)] lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {/* the range: for each split, what it pays if nobody trades in between (bottom) up to a pool that fully recovers (top) */}
        <div className="min-w-0 px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-[12.5px] text-text">What the whole sell pays, after network fees</p>
            <span className="flex items-center gap-3 font-mono text-[11.5px] text-muted">
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-2 w-2 rounded-full bg-[var(--bay-acc)]" />
                pool comes back
              </span>
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-2 w-2 rounded-full border border-[var(--bay-acc)]" />
                nobody in between
              </span>
            </span>
          </div>
          {!q ? (
            <p className="py-16 text-center text-[13px] text-muted">Pick a token and an amount, then compare. Every split is run on the chain as if signed.</p>
          ) : err ? (
            <p className="py-16 text-center text-[13px] text-flesh">{err}</p>
          ) : busy && !res ? (
            <div className="mt-3 grid h-52 grid-cols-6 items-end gap-3" aria-hidden>
              {PARTS.map((k, i) => (
                <span key={k} className="swap-busy h-full rounded-lg bg-[var(--bay-dim)] opacity-40" style={{ animationDelay: `${i * 0.1}s` }} />
              ))}
            </div>
          ) : !res ? (
            // no answer yet is never shown as "no route" (2026-12-01: a slow read looked like a dead token)
            <p className="py-16 text-center text-[13px] text-muted">{`Press Compare splits to read every split of ${sym} at the latest block.`}</p>
          ) : pts.every((p) => p.hi === null) ? (
            <p className="py-16 text-center text-[13px] text-muted">
              {res.rows.find((r) => r.reason)?.reason ?? `No route Corbel can sign sells ${sym} for ${to} right now.`}
            </p>
          ) : (
            <div className="relative mt-5 h-56">
              {/* the one-sell line every split is measured against */}
              {one !== null && (
                <span className="absolute inset-x-0 border-t border-dashed border-[var(--bay-edge)]" style={{ bottom: `${8 + ((one - minT) / Math.max(1e-12, maxT - minT)) * 76}%` }}>
                  <span className="absolute -top-4 right-0 font-mono text-[11px] text-muted">one sell</span>
                </span>
              )}
              <div className="absolute inset-0 grid grid-cols-6 gap-2 sm:gap-3">
                {pts.map((p, i) => {
                  const y = (v: number) => 8 + ((v - minT) / Math.max(1e-12, maxT - minT)) * 76;
                  const top = p.hi === null ? null : y(p.hi);
                  const bot = p.lo === null ? top : y(p.lo);
                  return (
                    <button key={p.k} type="button" onClick={() => setN(p.k)} aria-pressed={n === p.k} className={cx("group relative h-full rounded-lg transition-colors", n === p.k ? "bg-[color-mix(in_srgb,var(--bay-acc)_8%,transparent)]" : "hover:bg-[color-mix(in_srgb,var(--bay-acc)_5%,transparent)]")}>
                      {top !== null && bot !== null && (
                        <>
                          <span className="stack-in absolute left-1/2 w-[34%] -translate-x-1/2 rounded-full bg-[color-mix(in_srgb,var(--bay-acc)_35%,transparent)]" style={{ bottom: `${Math.min(top, bot)}%`, height: `${Math.max(0.8, Math.abs(top - bot))}%`, animationDelay: `${i * 0.05}s` }} />
                          <span className={cx("absolute left-1/2 h-3 w-3 -translate-x-1/2 translate-y-1/2 rounded-full bg-[var(--bay-acc)]", n === p.k && "shadow-[0_0_12px_var(--bay-acc)]")} style={{ bottom: `${top}%` }} />
                          <span className="absolute left-1/2 h-3 w-3 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-[var(--bay-acc)] bg-[var(--bay-bg)]" style={{ bottom: `${bot}%` }} />
                          {one !== null && p.k > 1 && (
                            <span className={cx("absolute inset-x-0 text-center font-mono text-[11px]", p.hi! >= one ? "text-leaf" : "text-flesh")} style={{ bottom: `calc(${top}% + 12px)` }}>
                              {pctD((p.hi! - one) / one)}
                            </span>
                          )}
                        </>
                      )}
                      {p.hi === null && (
                        <span className="absolute inset-x-0 bottom-1/2 text-center font-mono text-[11px] text-muted" title={p.reason ?? undefined}>
                          {"—"}
                        </span>
                      )}
                      <span className={cx("absolute inset-x-0 -bottom-5 text-center text-[12px]", n === p.k ? "text-text" : "text-muted")}>{p.k === 1 ? "one sell" : `${p.k} parts`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {verdict && !busy && <p className="mt-8 text-[13px] leading-relaxed text-text">{verdict}</p>}
          {back && !busy && res && (
            <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
              {back.n === 0
                ? `No big sell of ${sym} in the last day to measure how fast its pool comes back.`
                : `After ${back.n} big sell${back.n === 1 ? "" : "s"} of ${sym} in the last day, the price was back at or above the sale an hour later ${back.up} time${back.up === 1 ? "" : "s"}. ${back.up / back.n >= 0.5 ? "Buyers have been coming back: parts land nearer the top." : "Buyers have not been coming back: parts land nearer the bottom."}${back.n < 10 ? " A small sample." : ""}`}
            </p>
          )}
          {/* the same splits as numbers */}
          {res && one !== null && !busy && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-120 border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[var(--bay-edge)] text-[12px] text-muted">
                    {["Parts", "Each part", "Nobody in between", "Pool comes back", "Network fees"].map((h, i) => (
                      <th key={h} className={cx("py-1.5 font-normal", i > 0 && "text-right")}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {pts.map((p) => (
                    <tr key={p.k} onClick={() => setN(p.k)} className={cx("cursor-pointer border-b border-[var(--bay-edge)]/50 last:border-0", n === p.k ? "text-text" : "text-muted hover:text-text")}>
                      <td className="py-1.5">{p.k === 1 ? "one sell" : `${p.k} parts`}</td>
                      <td className="py-1.5 text-right">{p.per === null ? "—" : fmt(p.per, outSym)}</td>
                      <td className={cx("py-1.5 text-right", p.lo !== null && p.k > 1 && (p.lo >= one ? "text-leaf" : "text-flesh"))}>{p.lo === null ? (p.reason ? "fails" : "—") : fmt(p.lo, outSym)}</td>
                      <td className={cx("py-1.5 text-right", p.hi !== null && p.k > 1 && (p.hi >= one ? "text-leaf" : "text-flesh"))}>{p.hi === null ? "—" : fmt(p.hi, outSym)}</td>
                      <td className="py-1.5 text-right">{p.gas === null ? "—" : res.to === "ETH" ? fmt(p.gas, outSym) : `$${p.gas < 0.01 ? "<0.01" : p.gas.toFixed(2)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {res && (
            <p className="mt-3 text-[12px] text-muted">{`Run at block #${Number(res.block).toLocaleString("en")} from a stand-in wallet holding ${Number(amount).toLocaleString("en")} ${sym}. "Nobody in between" sells every part in one go; a real sell over time lands between the two numbers, near the top only if other people buy in the gaps.`}</p>
          )}
        </div>

        {/* the chosen split */}
        <div className="border-t border-[var(--bay-edge)] bg-[color-mix(in_srgb,var(--bay-bg2)_60%,transparent)] px-5 py-4 lg:border-l lg:border-t-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] text-text">{n === 1 ? "One sell" : `${n} parts`}</p>
            <SubTabs label="Parts" value={String(n) as `${(typeof PARTS)[number]}`} onChange={(v) => setN(Number(v) as (typeof PARTS)[number])} tabs={PARTS.map((k) => ({ id: String(k) as `${(typeof PARTS)[number]}`, label: String(k) }))} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(
              [
                ["At worst", sel.lo],
                ["At best", sel.hi],
                ["Each part", sel.per],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="rounded-xl bg-[var(--bay-bg)] px-3 py-2">
                <p className="text-[12px] text-muted">{k}</p>
                <p className={cx("mt-0.5 truncate font-mono text-[14px]", k !== "Each part" && v !== null && one !== null && n > 1 ? (v >= one ? "text-leaf" : "text-flesh") : "text-text")}>{v === null ? "—" : <CountUp value={v} fmt={(x) => fmt(x, outSym)} />}</p>
              </div>
            ))}
            <div className="rounded-xl bg-[var(--bay-bg)] px-3 py-2">
              <p className="text-[12px] text-muted">Network fees</p>
              <p className="mt-0.5 truncate font-mono text-[14px] text-text">{sel.gas === null || !res ? "—" : res.to === "ETH" ? fmt(sel.gas, outSym) : `$${sel.gas < 0.01 ? "<0.01" : sel.gas.toFixed(2)}`}</p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <label className="block">
              <span className="flex justify-between text-[12px] text-muted">
                Time between parts
                <span className="font-mono text-[var(--bay-acc)]">{`${gap} min`}</span>
              </span>
              <input type="range" min={5} max={240} step={5} value={gap} onChange={(e) => setGap(Number(e.target.value))} className="mt-1 w-full" />
            </label>
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-muted">Timing jitter</span>
              <SubTabs label="Jitter" value={jit} onChange={setJit} tabs={[{ id: "off", label: "Off" }, { id: "light", label: "Light" }, { id: "heavy", label: "Heavy" }]} />
            </div>
            {/* the plan as a timeline */}
            <div className="relative h-14 rounded-xl bg-[var(--bay-bg)] px-3">
              <span className="absolute inset-x-3 top-1/2 h-px bg-[var(--bay-edge)]" />
              {plan.map((t, i) => (
                <span key={i} className="tile-in absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center" style={{ left: `calc(0.75rem + ${span ? (t / span) * 100 : 50}% * 0.94)`, animationDelay: `${i * 0.04}s` }}>
                  <span className="h-3 w-3 rounded-full border-2 border-[var(--bay-acc)] bg-[var(--bay-bg)]" />
                  {(i === 0 || i === plan.length - 1) && <span className="absolute top-4 whitespace-nowrap font-mono text-[12px] text-muted">{i === 0 ? "now" : span >= 120 ? `+${(t / 60).toFixed(1)} h` : `+${t} min`}</span>}
                </span>
              ))}
            </div>
            <p className="text-[12px] text-muted">{n === 1 ? "One sell, now." : `${n} sells over ${span >= 120 ? `${(span / 60).toFixed(1)} hours` : `${span} minutes`}. Set them as a TWAP in Orders.`}</p>
            {n > 1 && token && (
              <a href={`/app/trade/orders?kind=twap&side=sell&token=${token}&amount=${amount}&parts=${n}&every=${gap}`} className="bay-btn inline-flex">
                {`Set as a ${n}-part TWAP →`}
              </a>
            )}
          </div>
        </div>
      </div>
    </Bay>
  );
}
