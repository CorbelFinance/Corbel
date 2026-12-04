"use client";

/**
 * Wallet · Exposure. What anyone can read about an address on Robinhood Chain without asking: what it holds,
 * how concentrated it is, its big swaps (from the Big swaps store), its LP positions and the tokens it launched.
 * Each finding says why it matters and what to do. A visibility score adds the findings up by a stated rule.
 */
import { Reading, Skel } from "./wallet/Reading";
import Link from "next/link";
import { useCallback, useContext, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Bay, CountUp, Gauge, SubTabs } from "./Bay";
import { Verdict, short } from "./kit";
import { NetName } from "./NetNotice";
import { TokenAvatar } from "./TokenAvatar";
import { InDesk, WalletPick } from "./WalletPick";
import { ExposureIdle, TryWallets } from "./WalletIdle";
import { linesOf, usd, usePortfolio, type Line } from "./walletData";
import { useEffect } from "react";

type Swap = { token: string; symbol: string; t: number; side: "buy" | "sell"; usd: number; tx: string; who: string };
type Lp = { positions: { symbol: string; base: string; value: number; share: number }[]; total: number };
const COL = ["#6cc0d0", "#6fe7a8", "#9b86e4", "#f2c46d", "#ff9a5c", "#93a6ff"];

/** The most points each finding can add: together they make the 100 of the score. */
const MAX: Record<string, number> = { Size: 35, Concentration: 15, "Big swaps": 25, Liquidity: 10, Launches: 15 };
const PART_COL: Record<string, string> = { Size: "#ff7aa8", Concentration: "#e3b341", "Big swaps": "#ff4560", Liquidity: "#8f9bff", Launches: "#6cc0d0" };
const SCAN = "https://robinhoodchain.blockscout.com";
type Part = { k: string; pts: number; bad: boolean; line: string; fix: string };

const ago = (t: number) => {
  const s = Math.max(0, Date.now() / 1000 - t);
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86_400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} d ago`;
};

/** The visibility score as a ring: red from 60, amber from 30, green below, by the rule above. */
function Ring({ value }: { value: number }) {
  const c = value >= 60 ? "#ff4560" : value >= 30 ? "#e3b341" : "#6fe7a8";
  const r = 52;
  const L = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 128 128" className="h-[124px] w-[124px] shrink-0" role="img" aria-label={`Visibility ${value} of 100`}>
      <circle cx="64" cy="64" r={r} fill="none" stroke="#1a1d22" strokeWidth="10" />
      <circle cx="64" cy="64" r={r} fill="none" stroke={c} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(value / 100) * L} ${L}`} transform="rotate(-90 64 64)" />
      <text x="64" y="66" textAnchor="middle" fill="#f2f2f2" fontSize="32" fontFamily="var(--font-mono, ui-monospace), monospace">{value}</text>
      <text x="64" y="86" textAnchor="middle" fill="#8b9099" fontSize="11">of 100</text>
    </svg>
  );
}

