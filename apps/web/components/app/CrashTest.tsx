"use client";

/**
 * Agents · Agent Run (the crash test). Anyone signed in writes a plan in words and gives an AI agent paper money for a few hours; the
 * agent reads the live market every few minutes and trades under the rules picked here (size, score line, stock
 * premium line, stop). Every action is checked like a mandate checks it, priced by a real quote at the latest block,
 * and written to a hash-chained log. Anyone can watch any run. One workspace in four zones: runs on the left, the run
 * in the centre, plan and rules on the right, the log underneath.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Idle, Instrument, Led, Readout, Seg } from "./kit";
import { Workspace } from "./Workspace";
import { AgentGoLive } from "./AgentGoLive";
import { PaperLeague } from "./PaperLeague";

type Universe = "all" | "tokens" | "stocks";
type Rules = { perTrade: number; scoreLine: number; premium: number; stop: number; universe: Universe };
type Status = "running" | "done" | "stopped" | "frozen";
type Pub = {
  id: string;
  name: string;
  status: Status;
  created: number;
  ends: number;
  steps: number;
  ret: number;
  trades: number;
  refused: number;
  strikes: number;
  universe: Universe;
};
type Limits = {
  start: number;
  hours: number[];
  perTrade: number[];
  scoreLine: number[];
  premium: number[];
  stop: number[];
  strikes: number;
  stepMin: number;
  planChars: number;
  perWalletDay: number;
};
type Board = {
  running: Pub[];
  recent: Pub[];
  mine: string | null;
  signedIn: boolean;
  open: boolean;
  lanes: { used: number; max: number };
  limits: Limits;
  strategies?: Strat[];
};
/** A plan with a record: every finished run with the same plan text, grouped. */
type Strat = { name: string; plan: string; runs: number; avg: number; best: number; wins: number };
type Pos = { token: string; symbol: string; decimals: number; raw: string; cost: number; stock: boolean };
type Ev = {
  seq: number;
  at: number;
  kind: "start" | "step" | "buy" | "sell" | "refused" | "hold" | "skip" | "end" | "error";
  text: string;
  hash: string;
};
type RunView = {
  run: {
    id: string;
    name: string;
    plan: string;
    rules: Rules;
    created: number;
    ends: number;
    status: Status;
    steps: number;
    model: string | null;
    head: string;
    book: {
      cash: number;
      positions: Record<string, Pos>;
      curve: { at: number; eq: number }[];
      strikes: number;
      trades: number;
      refused: number;
    };
  };
  mine: boolean;
  events: Ev[];
};

// strategy presets (roadmap): five ways to start, written as plans the run follows on paper money
const EXAMPLES = [
  {
    name: "DCA",
    plan: "Every hour, buy a small fixed amount of the busiest token that passed the checks. Never sell below cost. Stop buying once that token is a quarter of the balance.",
  },
  {
    name: "Protect",
    plan: "Keep most of the balance in USDG. Hold only tokens with deep liquidity. Sell any holding that falls eight percent from its buy price, and any whose pool loses a third of its liquidity.",
  },
  {
    name: "Trend",
    plan: "Buy tokens whose price rose for the last three hours on rising volume, small size each. Keep them while the rise holds and sell when the price falls under its three-hour average.",
  },
  {
    name: "Rebalance",
    plan: "Hold three of the busiest tokens with deep liquidity in equal parts. Every two hours sell what grew above its third and buy what fell below it.",
  },
  {
    name: "Momentum",
    plan: "Buy tokens that rose more than ten percent in a day and have deep liquidity, small size each. Sell half at plus fifteen percent, sell all at minus eight percent. Never hold more than three at once.",
  },
  {
    name: "Stocks, no premium",
    plan: "Only stock tokens. Buy the two with the most volume when they trade at or under the market price. Hold, and sell any that goes three percent above cost.",
  },
  {
    name: "Buy the dip",
    plan: "Look for tokens down more than fifteen percent in a day that still have deep liquidity. Buy a small amount, add once if it drops another ten percent, sell everything at plus twelve percent.",
  },
] as const;

