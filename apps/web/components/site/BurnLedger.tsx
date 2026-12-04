"use client";

/**
 * /burn · the live part, all from GET /api/burns (the chain, read once a minute):
 *  - how much of the billion is gone, counted up;
 *  - a chart of everything destroyed over time, one mark per burn (Fee Burn green, the team wallet orange);
 *  - a period (all, today, yesterday, seven days, or one day stepped with arrows) and a source filter, with the period's
 *    totals; every burn of the period in a table, each with its transaction;
 *  - times in the viewer's own time zone, or UTC at a tap.
 * Motion: numbers count, the line draws, rows slide in; all of it off under prefers-reduced-motion.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "@corbel/ui";
import { CountUp } from "../app/Bay";

type By = "contract" | "team" | "x402";
type Row = { at: number; by: By; eth: number | null; coins: number; tx: string; record: string | null };
type B = { block: string; supply: number; destroyed: number; contract: { address: string; burns: number; eth: number; coins: number; ends: number; shareBps: number }; rows: Row[]; stale?: boolean; error?: string };
type Period = "all" | "today" | "yesterday" | "week" | "day";
type Source = "all" | By;

const START = 1e9; // the fixed supply at mint
const SCAN = "https://robinhoodchain.blockscout.com";
const DAY = 86_400_000;
const GREEN = "#6fe7a8";
const ORANGE = "#ff9a5c";
const VIOLET = "#9b86e4";
const COLOR: Record<By, string> = { contract: GREEN, team: ORANGE, x402: VIOLET };
const LABEL: Record<By, string> = { contract: "Fee Burn", team: "Team wallet", x402: "x402 revenue" };
const TEXT: Record<By, string> = { contract: "text-leaf", team: "text-[#ffb27a]", x402: "text-[#c3b5f2]" };
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");

/** The viewer's zone as "CET · UTC+1", or "UTC". */
function zoneLabel(utc: boolean): string {
  if (utc) return "UTC";
  const name = new Intl.DateTimeFormat("en-GB", { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
  const off = -new Date().getTimezoneOffset();
  const h = Math.floor(Math.abs(off) / 60), m = Math.abs(off) % 60;
  const utcOff = off === 0 ? "UTC" : `UTC${off > 0 ? "+" : "-"}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
  // a viewer in UTC got "UTC · UTC": the zone name is shown only when it adds something
  return name && name !== utcOff && name !== "UTC" && !/^GMT[+-]?/.test(name) ? `${name} · ${utcOff}` : utcOff;
}
/** Midnight of the day containing `t`, in the chosen zone. */
function dayStart(t: number, utc: boolean): number {
  const d = new Date(t);
  return utc ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
const fmtTime = (t: number, utc: boolean) => {
  const d = new Date(t);
  const p = (x: number) => String(x).padStart(2, "0");
  return utc ? `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fmtDay = (t: number, utc: boolean) => new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: utc ? "UTC" : undefined });

function useReduced() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const f = () => setR(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return r;
}

/** Everything destroyed over time: a stepped line from the first burn to now, one mark per burn, hover for details. */
function BurnChart({ rows, utc, reduced, from, to }: { rows: Row[]; utc: boolean; reduced: boolean; from: number; to: number }) {
  const W = 1000, H = 260, PX = 44, PY = 22;
  const asc = useMemo(() => [...rows].sort((a, b) => a.at - b.at), [rows]);
  const pts = useMemo(() => asc.reduce<{ r: Row; sum: number }[]>((out, r) => [...out, { r, sum: (out.at(-1)?.sum ?? 0) + r.coins }], []), [asc]);
  const max = Math.max(1, pts.at(-1)?.sum ?? 1);
  const span = Math.max(3600_000, to - from);
  const x = (t: number) => PX + ((t - from) / span) * (W - 2 * PX);
  const y = (v: number) => H - PY - (v / max) * (H - 2 * PY);
  let d = `M ${x(from)} ${y(0)}`;
  for (const p of pts) d += ` H ${x(p.r.at)} V ${y(p.sum)}`;
  d += ` H ${x(to)}`;
  const path = useRef<SVGPathElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = path.current;
    if (!el || reduced) return;
    const len = el.getTotalLength();
    el.animate([{ strokeDasharray: `${len}`, strokeDashoffset: `${len}` }, { strokeDasharray: `${len}`, strokeDashoffset: "0" }], { duration: 1100, easing: "cubic-bezier(.2,.7,.2,1)" });
  }, [d, reduced]);
  const ticks = [0, 0.5, 1].map((k) => ({ v: max * k, y: y(max * k) }));
  const h = hover !== null ? pts[hover] : null;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full sm:h-[260px]" role="img" aria-label="Everything destroyed over the period, one mark per burn">
        <defs>
          <linearGradient id="burn-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={GREEN} stopOpacity="0.22" />
            <stop offset="1" stopColor={GREEN} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t.v}>
            <line x1={PX} x2={W - PX} y1={t.y} y2={t.y} stroke="#ffffff" strokeOpacity="0.07" strokeDasharray="3 6" />
            <text x={PX - 8} y={t.y + 4} textAnchor="end" fontSize="11" fill="#7d8a83" fontFamily="var(--font-mono, monospace)">
              {t.v >= 1e6 ? `${(t.v / 1e6).toFixed(1)}M` : t.v >= 1e3 ? `${Math.round(t.v / 1e3)}K` : "0"}
            </text>
          </g>
        ))}
        {pts.length > 0 && <path d={`${d} V ${y(0)} H ${x(from)} Z`} fill="url(#burn-fill)" />}
        <path ref={path} d={d} fill="none" stroke={GREEN} strokeWidth="2" strokeLinejoin="round" />
        {pts.map((p, i) => (
          <g key={p.r.tx + p.r.by} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${fmtTime(p.r.at, utc)}, ${LABEL[p.r.by]}, ${n0(p.r.coins)} burned`}>
            <circle cx={x(p.r.at)} cy={y(p.sum)} r="14" fill="transparent" />
            <circle cx={x(p.r.at)} cy={y(p.sum)} r={hover === i ? 7 : 5} fill={COLOR[p.r.by]} stroke="#07080b" strokeWidth="2" className={reduced ? "" : "burn-dot"} style={{ animationDelay: `${0.6 + i * 0.06}s` }} />
          </g>
        ))}
      </svg>
      {h && (
        <div className="pointer-events-none absolute top-2 rounded-xl border border-[#2a2a2a] bg-[#0b0b0b]/95 px-3 py-2 font-mono text-[12px] shadow-lg" style={{ left: `min(calc(${(x(h.r.at) / W) * 100}% + 8px), calc(100% - 15rem))` }}>
          <p className={TEXT[h.r.by]}>{h.r.by === "contract" ? "Fee Burn contract" : LABEL[h.r.by]}</p>
          <p className="text-text">{`${n0(h.r.coins)} $CORBEL${h.r.eth !== null ? ` · ${h.r.eth.toFixed(6)} ETH` : ""}`}</p>
          <p className="text-muted">{fmtTime(h.r.at, utc)}</p>
          <p className="text-muted">{`Total by then: ${n0(h.sum)}`}</p>
        </div>
      )}
    </div>
  );
}

export function BurnLedger() {
  const [b, setB] = useState<B | null>(null);
  const [err, setErr] = useState(false);
  const [utc, setUtc] = useState(false);
  const [period, setPeriod] = useState<Period>("all");
  const [day, setDay] = useState<number | null>(null);
  const [source, setSource] = useState<Source>("all");
  const [zone, setZone] = useState("");
  const [now, setNow] = useState(0);
  const reduced = useReduced();

  useEffect(() => {
    const load = () =>
      fetch("/api/burns")
        .then((r) => r.json())
        .then((j: B) => {
          if (j.error) setErr(true);
          else {
            setB(j);
            setNow(Date.now());
            setErr(false);
          }
        })
        .catch(() => setErr(true));
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    void Promise.resolve().then(() => setZone(zoneLabel(utc)));
  }, [utc]);

  const today = dayStart(now, utc);
  const range = useMemo((): [number, number] => {
    if (period === "today") return [today, today + DAY];
    if (period === "yesterday") return [today - DAY, today];
    if (period === "week") return [today - 6 * DAY, today + DAY];
    if (period === "day" && day !== null) return [day, day + DAY];
    const first = b?.rows.reduce((m, r) => Math.min(m, r.at), Infinity) ?? 0;
    // the whole history: from a little before the first burn, so the line uses the width
    return Number.isFinite(first) ? [first - Math.max(600_000, (now - first) * 0.04), now] : [today, now];
  }, [period, day, today, b, now]);
  const rows = useMemo(() => (b?.rows ?? []).filter((r) => r.at >= range[0] && r.at < range[1] && (source === "all" || r.by === source)), [b, range, source]);
  const sums = useMemo(() => ({ coins: rows.reduce((a, r) => a + r.coins, 0), eth: rows.reduce((a, r) => a + (r.eth ?? 0), 0), n: rows.length }), [rows]);
  const team = b?.rows.filter((r) => r.by === "team").reduce((a, r) => a + r.coins, 0) ?? 0;
  const stepDay = (k: number) => {
    setPeriod("day");
    setDay((d) => Math.min(today, (d ?? today) + k * DAY));
  };

  const cells: [string, number | null, string, string][] = [
    ["Destroyed so far", b ? b.destroyed : null, b ? `${((b.destroyed / START) * 100).toFixed(3)}% of the billion` : "Reading the token", ORANGE],
    // the team burns to the dead address, which the token still counts in totalSupply: the raw supply hid 11.9M burned
    // coins and did not add up with "destroyed" (2026-11-30). The card shows what is left outside the dead address.
    ["In circulation now", b ? START - b.destroyed : null, b ? `Of ${n0(START)}. Contract supply ${n0(b.supply)}: ${n0(b.destroyed - (START - b.supply))} more sit at the dead address` : `Started at ${n0(START)}`, "#e8ece9"],
    ["Burned by Fee Burn", b ? b.contract.coins : null, b ? `${b.contract.burns} burns · ${b.contract.eth.toFixed(4)} ETH of fees` : "Reading the contract", GREEN],
    ["Burned by the team wallet", b ? team : null, "Bought on the market, on top", ORANGE],
  ];
  const chip = (on: boolean) => cx("rounded-full border px-3 py-1.5 font-mono text-[12px] uppercase tracking-[0.08em] transition-colors", on ? "border-leaf bg-leaf/10 text-text" : "border-[#2a2a2a] text-muted hover:border-[#3a3a3a] hover:text-text");

  return (
    <>
      <style>{`@media (prefers-reduced-motion: no-preference){.burn-dot{transform-box:fill-box;transform-origin:center;animation:burn-pop .45s cubic-bezier(.2,.9,.3,1.4) both}.burn-row{animation:burn-in .45s ease both}@keyframes burn-pop{from{transform:scale(0);opacity:0}to{transform:scale(1);opacity:1}}@keyframes burn-in{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}.burn-live{animation:burn-pulse 2s ease-in-out infinite}.burn-dot-lit{animation:burn-pop .4s ease both;box-shadow:0 0 6px currentColor}@keyframes burn-pulse{50%{opacity:.35}}}`}</style>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cells.map(([k, v, sub, tone]) => (
          <div key={k} className="relative overflow-hidden rounded-2xl border border-[#1f2a24] bg-[#0a0f0c] p-5">
            <span aria-hidden className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${tone}, transparent)` }} />
            <dt className="font-mono text-[12px] uppercase tracking-[0.1em] text-[#8fb5a0]">{k}</dt>
            <dd className="mt-2 font-mono text-3xl tabular-nums text-text">{v === null ? "…" : <CountUp value={v} ms={reduced ? 1 : 1200} fmt={n0} />}</dd>
            <dd className="mt-1 text-[13px] text-[#a9c9b6]">{sub}</dd>
          </div>
        ))}
      </dl>
      {err && !b && <p className="mt-4 text-[14px] text-flesh">The chain did not answer. Try again in a minute.</p>}

      <section className="mt-8 overflow-hidden rounded-2xl border border-[#242424] bg-[#0b0b0b]">
        <header className="flex flex-wrap items-center gap-2 border-b border-[#1d1d1d] px-4 py-3 sm:px-5">
          {([["all", "All"], ["today", "Today"], ["yesterday", "Yesterday"], ["week", "7 days"]] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => (setPeriod(id), setDay(null))} aria-pressed={period === id} className={chip(period === id)}>
              {label}
            </button>
          ))}
          <span className="flex items-center gap-1">
            <button type="button" onClick={() => stepDay(-1)} aria-label="One day back" className={chip(false)}>
              ←
            </button>
            <span className={cx(chip(period === "day"), "min-w-[7.5rem] text-center")}>{period === "day" && day !== null ? fmtDay(day, utc) : "Pick a day"}</span>
            <button type="button" onClick={() => stepDay(1)} disabled={period !== "day" || (day ?? today) >= today} aria-label="One day forward" className={cx(chip(false), "disabled:opacity-40")}>
              →
            </button>
          </span>
          <span className="mx-1 hidden h-5 w-px bg-[#2a2a2a] sm:block" />
          {([["all", "All"], ["contract", "Fee Burn"], ["team", "Team wallet"], ...((b?.rows ?? []).some((r) => r.by === "x402") ? ([["x402", "x402 revenue"]] as const) : [])] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setSource(id)} aria-pressed={source === id} className={chip(source === id)}>
              {label}
            </button>
          ))}
          <button type="button" onClick={() => setUtc((u) => !u)} className="ml-auto rounded-full border border-[#2a2a2a] px-3 py-1.5 font-mono text-[12px] text-muted hover:text-text" aria-label="Switch between your time zone and UTC">
            {`Times: ${zone || "…"}`}
          </button>
        </header>

        <div className="grid gap-0 border-b border-[#1d1d1d] lg:grid-cols-[1fr_15rem]">
          <div className="px-2 pt-3 sm:px-4">{b ? <BurnChart rows={rows} utc={utc} reduced={reduced} from={range[0]} to={Math.min(range[1], now)} /> : <div className="h-[220px]" />}</div>
          <dl className="grid grid-cols-3 gap-3 border-t border-[#1d1d1d] p-4 lg:grid-cols-1 lg:border-l lg:border-t-0">
            <div>
              <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted">Burns</dt>
              <dd className="font-mono text-2xl text-text">{b ? sums.n : "…"}</dd>
            </div>
            <div>
              <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted">$CORBEL burned</dt>
              <dd className="font-mono text-2xl text-text">{b ? n0(sums.coins) : "…"}</dd>
            </div>
            <div>
              <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted">ETH spent</dt>
              <dd className="font-mono text-2xl text-text">{b ? sums.eth.toFixed(4) : "…"}</dd>
            </div>
            <p className="col-span-3 flex items-center gap-2 font-mono text-[11px] text-muted lg:col-span-1">
              <span className="burn-live inline-block h-1.5 w-1.5 rounded-full bg-leaf" />
              {b ? `Block ${Number(b.block).toLocaleString("en-US")}` : err ? "The chain is slow, trying again" : "Reading the chain"}
            </p>
          </dl>
        </div>

        {/* one line per day (2026-12-02: a table of every hourly burn filled the whole page); a day opens to its burns */}
        <BurnList rows={rows} utc={utc} zone={zone} single={period === "today" || period === "yesterday" || period === "day"} loaded={!!b} contract={b?.contract.address ?? null} />
      </section>
    </>
  );
}

