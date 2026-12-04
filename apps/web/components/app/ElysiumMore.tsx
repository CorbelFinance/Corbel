"use client";

/**
 * Elysium, the deeper panes: the simulated buy and sell on each pool, the holders from the token's transfer log, a
 * swap quote across every pool, and the radar of the newest pools (with pools born on chain before any market lists
 * them). Every number is read from the chain at the latest block; nothing is sent.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Idle, Instrument, Led } from "./kit";

const TEAL = "#33bfe0";
const EXPLORER = "https://elysium.kinetiq.xyz/explorer";
const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`);
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const num = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 3 : 6 });
const ago = (t: number) => {
  const m = (Date.now() - t) / 60_000;
  return m < 90 ? `${Math.max(1, Math.round(m))} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export type ElySim = { pool: string; venue: string; kind: string; base: string; stage: string; buyTax: number | null; sellTax: number | null; roundTrip: number | null; reason: string | null };

/** The buy-and-sell runs behind the Sell test check. */
export function ElySimTable({ sim }: { sim: ElySim[] }) {
  if (!sim.length) return null;
  const STAGE: Record<string, [string, string]> = { ok: ["sold back", "text-leaf"], "sell-reverted": ["sell reverts", "text-flesh"], "transfer-reverted": ["transfer blocked", "text-flesh"], "buy-reverted": ["buy reverts", "text-[#f4c152]"], funding: ["could not fund", "text-muted"], "call-failed": ["did not run", "text-muted"] };
  return (
    <div>
      <p className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">Buy and sell, simulated on each pool</p>
      <table className="mt-2 w-full text-[13px]">
        <thead>
          <tr className="text-left font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
            <th className="py-1 font-normal">Venue</th>
            <th className="py-1 font-normal">Result</th>
            <th className="py-1 text-right font-normal">Buy tax</th>
            <th className="py-1 text-right font-normal">Sell tax</th>
            <th className="py-1 text-right font-normal">Round trip lost</th>
          </tr>
        </thead>
        <tbody>
          {sim.map((s) => {
            const [label, tone] = STAGE[s.stage] ?? [s.stage, "text-muted"];
            return (
              <tr key={s.pool} className="border-t border-line" title={s.reason ?? undefined}>
                <td className="py-1.5">{`${s.venue} · ${s.kind} · paid in ${s.base}`}</td>
                <td className={cx("py-1.5", tone)}>{label}</td>
                <td className="py-1.5 text-right font-mono tabular-nums">{pct(s.buyTax)}</td>
                <td className="py-1.5 text-right font-mono tabular-nums">{pct(s.sellTax)}</td>
                <td className="py-1.5 text-right font-mono tabular-nums">{pct(s.roundTrip)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1.5 text-[12px] text-muted">A small buy and an immediate sell, run as a call at the latest block. Round trip includes pool fees and price impact.</p>
    </div>
  );
}

type Holders = { holders: number; transfers: number; block: number; top10People: number; inPools: number; burned: number; top: { address: string; amount: number; share: number; label: string | null }[]; error?: string };

/** Who holds the token, rebuilt from its whole transfer log. */
export function ElyHolders({ token }: { token: string | null }) {
  const [h, setH] = useState<Holders | null>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!token) return;
    let live = true;
    void Promise.resolve().then(() => {
      if (!live) return;
      setH(null);
      setBusy(true);
      setSlow(false);
    });
    const slowT = setTimeout(() => live && setSlow(true), 6000);
    // the server keeps reading a long history after a gateway timeout; asking again joins that read
    const ask = async (n: number): Promise<Holders> => {
      const r = await fetch(`/api/elysium/holders?token=${token}`).catch(() => null);
      if (r && r.status < 500) return (await r.json()) as Holders;
      if (n >= 5 || !live) throw new Error("gone");
      await new Promise((ok) => setTimeout(ok, 4000));
      return ask(n + 1);
    };
    ask(0)
      .then((j) => live && setH(j))
      .catch(() => live && setH({ error: "Could not read the holders. Try again in a minute." } as Holders))
      .finally(() => {
        clearTimeout(slowT);
        if (live) setBusy(false);
      });
    return () => {
      live = false;
      clearTimeout(slowT);
    };
  }, [token]);
  return (
    <Instrument code="EL-4" title="Holders" busy={busy} status={h && !h.error ? <span className="font-mono text-[12px] text-muted">{`${h.holders.toLocaleString("en-US")} wallets`}</span> : undefined} foot={<span>Rebuilt from every transfer of the token since it was made. Pools, pool managers and burns are named.</span>}>
      {!h ? (
        <Idle className="min-h-32">{busy ? (slow ? "Reading every transfer since the token was made. A long history takes a minute the first time; after that it updates in seconds." : "Reading the transfer log") : "Pick a token"}</Idle>
      ) : h.error ? (
        <Idle className="min-h-32">{h.error}</Idle>
      ) : (
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
            {[
              ["Holders", h.holders.toLocaleString("en-US")],
              ["Top 10 people", `${h.top10People.toFixed(1)}%`],
              ["In pools", `${h.inPools.toFixed(1)}%`],
              ["Burned", `${h.burned.toFixed(1)}%`],
            ].map(([k, v]) => (
              <div key={k} className="bg-bg px-3 py-2.5">
                <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{k}</p>
                <p className={cx("mt-1 font-mono text-[17px] tabular-nums", k === "Top 10 people" && h.top10People > 50 ? "text-flesh" : "text-text")}>{v}</p>
              </div>
            ))}
          </div>
          <ol className="divide-y divide-line rounded-xl border border-line">
            {h.top.slice(0, 15).map((t, i) => (
              <li key={t.address} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-1.5 text-[13px]">
                <span className="font-mono text-[11.5px] text-muted">{i + 1}</span>
                <a href={`${EXPLORER}/address/${t.address}`} target="_blank" rel="noreferrer" className="truncate font-mono text-[12.5px] text-text hover:text-[var(--ely)]">
                  {t.label ? <span>{t.label} <span className="text-muted">{short(t.address)}</span></span> : short(t.address)}
                </a>
                <span className="relative w-28 text-right font-mono tabular-nums">
                  <span aria-hidden className="absolute inset-y-0 right-0 rounded-sm opacity-25" style={{ width: `${Math.min(100, t.share)}%`, background: t.label ? "#8b8b8b" : TEAL }} />
                  <span className="relative">{`${t.share.toFixed(2)}%`}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Instrument>
  );
}

type Quote = { pool: string; venue: string; with: string; out: number | null; error: string | null; url: string | null; liquidity: number };

/** What one swap returns on each pool, best first: buy with HYPE (or the pool's other side), or sell the token. */
export function ElyQuote({ token, symbol }: { token: string | null; symbol: string | null }) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("1");
  const [q, setQ] = useState<{ quotes?: Quote[]; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    if (!token || !(Number(amount) > 0)) return;
    setBusy(true);
    setQ(null);
    fetch(`/api/elysium/quote?token=${token}&side=${side}&amount=${encodeURIComponent(amount)}`)
      .then((r) => r.json() as Promise<{ quotes?: Quote[]; error?: string }>)
      .then(setQ)
      .catch(() => setQ({ error: "No answer. Try again." }))
      .finally(() => setBusy(false));
  };
  // a pool against HYPE, WHYPE or a stable is what most people trade; other pairs follow
  const main = (x: Quote) => /^(W?HYPE|USDC|USDT0?|USDH|USDe)$/i.test(x.with);
  const rows = (q?.quotes ?? []).filter((x) => main(x)).concat((q?.quotes ?? []).filter((x) => !main(x)));
  return (
    <Instrument code="EL-5" title="Swap quote" busy={busy} foot={<span>Each line is the swap itself run as a call at the latest block, on that pool alone: fees and any token tax are in.</span>}>
      <div className="space-y-3 p-3">
        <div className="flex items-center gap-1" role="group" aria-label="Side">
          {(["buy", "sell"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide(s)} className={cx("rounded-md px-3 py-1.5 text-[13px]", side === s ? "bg-white/[0.07] text-text" : "text-muted hover:text-text")}>
              {s === "buy" ? `Buy ${symbol ?? "token"}` : `Sell ${symbol ?? "token"}`}
            </button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" aria-label="Amount" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 font-mono text-[13px] text-text" />
          <span className="self-center font-mono text-[12px] text-muted">{side === "buy" ? "HYPE" : symbol ?? ""}</span>
          <button type="submit" disabled={!token || busy} className="h-9 rounded-lg px-3 text-[13px] font-medium text-[#04161b] disabled:opacity-50" style={{ background: TEAL }}>
            Quote
          </button>
        </form>
        {q?.error && <p className="text-[13px] text-flesh">{q.error}</p>}
        {rows.length > 0 && (
          <ol className="divide-y divide-line rounded-xl border border-line text-[13px]">
            {rows.map((x, i) => (
              <li key={x.pool} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 px-3 py-2">
                <span className="truncate">
                  {i === 0 && x.out !== null && <span className="mr-1.5 rounded px-1 font-mono text-[10.5px] uppercase" style={{ color: TEAL, border: `1px solid ${TEAL}66` }}>best</span>}
                  {`${x.venue} · ${side === "buy" ? `pay ${x.with}` : `get ${x.with}`}`}
                </span>
                <span className="text-right font-mono tabular-nums">{x.out === null ? <span className="text-muted">{x.error ?? "—"}</span> : `${num(x.out)} ${side === "buy" ? symbol ?? "" : x.with}`}</span>
                <span className="font-mono text-[11.5px] text-muted">{`${usd(x.liquidity)} in the pool`}</span>
                {x.url ? (
                  <a href={x.url} target="_blank" rel="noreferrer" className="text-right text-[12px] text-muted hover:text-[var(--ely)]">
                    pool ↗
                  </a>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ol>
        )}
        {!q && !busy && <p className="text-[12.5px] text-muted">{token ? "Enter an amount and press Quote." : "Pick a token first."}</p>}
      </div>
    </Instrument>
  );
}

type RadarRow = { at: number; token: string; symbol: string; venue: string; pool: string; liquidity: number; volume: number; buys: number; sells: number };
type Fresh = { at: number; pool: string; venue: string; currency0: string; currency1: string; block: number };

/** The newest pools on Elysium: listed ones with their first numbers, and pools just born on chain. */
export function ElyRadar({ onPick }: { onPick: (token: string) => void }) {
  const [r, setR] = useState<{ listed: RadarRow[]; fresh: Fresh[]; error?: string } | null>(null);
  const [tab, setTab] = useState<"listed" | "fresh">("listed");
  useEffect(() => {
    let live = true;
    const get = () =>
      fetch("/api/elysium/radar")
        .then((x) => x.json() as Promise<{ listed: RadarRow[]; fresh: Fresh[]; error?: string }>)
        .then((j) => live && setR(j))
        .catch(() => undefined);
    void get();
    const t = setInterval(get, 120_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  const W = "0xba876237b0f021a6c6d852d6c26e107997cc5e81", Z = "0x0000000000000000000000000000000000000000";
  return (
    <Instrument code="EL-6" title="Radar: new pools" status={<Led tone={r?.listed?.length ? "on" : "off"} live={!!r?.listed?.length} label={r ? `${r.listed?.length ?? 0} + ${r.fresh?.length ?? 0}` : "…"} />} foot={<span>Listed: pools the market read knows, newest first. Just born: pools created on a v4 pool manager in the last hours, not listed anywhere yet.</span>}>
      <div className="flex gap-1 border-b border-line p-2" role="group" aria-label="Which pools">
        {(["listed", "fresh"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={cx("rounded-md px-2.5 py-1 text-[12.5px]", tab === k ? "bg-white/[0.07] text-text" : "text-muted hover:text-text")}>
            {k === "listed" ? "Listed" : "Just born"}
          </button>
        ))}
      </div>
      {!r ? (
        <Idle className="min-h-32">Reading the newest pools</Idle>
      ) : r.error ? (
        <Idle className="min-h-32">{r.error}</Idle>
      ) : tab === "listed" ? (
        <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">
          {r.listed.map((x) => (
            <li key={x.pool}>
              <button type="button" onClick={() => onPick(x.token)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-2 px-3 py-2 text-left hover:bg-white/[0.03]">
                <span className="truncate text-[13px] font-semibold text-text">{x.symbol}</span>
                <span className="text-right font-mono text-[12px] text-muted">{ago(x.at)}</span>
                <span className="truncate font-mono text-[11.5px] text-muted">{`${x.venue} · ${usd(x.liquidity)} liq · ${usd(x.volume)} vol`}</span>
                <span className="text-right font-mono text-[11.5px] tabular-nums text-muted">{`${x.buys}/${x.sells}`}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">
          {r.fresh.length === 0 && <li className="px-3 py-3 text-[13px] text-muted">No unlisted pool in the last hours.</li>}
          {r.fresh.map((x) => {
            const tok = [x.currency0, x.currency1].find((c) => c !== Z && c !== W) ?? x.currency1;
            return (
              <li key={x.pool}>
                <button type="button" onClick={() => onPick(tok)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-2 px-3 py-2 text-left hover:bg-white/[0.03]">
                  <span className="truncate font-mono text-[12.5px] text-text">{short(tok)}</span>
                  <span className="text-right font-mono text-[12px] text-muted">{x.at ? ago(x.at) : `#${x.block}`}</span>
                  <span className="truncate text-[11.5px] text-muted">{`${x.venue} · block ${x.block.toLocaleString("en-US")}`}</span>
                  <span />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Instrument>
  );
}