const usd = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(2)}%`;
const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);
const left = (t: number) => {
  const m = Math.max(0, Math.round((t - Date.now()) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m}m left`;
};
const STATUS: Record<Status, { label: string; tone: "on" | "off" | "bad" }> = {
  running: { label: "Running", tone: "on" },
  done: { label: "Finished", tone: "off" },
  stopped: { label: "Stopped", tone: "off" },
  frozen: { label: "Frozen", tone: "bad" },
};
const KIND: Record<Ev["kind"], string> = {
  start: "text-text",
  step: "text-muted",
  buy: "text-leaf",
  sell: "text-leaf",
  refused: "text-flesh",
  hold: "text-muted",
  skip: "text-muted",
  end: "text-text",
  error: "text-muted",
};

function Curve({ pts, start }: { pts: { at: number; eq: number }[]; start: number }) {
  const W = 640,
    H = 180,
    P = 10;
  if (pts.length < 2) return <Idle className="min-h-44">The curve starts after the first step</Idle>;
  const t0 = pts[0]!.at,
    t1 = pts.at(-1)!.at;
  const lo = Math.min(start, ...pts.map((p) => p.eq)),
    hi = Math.max(start, ...pts.map((p) => p.eq));
  const span = hi - lo || 1;
  const x = (t: number) => P + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - lo) / span) * (H - 2 * P);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.eq).toFixed(1)}`).join(" ");
  const up = pts.at(-1)!.eq >= start;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="h-44 w-full"
      role="img"
      aria-label={`Equity from ${usd(start)} to ${usd(pts.at(-1)!.eq)} USDG`}
    >
      <line
        x1={P}
        x2={W - P}
        y1={y(start)}
        y2={y(start)}
        stroke="currentColor"
        className="text-line"
        strokeDasharray="3 6"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={d}
        fill="none"
        stroke={up ? "#6fe7a8" : "#ff8a7a"}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={x(pts.at(-1)!.at)} cy={y(pts.at(-1)!.eq)} r={3} fill={up ? "#6fe7a8" : "#ff8a7a"} />
    </svg>
  );
}

function RunList({
  title,
  rows,
  sel,
  onPick,
}: {
  title: string;
  rows: Pub[];
  sel: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <div>
      <p className="px-4 pt-3 font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">{title}</p>
      {rows.length ? (
        <ul className="mt-1">
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => onPick(r.id)}
                aria-pressed={sel === r.id}
                className={cx(
                  "flex w-full items-center gap-3 border-l-2 px-4 py-2 text-left",
                  sel === r.id ? "border-leaf bg-leaf/5" : "border-transparent hover:bg-white/[0.03]",
                )}
              >
                <span
                  aria-hidden
                  className="led"
                  data-tone={STATUS[r.status].tone}
                  data-live={r.status === "running" ? "true" : "false"}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] text-text">{r.name}</span>
                  <span className="block font-mono text-[11.5px] text-muted">{`${r.trades} trades · ${r.refused} refused`}</span>
                </span>
                <span
                  className={cx(
                    "font-mono text-[13px] tabular-nums",
                    r.ret >= 0 ? "text-leaf" : "text-flesh",
                  )}
                >
                  {pct(r.ret)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-2 text-[13px] text-muted">None yet.</p>
      )}
    </div>
  );
}

function NewRun({
  b,
  seed,
  onStarted,
}: {
  b: Board;
  seed: { name: string; plan: string; rules?: Rules } | null;
  onStarted: (id: string) => void;
}) {
  const L = b.limits;
  const [name, setName] = useState(seed?.name ?? "");
  const [plan, setPlan] = useState(seed?.plan ?? "");
  const [replaceAsk, setReplaceAsk] = useState<string | null>(null);
  const [hours, setHours] = useState(String(L.hours[0]));
  const [rules, setRules] = useState<Rules>(
    seed?.rules ?? {
      perTrade: L.perTrade[1]!,
      scoreLine: L.scoreLine[1]!,
      premium: L.premium[1]!,
      stop: L.stop[1]!,
      universe: "all",
    },
  );
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const opt = (vals: number[], f: (v: number) => string) => vals.map((v) => ({ id: String(v), label: f(v) }));
  async function go() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/crashtest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, plan, hours: Number(hours), rules }),
      });
      const j = (await r.json()) as { id?: string; error?: string };
      if (j.id) onStarted(j.id);
      else setErr(j.error ?? "Could not start it.");
    } catch {
      setErr("No answer. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4 p-4">
      <div>
        <label htmlFor="ct-name" className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">
          Name
        </label>
        <input
          id="ct-name"
          value={name}
          maxLength={28}
          onChange={(e) => setName(e.target.value)}
          placeholder="My first plan"
          className="mt-1.5 h-10 w-full rounded-lg border border-line bg-bg px-3 text-[14px] text-text"
        />
      </div>
      <div>
        <div className="flex items-baseline justify-between">
          <label htmlFor="ct-plan" className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">
            Plan, in your words
          </label>
          <span className="font-mono text-[11.5px] text-muted">{`${plan.length}/${L.planChars}`}</span>
        </div>
        <textarea
          id="ct-plan"
          value={plan}
          maxLength={L.planChars}
          onChange={(e) => setPlan(e.target.value)}
          rows={5}
          placeholder="What to buy, how much, when to sell."
          className="mt-1.5 w-full rounded-lg border border-line bg-bg px-3 py-2 text-[14px] leading-relaxed text-text"
        />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono text-[11px] uppercase tracking-[0.1em] text-muted">Start from</span>
          {EXAMPLES.map((e) => (
            <button
              key={e.name}
              type="button"
              onClick={() => {
                // a template never silently replaces a plan the person wrote, and keeps a name they typed (2026-11-30)
                const own = plan.trim() !== "" && !EXAMPLES.some((x) => x.plan === plan);
                if (own && replaceAsk !== e.name) return setReplaceAsk(e.name);
                setReplaceAsk(null);
                if (!name.trim() || EXAMPLES.some((x) => x.name === name)) setName(e.name);
                setPlan(e.plan);
              }}
              className="rounded-md border border-line px-2 py-1 text-[12.5px] text-muted hover:text-text"
            >
              {e.name}
            </button>
          ))}
          {replaceAsk && <span className="w-full text-[12.5px] text-amber">{`Press ${replaceAsk} again to replace the plan you wrote.`}</span>}
        </div>
        {/* strategies with a record: plans anyone ran, ranked by how many runs and how they did (paper money, past runs) */}
        {(b.strategies?.length ?? 0) > 0 && (
          <div className="mt-3 rounded-lg border border-line">
            <p className="border-b border-line px-3 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-muted">Strategies with a record</p>
            <ul className="max-h-56 overflow-y-auto">
              {b.strategies!.map((x) => (
                <li key={x.plan} className="flex items-center gap-2 border-b border-line px-3 py-2 text-[12.5px] last:border-0">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-text" title={x.plan}>{x.name}</span>
                    <span className="block font-mono text-[11px] text-muted">{`${x.runs} run${x.runs === 1 ? "" : "s"} · ${x.wins} in profit · best ${(x.best * 100).toFixed(1)}%`}</span>
                  </span>
                  <span className={cx("font-mono text-[12.5px]", x.avg >= 0 ? "text-leaf" : "text-flesh")}>{`${x.avg >= 0 ? "+" : ""}${(x.avg * 100).toFixed(1)}%`}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const own = plan.trim() !== "" && plan !== x.plan && !EXAMPLES.some((e) => e.plan === plan);
                      if (own && replaceAsk !== x.name) return setReplaceAsk(x.name);
                      setReplaceAsk(null);
                      if (!name.trim() || EXAMPLES.some((e) => e.name === name)) setName(x.name.slice(0, 28));
                      setPlan(x.plan.slice(0, L.planChars));
                    }}
                    className="rounded-md border border-line px-2 py-0.5 text-[12px] text-muted hover:text-text"
                  >
                    Use
                  </button>
                </li>
              ))}
            </ul>
            <p className="px-3 py-1.5 text-[11px] text-muted">Average result per run, paper money on live pools. Past runs, not a forecast.</p>
          </div>
        )}
      </div>
      <div className="grid gap-3">
        {(
          [
            [
              "Market",
              <Seg
                key="u"
                label="Market"
                value={rules.universe}
                onChange={(v) => setRules({ ...rules, universe: v })}
                options={
                  [
                    { id: "all", label: "All" },
                    { id: "tokens", label: "Tokens" },
                    { id: "stocks", label: "Stocks" },
                  ] as const
                }
              />,
            ],
            [
              "Runs for",
              <Seg
                key="h"
                label="Runs for"
                value={hours}
                onChange={setHours}
                options={opt(L.hours, (v) => `${v}h`)}
              />,
            ],
            [
              "Biggest buy, of equity",
              <Seg
                key="s"
                label="Biggest buy"
                value={String(rules.perTrade)}
                onChange={(v) => setRules({ ...rules, perTrade: Number(v) })}
                options={opt(L.perTrade, (v) => `${Math.round(v * 100)}%`)}
              />,
            ],
            [
              "Score line for tokens",
              <Seg
                key="c"
                label="Score line"
                value={String(rules.scoreLine)}
                onChange={(v) => setRules({ ...rules, scoreLine: Number(v) })}
                options={opt(L.scoreLine, (v) => `${v}`)}
              />,
            ],
            [
              "Stock premium line",
              <Seg
                key="p"
                label="Premium line"
                value={String(rules.premium)}
                onChange={(v) => setRules({ ...rules, premium: Number(v) })}
                options={opt(L.premium, (v) => `${(v * 100).toFixed(0)}%`)}
              />,
            ],
            [
              "Stop the run at a loss of",
              <Seg
                key="x"
                label="Stop"
                value={String(rules.stop)}
                onChange={(v) => setRules({ ...rules, stop: Number(v) })}
                options={opt(L.stop, (v) => `${Math.round(v * 100)}%`)}
              />,
            ],
          ] as const
        ).map(([k, el]) => (
          <div key={k}>
            <p className="mb-1.5 font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">{k}</p>
            {el}
          </div>
        ))}
      </div>
      {err && <p className="text-[13px] text-flesh">{err}</p>}
      {!b.open && (
        <p className="text-[13px] text-muted">
          No model is open this minute. The button turns on when one is.
        </p>
      )}
      {b.signedIn ? (
        <button
          type="button"
          disabled={busy || !b.open || plan.trim().length < 20}
          onClick={() => void go()}
          className="h-11 w-full rounded-xl bg-leaf text-[14.5px] font-semibold text-[#0b0b0b] disabled:opacity-50"
        >
          {busy ? "Starting…" : `Start with ${L.start.toLocaleString("en-US")} paper USDG`}
        </button>
      ) : (
        <p className="rounded-lg border border-line px-3 py-2.5 text-[13.5px] text-muted">
          Connect and sign in with your wallet to start a run. It costs nothing. Watching is open to everyone.
        </p>
      )}
      <p className="text-[12.5px] leading-relaxed text-muted">{`Free, ${L.perWalletDay} runs a day per wallet. The agent decides every ${L.stepMin} minutes. ${L.strikes} refused actions freeze it. Paper money, real quotes: nothing is sent.`}</p>
    </div>
  );
}

export function CrashTest() {
  const [b, setB] = useState<Board | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [view, setView] = useState<RunView | null>(null);
  const [mode, setMode] = useState<"watch" | "new">("watch");
  const [seed, setSeed] = useState<{ name: string; plan: string; rules?: Rules } | null>(null);

  const [tick, setTick] = useState(0);
  const loadBoard = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    fetch("/api/crashtest", { cache: "no-store" })
      .then((r) => r.json() as Promise<Board>)
      .then((j) => {
        setB(j);
        setSel((s) => s ?? j.mine ?? j.running[0]?.id ?? j.recent[0]?.id ?? null);
        if (!j.running.length && !j.recent.length) setMode("new");
      })
      .catch(() => undefined);
  }, [tick]);
  useEffect(() => {
    const t = setInterval(loadBoard, 30_000);
    return () => clearInterval(t);
  }, [loadBoard]);
  useEffect(() => {
    if (!sel) return;
    let live = true;
    const get = () =>
      fetch(`/api/crashtest?id=${sel}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<RunView>) : null))
        .then((j) => live && setView(j))
        .catch(() => undefined);
    void get();
    const t = setInterval(get, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [sel]);

  const r = view?.run;
  const eq = r?.book.curve.at(-1)?.eq ?? b?.limits.start ?? 0;
  const start = b?.limits.start ?? 1000;
  const positions = useMemo(() => Object.values(r?.book.positions ?? {}), [r]);

  async function stop() {
    if (!r) return;
    await fetch(`/api/crashtest?id=${r.id}`, { method: "DELETE" }).catch(() => undefined);
    setSel(null);
    setTimeout(() => setSel(r.id), 50);
    void loadBoard();
  }

  if (!b)
    return (
      <Instrument code="AG-CT" title="Agent Run" busy>
        <Idle>Reading the runs</Idle>
      </Instrument>
    );
  return (
    <Workspace
      id="crash-test"
      panes={[
        {
          id: "runs",
          title: "Runs",
          zone: "left",
          node: (
            <Instrument
              code="AG-CT1"
              title="Runs"
              status={
                <Led
                  tone={b.open ? "on" : "off"}
                  live={b.open}
                  label={`${b.lanes.used}/${b.lanes.max} lanes`}
                />
              }
            >
              <div className="px-4 pt-3">
                <button
                  type="button"
                  onClick={() => setMode("new")}
                  className={cx(
                    "h-10 w-full rounded-xl border text-[14px] font-semibold",
                    mode === "new" ? "border-leaf text-leaf" : "border-line text-text hover:border-leaf",
                  )}
                >
                  New Agent Run
                </button>
              </div>
              <RunList
                title="Running now"
                rows={b.running}
                sel={mode === "watch" ? sel : null}
                onPick={(id) => {
                  setSel(id);
                  setMode("watch");
                }}
              />
              {/* Agent Run results board (roadmap): finished runs ranked by their result; each opens with its plan and every decision */}
              {/* roadmap "Agent league": this week's runs, live and finished, ranked by result; each opens with every decision */}
              <RunList
                title="League this week · live and finished, best first"
                rows={((all) => { const week = all.reduce((m, x) => Math.max(m, x.created), 0) - 7 * 86_400_000; return all.filter((x) => x.steps > 0 && x.created >= week).sort((x, y) => y.ret - x.ret).slice(0, 10); })([...b.running, ...b.recent])}
                sel={mode === "watch" ? sel : null}
                onPick={(id) => {
                  setSel(id);
                  setMode("watch");
                }}
              />
              <RunList
                title="Finished"
                rows={b.recent.slice(0, 20)}
                sel={mode === "watch" ? sel : null}
                onPick={(id) => {
                  setSel(id);
                  setMode("watch");
                }}
              />
              <div className="h-3" />
            </Instrument>
          ),
        },
        {
          id: "run",
          title: "Run",
          zone: "center",
          node: (
            <Instrument
              code="AG-CT2"
              title={r ? r.name : "A run"}
              status={
                r && (
                  <>
                    <Led
                      tone={STATUS[r.status].tone}
                      live={r.status === "running"}
                      label={STATUS[r.status].label}
                    />
                    {r.status === "running" && (
                      <span className="font-mono text-[12px] text-muted">{left(r.ends)}</span>
                    )}
                  </>
                )
              }
            >
              {r ? (
                <>
                  <div className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
                    <Readout label="Equity, USDG" value={usd(eq)} />
                    <Readout label="Result" value={pct(eq / start - 1)} tone={eq >= start ? "good" : "bad"} />
                    <Readout
                      label="Trades"
                      value={String(r.book.trades)}
                      sub={`${r.steps} step${r.steps === 1 ? "" : "s"}`}
                    />
                    <Readout
                      label="Strikes"
                      value={`${r.book.strikes}/${b.limits.strikes}`}
                      tone={r.book.strikes ? "bad" : undefined}
                      sub={`${r.book.refused} refused`}
                    />
                  </div>
                  <div className="px-4 pt-3">
                    <Curve pts={r.book.curve} start={start} />
                  </div>
                  <div className="px-4 pb-4">
                    <p className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">{`Holding · cash ${usd(r.book.cash)} USDG`}</p>
                    {positions.length ? (
                      <table className="mt-2 w-full text-[13.5px]">
                        <thead>
                          <tr className="text-left font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">
                            <th className="py-1 font-normal">Token</th>
                            <th className="py-1 text-right font-normal">Cost, USDG</th>
                          </tr>
                        </thead>
                        <tbody>
                          {positions.map((p) => (
                            <tr key={p.token} className="border-t border-line">
                              <td className="py-1.5">
                                {p.symbol}
                                {p.stock && (
                                  <span className="ml-2 font-mono text-[11px] text-muted">STOCK</span>
                                )}
                              </td>
                              <td className="py-1.5 text-right font-mono tabular-nums">{usd(p.cost)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <p className="mt-2 text-[13px] text-muted">All in cash.</p>
                    )}
                  </div>
                </>
              ) : (
                <Idle>Pick a run on the left, or start one</Idle>
              )}
            </Instrument>
          ),
        },
        {
          id: "plan",
          title: "Plan and rules",
          zone: "right",
          node: (
            <Instrument code="AG-CT3" title={mode === "new" ? "New Agent Run" : "Plan and rules"}>
              {mode === "new" ? (
                <NewRun
                  key={seed ? `${seed.name}:${seed.plan.length}` : "blank"}
                  b={b}
                  seed={seed}
                  onStarted={(id) => {
                    setMode("watch");
                    setSel(id);
                    void loadBoard();
                  }}
                />
              ) : r ? (
                <div className="space-y-4 p-4">
                  <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-text">{r.plan}</p>
                  <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line text-[13px]">
                    {[
                      [
                        "Market",
                        r.rules.universe === "all"
                          ? "Tokens and stocks"
                          : r.rules.universe === "tokens"
                            ? "Tokens"
                            : "Stocks",
                      ],
                      ["Biggest buy", `${Math.round(r.rules.perTrade * 100)}% of equity`],
                      ["Score line", `${r.rules.scoreLine} of 90`],
                      ["Stock premium", `under ${(r.rules.premium * 100).toFixed(0)}%`],
                      ["Stop at", `−${Math.round(r.rules.stop * 100)}%`],
                      ["Decided by", r.model ? "AI model" : "—"],
                    ].map(([k, v]) => (
                      <div key={k} className="bg-bg px-3 py-2">
                        <dt className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{k}</dt>
                        <dd className="mt-0.5 truncate text-text">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSeed({ name: `${r.name} (copy)`.slice(0, 28), plan: r.plan, rules: r.rules });
                        setMode("new");
                      }}
                      className="h-10 flex-1 rounded-xl border border-line text-[13.5px] text-text hover:border-leaf"
                    >
                      Try this plan
                    </button>
                    {view?.mine && r.status === "running" && (
                      <button
                        type="button"
                        onClick={() => void stop()}
                        className="h-10 flex-1 rounded-xl border border-flesh/60 text-[13.5px] text-flesh"
                      >
                        Stop it
                      </button>
                    )}
                  </div>
                  <p className="break-all font-mono text-[11.5px] text-muted">{`Log head ${r.head.slice(0, 16)}…`}</p>
                </div>
              ) : (
                <Idle>No run picked</Idle>
              )}
            </Instrument>
          ),
        },
        {
          id: "league",
          title: "Paper league",
          zone: "bottom",
          node: (
            <PaperLeague
              onUse={(name, plan) => {
                setSeed({ name: name.slice(0, 28), plan: plan.slice(0, b.limits.planChars) });
                setMode("new");
              }}
            />
          ),
        },
        {
          id: "log",
          title: "Decision log",
          zone: "bottom",
          node: (
            <Instrument
              code="AG-CT4"
              title="Decision log"
              foot={
                <span>
                  Each line carries the hash of the one before it, so a line cannot be changed or removed
                  without breaking every hash after it.
                </span>
              }
            >
              {view?.events.length ? (
                <ol className="max-h-[420px] overflow-y-auto">
                  {view.events.map((e) => (
                    <li
                      key={e.seq}
                      className="grid grid-cols-[52px_74px_minmax(0,1fr)_84px] items-baseline gap-3 border-t border-line px-4 py-2 first:border-t-0"
                    >
                      <span className="font-mono text-[12px] text-muted">{hhmm(e.at)}</span>
                      <span
                        className={cx("font-mono text-[11.5px] uppercase tracking-[0.08em]", KIND[e.kind])}
                      >
                        {e.kind}
                      </span>
                      <span
                        className={cx("text-[13.5px]", e.kind === "refused" ? "text-flesh" : "text-text")}
                      >
                        {e.text}
                      </span>
                      <span className="text-right font-mono text-[11px] text-muted">
                        {e.hash.slice(0, 8)}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <Idle className="min-h-32">The log fills as the agent decides</Idle>
              )}
            </Instrument>
          ),
        },
        // a finished run of your own: its rules as a mandate's caps, and the agents to hire with them (2026-11-30)
        ...(view && view.mine && view.run.status !== "running"
          ? [
              {
                id: "live",
                title: "Run it with real money · soon",
                zone: "bottom" as const,
                node: (
                  <Instrument code="AG-CT5" title="Run it with real money · soon">
                    <AgentGoLive
                      name={view.run.name}
                      rules={view.run.rules}
                      events={view.events as { at: number; kind: string; data?: Record<string, unknown> }[]}
                      ret={view.run.book.curve.length ? (view.run.book.curve[view.run.book.curve.length - 1]!.eq / 1000) - 1 : null}
                    />
                  </Instrument>
                ),
              },
            ]
          : []),
      ]}
    />
  );
}