type Day = { start: number; rows: Row[]; coins: number; contract: number; team: number; x402: number; eth: number };

/** Burns grouped by day, newest first: count, $CORBEL by source as one bar, ETH, and the day's burns on demand. */
function BurnDays({ rows, utc, zone, single, loaded }: { rows: Row[]; utc: boolean; zone: string; single: boolean; loaded: boolean }) {
  const days = useMemo(() => {
    const m = new Map<number, Day>();
    for (const r of rows) {
      const k = dayStart(r.at, utc);
      const d = m.get(k) ?? { start: k, rows: [], coins: 0, contract: 0, team: 0, x402: 0, eth: 0 };
      d.rows.push(r);
      d.coins += r.coins;
      d[r.by] += r.coins;
      d.eth += r.eth ?? 0;
      m.set(k, d);
    }
    return [...m.values()].sort((x, y) => y.start - x.start);
  }, [rows, utc]);
  const max = Math.max(1, ...days.map((d) => d.coins));
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  if (loaded && rows.length === 0) return <p className="px-5 py-10 text-center text-[14px] text-muted">No burns in this period.</p>;
  if (single) return <BurnRows rows={rows} utc={utc} zone={zone} />;
  const shown = all ? days : days.slice(0, 7);
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,7.5rem)_3.5rem_minmax(0,1fr)_6.5rem] gap-3 px-5 py-3 font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted sm:grid-cols-[9rem_4rem_minmax(0,1fr)_8rem_6rem]">
        <span>Day</span>
        <span className="text-right">Burns</span>
        <span>$CORBEL burned</span>
        <span className="text-right">Total</span>
        <span className="hidden text-right sm:block">ETH</span>
      </div>
      <ul className="divide-y divide-[#1a1a1a] border-t border-[#1a1a1a]">
        {shown.map((d) => {
          const on = open === d.start;
          return (
            <li key={d.start}>
              <button
                type="button"
                onClick={() => setOpen(on ? null : d.start)}
                aria-expanded={on}
                className={cx("grid w-full grid-cols-[minmax(0,7.5rem)_3.5rem_minmax(0,1fr)_6.5rem] items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-[#111] sm:grid-cols-[9rem_4rem_minmax(0,1fr)_8rem_6rem]", on && "bg-[#0f1411]")}
              >
                <span className="flex items-center gap-2 text-[13.5px] text-text">
                  <span className={cx("font-mono text-[11px] text-muted transition-transform", on && "rotate-90")}>{"\u203a"}</span>
                  {fmtDay(d.start, utc)}
                </span>
                <span className="text-right font-mono text-[13px] text-muted">{d.rows.length}</span>
                <span className="flex h-2.5 overflow-hidden rounded-full bg-[#171717]" title={`Fee Burn ${n0(d.contract)} · team ${n0(d.team)}${d.x402 ? ` · x402 ${n0(d.x402)}` : ""}`}>
                  <span style={{ width: `${(d.contract / max) * 100}%`, background: GREEN }} />
                  <span style={{ width: `${(d.team / max) * 100}%`, background: ORANGE }} />
                  <span style={{ width: `${(d.x402 / max) * 100}%`, background: VIOLET }} />
                </span>
                <span className="text-right font-mono text-[13.5px] tabular-nums text-text">{n0(d.coins)}</span>
                <span className="hidden text-right font-mono text-[12.5px] text-muted sm:block">{d.eth.toFixed(4)}</span>
              </button>
              {on && (
                <div className="border-t border-[#1a1a1a] bg-[#0a0d0b]">
                  <BurnRows rows={d.rows} utc={utc} zone={zone} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {days.length > 7 && (
        <button type="button" onClick={() => setAll((x) => !x)} className="w-full border-t border-[#1a1a1a] px-5 py-3 text-center font-mono text-[12px] uppercase tracking-[0.08em] text-muted hover:text-text">
          {all ? "Show the last 7 days" : `Show all ${days.length} days`}
        </button>
      )}
    </div>
  );
}

/** The burns themselves, in a box that scrolls instead of growing the page. */
function BurnRows({ rows, utc, zone, withDay }: { rows: Row[]; utc: boolean; zone: string; withDay?: boolean }) {
  return (
    <div className={cx("overflow-x-auto", !withDay && "max-h-[26rem] overflow-y-auto")}>
      <table className="w-full min-w-[560px] text-left">
        <thead className="sticky top-0 bg-[#0b0b0b]">
          <tr className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">
            <th className="px-5 py-2.5 font-medium">{`When · ${zone || "…"}`}</th>
            <th className="px-5 py-2.5 font-medium">By</th>
            <th className="px-5 py-2.5 font-medium">ETH spent</th>
            <th className="px-5 py-2.5 font-medium">$CORBEL</th>
            <th className="px-5 py-2.5 text-right font-medium">Transaction</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.tx + r.by} className="border-t border-[#1a1a1a] hover:bg-[#111]">
              <td className="whitespace-nowrap px-5 py-2 font-mono text-[12.5px] text-muted">{withDay ? fmtTime(r.at, utc) : fmtTime(r.at, utc).slice(11)}</td>
              <td className="px-5 py-2 text-[13px]">
                <span className="inline-flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: COLOR[r.by] }} />
                  <span className={TEXT[r.by]}>{LABEL[r.by]}</span>
                </span>
              </td>
              <td className="px-5 py-2 font-mono text-[12.5px] text-text">{r.eth === null ? "bought on the market" : r.eth.toFixed(6)}</td>
              <td className="px-5 py-2 font-mono text-[13px] tabular-nums text-text">{n0(r.coins)}</td>
              <td className="px-5 py-2 text-right">
                <a href={`${SCAN}/tx/${r.tx}`} target="_blank" rel="noreferrer" className="font-mono text-[12.5px] text-leaf underline-offset-4 hover:underline">
                  {`${r.tx.slice(0, 10)}…`}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The period's burns: grouped by day, or every burn on pages of 25 with search, sort and a CSV of all of them. */
function BurnList({ rows, utc, zone, single, loaded, contract }: { rows: Row[]; utc: boolean; zone: string; single: boolean; loaded: boolean; contract: string | null }) {
  const [view, setView] = useState<"days" | "all">("days");
  const tab = (on: boolean) => cx("rounded-full border px-3 py-1.5 font-mono text-[12px] uppercase tracking-[0.08em]", on ? "border-leaf bg-leaf/10 text-text" : "border-[#2a2a2a] text-muted hover:text-text");
  const csv = () => {
    const head = "time_utc,by,eth_spent,corbel_burned,transaction";
    const lines = [...rows].sort((a, b) => a.at - b.at).map((r) => [new Date(r.at).toISOString(), r.by === "contract" ? "Fee Burn contract" : LABEL[r.by], r.eth === null ? "" : r.eth.toFixed(8), Math.round(r.coins), r.tx].join(","));
    const url = URL.createObjectURL(new Blob([[head, ...lines].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "corbel-burns.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-[#1d1d1d] px-4 py-3 sm:px-5">
        {!single && (
          <>
            <button type="button" aria-pressed={view === "days"} onClick={() => setView("days")} className={tab(view === "days")}>
              By day
            </button>
            <button type="button" aria-pressed={view === "all"} onClick={() => setView("all")} className={tab(view === "all")}>
              {`Every burn · ${rows.length}`}
            </button>
          </>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-3 font-mono text-[12px] text-muted">
          {contract && (
            <a href={`${SCAN}/address/${contract}?tab=txs`} target="_blank" rel="noreferrer" className="hover:text-leaf">
              Contract on the explorer ↗
            </a>
          )}
          <button type="button" onClick={csv} disabled={!rows.length} className="rounded-full border border-[#2a2a2a] px-3 py-1.5 uppercase tracking-[0.08em] hover:text-text disabled:opacity-40">
            Download CSV
          </button>
        </span>
      </div>
      {single || view === "all" ? <BurnPages rows={rows} utc={utc} zone={zone} loaded={loaded} /> : <BurnDays rows={rows} utc={utc} zone={zone} single={false} loaded={loaded} />}
    </div>
  );
}

const PAGE = 25;
/** Every burn, 25 to a page: newest or biggest first, and a search by transaction hash or date. */
function BurnPages({ rows, utc, zone, loaded }: { rows: Row[]; utc: boolean; zone: string; loaded: boolean }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"new" | "big">("new");
  const [page, setPage] = useState(0);
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    const hit = k ? rows.filter((r) => r.tx.toLowerCase().includes(k) || fmtTime(r.at, utc).includes(k)) : rows;
    return [...hit].sort((a, b) => (sort === "big" ? b.coins - a.coins : b.at - a.at));
  }, [rows, q, sort, utc]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const p = Math.min(page, pages - 1);
  const slice = list.slice(p * PAGE, p * PAGE + PAGE);
  const btn = "rounded-full border border-[#2a2a2a] px-3 py-1.5 font-mono text-[12px] text-muted hover:text-text disabled:opacity-40";
  if (loaded && rows.length === 0) return <p className="px-5 py-10 text-center text-[14px] text-muted">No burns in this period.</p>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
        <input
          value={q}
          onChange={(e) => (setQ(e.target.value), setPage(0))}
          placeholder="Search a transaction or a date (2026-11-30)"
          aria-label="Search burns"
          className="h-9 min-w-0 flex-1 rounded-lg border border-[#2a2a2a] bg-[#111] px-3 font-mono text-[12.5px] text-text outline-none placeholder:text-[#666] focus:border-leaf/60 sm:max-w-sm"
        />
        {(["new", "big"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={sort === k} onClick={() => (setSort(k), setPage(0))} className={cx(btn, sort === k && "border-leaf text-text")}>
            {k === "new" ? "Newest" : "Biggest"}
          </button>
        ))}
      </div>
      <BurnRows rows={slice} utc={utc} zone={zone} withDay />
      <div className="flex items-center justify-between gap-3 border-t border-[#1a1a1a] px-4 py-3 font-mono text-[12px] text-muted sm:px-5">
        <span>{list.length ? `${p * PAGE + 1}–${Math.min(list.length, p * PAGE + PAGE)} of ${list.length}` : "Nothing matches"}</span>
        <span className="flex items-center gap-2">
          <button type="button" className={btn} disabled={p === 0} onClick={() => setPage(p - 1)}>
            ← Newer
          </button>
          <span>{`${p + 1} / ${pages}`}</span>
          <button type="button" className={btn} disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
            Older →
          </button>
        </span>
      </div>
    </div>
  );
}