/** Inside the Wallet desk: the card a watcher builds, the findings as rows, then the swap trail and the holdings side by side. */
function DeskView({ v, f, swaps, lp, launched }: { v: { lines: Line[]; total: number }; f: { parts: Part[]; score: number; top?: Line; share: number }; swaps: Swap[] | null; lp: Lp | null; launched: number }) {
  const [allH, setAllH] = useState(false);
  const [allS, setAllS] = useState(false);
  const bad = f.parts.filter((x) => x.bad).length;
  const tone = f.score >= 60 ? "bad" : f.score >= 30 ? "mid" : "good";
  const big = (swaps ?? []).filter((s) => s.usd >= 1000);
  const maxSwap = Math.max(1, ...(swaps ?? []).map((s) => s.usd));
  const bought = (swaps ?? []).filter((s) => s.side === "buy").reduce((a, s) => a + s.usd, 0);
  const sold = (swaps ?? []).filter((s) => s.side === "sell").reduce((a, s) => a + s.usd, 0);
  const hold = allH ? v.lines : v.lines.slice(0, 8);
  const trail = allS ? (swaps ?? []).slice(0, 40) : (swaps ?? []).slice(0, 8);
  return (
    <div className="space-y-4">
      <section className="stx-panel overflow-hidden" aria-label="Visibility">
        <div className="flex flex-wrap items-center gap-5 px-5 py-4">
          <Ring value={f.score} />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-[17px] font-semibold text-(--stx-text)">{f.score >= 60 ? "Easy to single out" : f.score >= 30 ? "Noticeable" : "Blends in"}</span>
              <span className="wd-tag" data-tone={tone}>{bad ? `${bad} of ${f.parts.length} findings give it away` : "no finding gives it away"}</span>
            </p>
            <p className="mt-1 max-w-[42rem] text-[13px] text-(--stx-muted)">
              {f.score >= 60
                ? `Anyone can see ${usd(v.total)} here, and the wallet is easy to pick out of the crowd. Start with the red rows below.`
                : f.score >= 30
                  ? `Anyone can see ${usd(v.total)} here. It stands out a little; the rows below say what gives it away.`
                  : `Anyone can see ${usd(v.total)} here, but nothing about it stands out.`}
            </p>
            <div className="mt-3 flex h-2 max-w-[30rem] overflow-hidden rounded-full bg-[#1a1d22]" aria-hidden>
              {f.parts
                .filter((x) => x.pts > 0)
                .map((x) => (
                  <i key={x.k} className="bar-grow h-full" style={{ width: `${x.pts}%`, background: PART_COL[x.k] }} />
                ))}
            </div>
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-(--stx-dim)">
              {f.parts.map((x) => (
                <span key={x.k} className="inline-flex items-center gap-1.5">
                  <i className="h-1.5 w-1.5 rounded-full" style={{ background: x.pts ? PART_COL[x.k] : "#2a2e35" }} />
                  {`${x.k} ${x.pts}/${MAX[x.k]}`}
                </span>
              ))}
            </p>
          </div>
        </div>
        <div className="stx-strip border-t border-(--stx-line)">
          <div className="stx-cell">
            <p className="stx-label">Value anyone sees</p>
            <p className="stx-num">{usd(v.total)}</p>
            <p className="stx-sub">{`${v.lines.length} ${v.lines.length === 1 ? "asset" : "assets"}`}</p>
          </div>
          <div className="stx-cell">
            <p className="stx-label">Swaps, last day</p>
            <p className="stx-num">{swaps === null ? <i className="stx-skel" /> : swaps.length}</p>
            <p className="stx-sub">{swaps === null ? " " : big.length ? <span className="text-(--stx-down)">{`${big.length} over $1K`}</span> : "none over $1K"}</p>
          </div>
          <div className="stx-cell">
            <p className="stx-label">Liquidity</p>
            <p className="stx-num">{lp?.positions ? usd(lp.total) : lp ? "—" : <i className="stx-skel" />}</p>
            <p className="stx-sub">{lp?.positions ? (lp.positions.length ? `${lp.positions.length} ${lp.positions.length === 1 ? "pool" : "pools"}` : "no LP positions") : lp ? "could not read" : " "}</p>
          </div>
          <div className="stx-cell">
            <p className="stx-label">Launched</p>
            <p className="stx-num">{launched}</p>
            <p className="stx-sub">{launched ? "pools from this address" : "no pools from it"}</p>
          </div>
          <div className="stx-cell stx-cell-wide">
            <p className="stx-label">Bought and sold, last day</p>
            <p className="stx-num">{swaps === null ? <i className="stx-skel" /> : usd(bought + sold)}</p>
            <div className="wd-bar mt-2 flex">
              {bought + sold > 0 && (
                <>
                  <i className="static! h-full" style={{ width: `${(bought / (bought + sold)) * 100}%`, background: "#6fe7a8" }} />
                  <i className="static! h-full" style={{ width: `${(sold / (bought + sold)) * 100}%`, background: "#ff4560" }} />
                </>
              )}
            </div>
            <p className="stx-sub">{swaps === null ? " " : `${usd(bought)} in · ${usd(sold)} out`}</p>
          </div>
        </div>
      </section>

      <section className="stx-panel overflow-hidden">
        <header className="stx-head">
          <span className="stx-title">What gives it away</span>
          <span className="stx-note">{`${bad} to fix · each row adds to the score by a fixed rule`}</span>
        </header>
        <div className="overflow-x-auto px-3 pb-2">
          <table className="wd-rows min-w-[760px]">
            <thead>
              <tr>
                {["Finding", "Adds", "What to do", ""].map((h, i) => (
                  <th key={h || i} scope="col" className={i === 1 ? "text-right" : undefined}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...f.parts].sort((a, b) => Number(b.bad) - Number(a.bad) || b.pts - a.pts).map((x) => (
                <tr key={x.k} style={x.bad ? { boxShadow: `inset 2px 0 0 ${PART_COL[x.k]}` } : undefined}>
                  <td>
                    <span className="flex items-center gap-2.5">
                      <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[8px] text-[13px]" style={{ background: `${PART_COL[x.k]}1a`, color: PART_COL[x.k], boxShadow: `inset 0 0 0 1px ${PART_COL[x.k]}40` }} aria-hidden>
                        {x.bad ? "!" : "✓"}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-medium text-(--stx-text)">{x.k}</span>
                        <span className="sub">{x.line}</span>
                      </span>
                    </span>
                  </td>
                  <td className="num">
                    <span className="text-(--stx-text)">{`${x.pts}`}</span>
                    <span className="wd-bar ml-auto mt-1.5 block w-24">
                      <i style={{ width: `${(x.pts / (MAX[x.k] ?? 100)) * 100}%`, background: PART_COL[x.k] }} />
                    </span>
                    <span className="sub">{`of ${MAX[x.k]} it can add`}</span>
                  </td>
                  <td>
                    <span className="block max-w-[26rem] text-[12.5px] text-(--stx-muted)">{x.bad ? x.fix : "Nothing to do."}</span>
                  </td>
                  <td className="text-right">
                    <span className="wd-tag" data-tone={x.bad ? (x.pts >= 15 ? "bad" : "mid") : "good"}>{x.bad ? "gives it away" : "fine"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="stx-foot">
          Want less of this public?{" "}
          <Link href="/app/trade/split" className="text-(--stx-acc) hover:underline">Sell in parts</Link>
          {" · "}
          <Link href="/app/wallet/share" className="text-(--stx-acc) hover:underline">Share without the address</Link>
        </p>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="stx-panel overflow-hidden">
          <header className="stx-head">
            <span className="stx-title">Swap trail</span>
            <span className="stx-note">{swaps === null ? "reading…" : `${swaps.length} in the last day`}</span>
          </header>
          {swaps === null ? (
            <div className="space-y-2 px-4 py-4">{[0, 1, 2].map((i) => <Skel key={i} h="2rem" round={8} />)}</div>
          ) : swaps.length ? (
            <div className="overflow-x-auto px-3 pb-2">
              <table className="wd-rows min-w-[520px]">
                <thead>
                  <tr>
                    {["Token", "Side", "Size", ""].map((h, i) => (
                      <th key={h || i} scope="col" className={i === 2 ? "text-right" : undefined}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {trail.map((s, i) => (
                    <tr key={s.tx + i}>
                      <td>
                        <span className="flex items-center gap-2.5">
                          <TokenAvatar address={s.token} symbol={s.symbol} size={28} />
                          <span className="min-w-0">
                            <span className="block font-medium text-(--stx-text)">{s.symbol}</span>
                            <span className="sub">{ago(s.t)}</span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="wd-tag" data-tone={s.side === "buy" ? "good" : "bad"}>{s.side === "buy" ? "Buy" : "Sell"}</span>
                      </td>
                      <td className="num">
                        <span className="text-(--stx-text)">{usd(s.usd)}</span>
                        <span className="wd-bar ml-auto mt-1.5 block w-20">
                          <i style={{ width: `${(s.usd / maxSwap) * 100}%`, background: s.side === "buy" ? "#6fe7a8" : "#ff4560" }} />
                        </span>
                      </td>
                      <td className="text-right">
                        <a href={`${SCAN}/tx/${s.tx}`} target="_blank" rel="noreferrer" className="text-[12px] text-(--stx-muted) hover:text-(--stx-acc)">tx ↗</a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {swaps.length > 8 && (
                <button type="button" onClick={() => setAllS((x) => !x)} className="mx-1 my-2 text-[12px] text-(--stx-acc) hover:underline">
                  {allS ? "Show fewer" : `Show ${Math.min(40, swaps.length) - 8} more`}
                </button>
              )}
            </div>
          ) : (
            <div className="px-5 py-6">
              <p className="text-[13.5px] text-(--stx-text)">No swaps of note from this address in the last day.</p>
              <p className="mt-1 text-[12.5px] text-(--stx-muted)">A quiet trail is the best case: big or frequent swaps are what watchers follow and copy.</p>
            </div>
          )}
          <p className="stx-foot">Swaps come from the tokens Corbel reads swap by swap, so the trail can miss some.</p>
        </section>

        <section className="stx-panel overflow-hidden">
          <header className="stx-head">
            <span className="stx-title">What anyone can see it holds</span>
            <span className="stx-note">{`${v.lines.length} assets · ${usd(v.total)}`}</span>
          </header>
          {v.lines.length ? (
            <div className="overflow-x-auto px-3 pb-2">
              <table className="wd-rows min-w-[520px]">
                <thead>
                  <tr>
                    {["Asset", "Share", "Value"].map((h, i) => (
                      <th key={h} scope="col" className={i === 2 ? "text-right" : undefined}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {hold.map((l, i) => {
                    const pct = v.total ? (l.usd / v.total) * 100 : 0;
                    return (
                      <tr key={l.token}>
                        <td>
                          <span className="flex items-center gap-2.5">
                            <TokenAvatar address={l.token} symbol={l.symbol} size={28} stock={l.kind === "stock"} />
                            <span className="min-w-0">
                              <span className="flex items-center gap-1.5">
                                <span className="font-medium text-(--stx-text)">{l.symbol}</span>
                                {l.kind !== "token" && <span className="wd-tag" data-tone={l.kind === "stock" ? "info" : "dim"}>{l.kind === "stock" ? "stock" : "base"}</span>}
                              </span>
                              <span className="sub truncate">{l.name || "—"}</span>
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className="flex items-center gap-2">
                            <span className="wd-bar block w-24">
                              <i style={{ width: `${pct}%`, background: COL[i % COL.length] }} />
                            </span>
                            <span className="text-[12px] tabular-nums text-(--stx-muted)">{`${pct.toFixed(pct < 1 ? 1 : 0)}%`}</span>
                          </span>
                        </td>
                        <td className="num">
                          <span className="text-(--stx-text)">{usd(l.usd)}</span>
                          <span className="sub">{`${l.amount.toLocaleString("en-US", { maximumFractionDigits: l.amount < 1 ? 6 : 2 })} ${l.symbol}`}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {v.lines.length > 8 && (
                <button type="button" onClick={() => setAllH((x) => !x)} className="mx-1 my-2 text-[12px] text-(--stx-acc) hover:underline">
                  {allH ? "Show fewer" : `Show all ${v.lines.length}`}
                </button>
              )}
            </div>
          ) : (
            <p className="px-5 py-6 text-[13.5px] text-(--stx-muted)">This wallet holds nothing right now.</p>
          )}
          <p className="stx-foot">Read from the chain at the latest block; values at pool prices.</p>
        </section>
      </div>
    </div>
  );
}

export function Exposure() {
  const desk = useContext(InDesk);
  const [addr, setAddr] = useState<string | null>(null);
  const [tab, setTab] = useState<"findings" | "holdings" | "trail">("findings");
  const { p, err, busy } = usePortfolio(addr ? `/api/portfolio?address=${addr}` : null);
  const [swaps, setSwaps] = useState<Swap[] | null>(null);
  const [lp, setLp] = useState<Lp | null>(null);
  const pick = useCallback((a: string) => setAddr(a), []);

  useEffect(() => {
    if (!addr) return;
    let off = false;
    void Promise.resolve().then(() => (setSwaps(null), setLp(null)));
    fetch("/api/whales?min=25")
      .then((r) => r.json())
      .then((j: { rows?: Swap[] }) => !off && setSwaps((j.rows ?? []).filter((r) => r.who.toLowerCase() === addr.toLowerCase())))
      .catch(() => !off && setSwaps([]));
    fetch(`/api/lp?address=${addr}`)
      .then((r) => r.json())
      .then((j: Lp) => !off && setLp(j))
      .catch(() => !off && setLp({} as Lp));
    return () => {
      off = true;
    };
  }, [addr]);

  const v = useMemo(() => (p ? linesOf(p) : null), [p]);
  const f = useMemo(() => {
    if (!v) return null;
    const top = v.lines[0];
    const share = top && v.total > 0 ? top.usd / v.total : 0;
    const big = (swaps ?? []).filter((s) => s.usd >= 1000);
    const launched = p?.launches?.launches ?? 0;
    const lpN = lp?.positions?.length ?? 0;
    // the rule: each finding adds what it gives away, capped at 100
    const parts = [
      { k: "Size", pts: v.total >= 100_000 ? 35 : v.total >= 10_000 ? 20 : v.total >= 1_000 ? 8 : 0, bad: v.total >= 10_000, line: v.total >= 10_000 ? `Holds ${usd(v.total)}. Wallets this size get watched and copied.` : `Holds ${usd(v.total)}. Small enough to blend in.`, fix: "Keep long-term funds on a different address from the one you trade with." },
      { k: "Concentration", pts: share > 0.6 ? 15 : share > 0.35 ? 8 : 0, bad: share > 0.6, line: top ? `${top.symbol} is ${(share * 100).toFixed(0)}% of the wallet.` : "Nothing held.", fix: "A wallet that is mostly one token is easy to link to that token's news." },
      { k: "Big swaps", pts: Math.min(25, big.length * 8 + (swaps?.length ? 5 : 0)), bad: big.length > 0, line: swaps === null ? "Reading the big-swap store…" : swaps.length ? `${swaps.length} swaps seen in the last day, ${big.length} over $1K.` : "No swaps of note in the last day.", fix: "Split large trades over time and size: Sell in parts shows the cost." },
      { k: "Liquidity", pts: lpN ? 10 : 0, bad: lpN > 0, line: lpN ? `LP in ${lpN} ${lpN === 1 ? "pool" : "pools"}, ${usd(lp!.total)}.` : lp === null ? "Reading LP positions…" : !lp.positions ? "Could not read LP positions this time." : "No LP positions in the pools Corbel lists.", fix: "LP tokens show exactly which pairs you back and how much." },
      { k: "Launches", pts: launched ? 15 : 0, bad: launched > 0, line: launched ? `Launched ${launched} ${launched === 1 ? "pool" : "pools"} from this address.` : "No launches from this address.", fix: "Launch from a fresh address so your holdings are not tied to the token." },
    ];
    return { parts, score: Math.min(100, parts.reduce((s, x) => s + x.pts, 0)), top, share };
  }, [v, swaps, lp, p]);

  if (desk)
    return (
      <div className="space-y-4">
        <WalletPick onPick={pick} busy={busy} cta="See it as others do" />
        {err && <p className="stx-panel px-4 py-3 text-[13px] text-(--stx-down)">{err}</p>}
        {!addr && (
          <section className="stx-panel overflow-hidden">
            <ExposureIdle />
          </section>
        )}
        {addr && !v && !err && (
          <Reading
            addr={addr}
            parts={[
              { k: "Holdings and prices", line: "every token it holds, at its pool price", done: !!v },
              { k: "Big swaps, last day", line: "its swaps in the big-swap store", done: swaps !== null },
              { k: "Liquidity", line: "LP positions in the pools Corbel lists", done: lp !== null },
              { k: "Launches", line: "pools launched from this address", done: !!v },
            ]}
          />
        )}
        {v && f && <DeskView v={v} f={f} swaps={swaps} lp={lp} launched={p?.launches?.launches ?? 0} />}
      </div>
    );

  return (
    <Bay
      tone="ice"
      kicker="Public by default on any chain"
      title="How others see this wallet"
      busy={busy}
      right={v ? <SubTabs label="View" value={tab} onChange={setTab} tabs={[{ id: "findings", label: "Findings", n: f?.parts.filter((x) => x.bad).length || undefined }, { id: "holdings", label: "Holdings", n: v.lines.length }, { id: "trail", label: "Swap trail", n: swaps?.length || undefined }]} /> : undefined}
      foot={<span>Read from <NetName /> only. Swaps come from the tokens Corbel reads swap by swap, so the trail can miss some.</span>}
    >
      <WalletPick onPick={pick} busy={busy} cta="See it as others do" />
      {err && <p className="mx-5 mt-3 rounded-xl border border-flesh/40 bg-flesh/10 px-4 py-3 text-[13px] text-text">{err}</p>}
      {!addr && <TryWallets onPick={pick} />}
      {!addr && <ExposureIdle />}
      {addr && !v && !err && <p className="caret px-5 py-14 text-center font-mono text-[13px] text-muted">Scanning transfers for {short(addr)}</p>}

      {v && f && (
        <div className="mx-5 mt-4">
          <Verdict
            kicker={`${short(addr ?? "")} · how others see it`}
            tone={f.score >= 60 ? "bad" : f.score >= 30 ? "caution" : "good"}
            value={f.score}
            valueLabel="visibility, of 100"
            facts={[
              ["Value seen", usd(v.total)],
              ["Assets", v.lines.length],
              ["Top holding", f.top ? `${f.top.symbol} ${(f.share * 100).toFixed(0)}%` : "—"],
              ["Findings", `${f.parts.filter((x) => x.bad).length} to fix`],
            ]}
          >
            {f.score >= 60
              ? `Anyone can see ${usd(v.total)} here, and this wallet is easy to single out: ${f.parts.filter((x) => x.bad).length} findings give it away.`
              : f.score >= 30
                ? `Anyone can see ${usd(v.total)} here. It is noticeable: ${f.parts.filter((x) => x.bad).length} findings give it away.`
                : `Anyone can see ${usd(v.total)} here, but this wallet blends in.`}
          </Verdict>
        </div>
      )}
      {v && f && (
        <div className="mt-4 grid border-t border-(--bay-edge) lg:grid-cols-[19rem_minmax(0,1fr)]">
          {/* the card a watcher builds */}
          <aside className="space-y-4 border-b border-(--bay-edge) bg-[color-mix(in_srgb,var(--bay-bg2)_60%,transparent)] px-5 py-5 lg:border-b-0 lg:border-r">
            <div className="flex justify-center">
              <Gauge value={f.score / 100} label="Visibility" sub={f.score >= 60 ? "Easy to single out" : f.score >= 30 ? "Noticeable" : "Blends in"} size={150} />
            </div>
            <div className="rounded-xl bg-(--bay-bg) p-3">
              <p className="text-[12px] text-muted">Value anyone can see</p>
              <p className="font-mono text-[24px] text-text">
                <CountUp value={v.total} fmt={usd} />
              </p>
              <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-(--bay-edge)">
                {v.lines.slice(0, 6).map((l, i) => (
                  <span key={l.token} title={`${l.symbol} ${usd(l.usd)}`} className="bar-grow h-full" style={{ width: `${v.total ? (l.usd / v.total) * 100 : 0}%`, background: COL[i], animationDelay: `${i * 0.06}s` }} />
                ))}
              </div>
              <p className="mt-1.5 text-[12px] text-muted">{`${v.lines.length} assets · top ${f.top?.symbol ?? "—"} ${(f.share * 100).toFixed(0)}%`}</p>
            </div>
            <ul className="space-y-1 text-[12px]">
              {f.parts.map((x) => (
                <li key={x.k} className="flex items-center gap-2">
                  <span className="w-24 text-muted">{x.k}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-(--bay-edge)">
                    <span className="bar-grow block h-full rounded-full bg-(--bay-acc)" style={{ width: `${(x.pts / 35) * 100}%` }} />
                  </span>
                  <span className="w-6 text-right tabular-nums text-muted">{x.pts}</span>
                </li>
              ))}
            </ul>
          </aside>

          <div key={tab} className="pane-in min-w-0 px-5 py-5">
            {tab === "findings" && (
              <ul className="space-y-2">
                {f.parts.map((x, i) => (
                  <li key={x.k} className={cx("tile-in rounded-xl border px-4 py-3", x.bad ? "border-[#f2c46d]/35 bg-[#f2c46d]/[0.05]" : "border-(--bay-edge)")} style={{ animationDelay: `${i * 0.05}s` }}>
                    <p className="flex items-center gap-2 text-[13px]">
                      <span className={cx("grid h-5 w-5 place-items-center rounded-md text-[12px]", x.bad ? "bg-[#f2c46d]/20 text-[#f2c46d]" : "bg-leaf/15 text-leaf")}>{x.bad ? "!" : "✓"}</span>
                      <span className="font-medium text-text">{x.k}</span>
                      <span className="text-muted">{x.line}</span>
                    </p>
                    {x.bad && <p className="mt-1 pl-7 text-[12px] text-muted">{x.fix}</p>}
                  </li>
                ))}
              </ul>
            )}
            {tab === "holdings" && (
              <ul className="space-y-1">
                {v.lines.map((l, i) => (
                  <li key={l.token} className="grid grid-cols-[auto_1fr_7rem_6rem] items-center gap-3 rounded-xl px-2 py-1.5 text-[12.5px] hover:bg-(--bay-bg2)">
                    <TokenAvatar address={l.token} symbol={l.symbol} size={22} stock={l.kind === "stock"} />
                    <span className="min-w-0">
                      <span className="block text-text">{l.symbol}</span>
                      <span className="block truncate text-[12px] text-muted">{l.name}</span>
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-(--bay-edge)">
                      <span className="bar-grow block h-full rounded-full" style={{ width: `${v.total ? (l.usd / v.total) * 100 : 0}%`, background: COL[i % COL.length] }} />
                    </span>
                    <span className="text-right tabular-nums text-text">{usd(l.usd)}</span>
                  </li>
                ))}
              </ul>
            )}
            {tab === "trail" &&
              (swaps && swaps.length ? (
                <ul className="space-y-1">
                  {swaps.slice(0, 40).map((s, i) => (
                    <li key={s.tx + i} className="grid grid-cols-[auto_6rem_4rem_1fr_auto] items-center gap-3 rounded-xl px-2 py-1.5 text-[12.5px] hover:bg-(--bay-bg2)">
                      <TokenAvatar address={s.token} symbol={s.symbol} size={20} />
                      <span className="text-text">{s.symbol}</span>
                      <span className={s.side === "buy" ? "text-leaf" : "text-flesh"}>{s.side === "buy" ? "Buy" : "Sell"}</span>
                      <span className="font-mono text-text">{usd(s.usd)}</span>
                      <a href={`https://robinhoodchain.blockscout.com/tx/${s.tx}`} target="_blank" rel="noreferrer" className="text-[12px] text-muted hover:text-(--bay-acc)">
                        tx ↗
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-10 text-center text-[13px] text-muted">{swaps === null ? "Reading…" : "No swaps from this address in the last day of the store."}</p>
              ))}
            <p className="mt-4 text-[12px] text-muted">
              Want less of this public?{" "}
              <Link href="/app/trade/split" className="bay-acc hover:underline">
                Sell in parts
              </Link>{" "}
              ·{" "}
              <Link href="/app/wallet/share" className="bay-acc hover:underline">
                Share without the address
              </Link>
            </p>
          </div>
        </div>
      )}
    </Bay>
  );
}
