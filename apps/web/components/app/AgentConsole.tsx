"use client";

/**
 * Agents · Console. One mandate on mainnet as a workspace: the mandates on the left (the demo one, yours when signed in,
 * any address pasted), every decision the contract made in the centre with its reason and transaction, and on the right
 * the state (bond, strikes, end, score line) and one budget envelope per token: per trade, today against the daily cap,
 * all time against the lifetime cap. Read from the chain through /api/agents/console; nothing is signed here.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Idle, Instrument, Led, Meter, short } from "./kit";
import { useSession } from "./session";
import { Workspace } from "./Workspace";
import { MANDATES_ELY, MANDATES_V5 } from "@/lib/predict";
import { readNet } from "./useNet";

type Ev = {
  kind: "trade" | "refused" | "frozen" | "bond" | "rule" | "score" | "withdraw";
  text: string;
  block: string;
  at: number | null;
  tx: string;
};
type Env = {
  token: string;
  symbol: string;
  open: boolean;
  perTrade: number;
  perDay: number;
  today: number;
  maxTotal: number | null;
  spentTotal: number;
};
type View = {
  block: string;
  mandate: string;
  owner: string;
  agent: string;
  frozen: boolean;
  strikes: number;
  bond: { amount: number; symbol: string };
  endsAt: number | null;
  minScore: number | null;
  rules: {
    maxSlippageBps: number;
    hourFrom: number;
    hourTo: number;
    weekdaysOnly: boolean;
    cooldown: number;
    minBond: number;
    slashBps: number;
    strikesToFreeze: number;
  };
  envelopes: Env[];
  counts: { trades: number; refused: number };
  events: Ev[];
  error?: string;
};
type Mine = { mandates: { mandate: string; agent: string }[] };

/** Transactions open on the explorer of the network the console reads. */
const txBase = () => (typeof document !== "undefined" && readNet() === "elysium" ? "https://elysium.kinetiq.xyz/explorer/tx/" : "https://robinhoodchain.blockscout.com/tx/");
const KIND: Record<Ev["kind"], { label: string; cls: string }> = {
  trade: { label: "Traded", cls: "text-leaf" },
  refused: { label: "Refused", cls: "text-flesh" },
  frozen: { label: "Frozen", cls: "text-flesh" },
  bond: { label: "Bond", cls: "text-text" },
  rule: { label: "Rule", cls: "text-muted" },
  score: { label: "Score", cls: "text-muted" },
  withdraw: { label: "Withdraw", cls: "text-text" },
};
const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v < 1 ? 4 : 2 });
const when = (t: number | null) =>
  t ? new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ") : "—";

function Envelope({ e }: { e: Env }) {
  const day = e.perDay ? e.today / e.perDay : 0;
  const all = e.maxTotal ? e.spentTotal / e.maxTotal : null;
  return (
    <div className="border-t border-line px-4 py-3 first:border-t-0">
      <div className="flex items-baseline justify-between">
        <span className="text-[14px] font-semibold text-text">{e.symbol}</span>
        <span
          className={cx(
            "font-mono text-[11.5px] uppercase tracking-[0.08em]",
            e.open ? "text-leaf" : "text-muted",
          )}
        >
          {e.open ? "Open" : "Closed"}
        </span>
      </div>
      <p className="mt-1 font-mono text-[12px] text-muted">{e.perTrade === null ? "No cap per trade" : `${n(e.perTrade)} a trade`}</p>
      <div className="mt-2">
        <div className="flex justify-between font-mono text-[12px]">
          <span className="text-muted">Today</span>
          <span className="text-text">{e.perDay === null ? `${n(e.today)} · no daily cap` : `${n(e.today)} / ${n(e.perDay)}`}</span>
        </div>
        <Meter
          value={day}
          cells={24}
          tone={day > 0.9 ? "bad" : day > 0.6 ? "mid" : "good"}
          label={`${e.symbol} spent today against the daily cap`}
        />
      </div>
      {all !== null && (
        <div className="mt-2">
          <div className="flex justify-between font-mono text-[12px]">
            <span className="text-muted">All time</span>
            <span className="text-text">{`${n(e.spentTotal)} / ${n(e.maxTotal!)}`}</span>
          </div>
          <Meter
            value={all}
            cells={24}
            tone={all > 0.9 ? "bad" : all > 0.6 ? "mid" : "good"}
            label={`${e.symbol} spent in all against the lifetime cap`}
          />
        </div>
      )}
    </div>
  );
}

export function AgentConsole() {
  const auth = useSession();
  // the demo mandate of the network chosen in the header, read after hydration (the server does not know the cookie's
  // choice for this render, so reading it during render broke hydration)
  const [DEMO, setDemo] = useState<string>("");
  const [sel, setSel] = useState<string>("");
  useEffect(() => {
    void Promise.resolve().then(() => {
      const d = readNet() === "elysium" ? MANDATES_ELY.mandate : MANDATES_V5.mandate;
      setDemo(d);
      setSel((s) => s || d);
    });
  }, []);
  const [paste, setPaste] = useState("");
  const [mine, setMine] = useState<string[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(true);
  const [filter, setFilter] = useState<"all" | "trade" | "refused">("all");

  useEffect(() => {
    if (!auth.address) return;
    fetch(`/api/agents/console?owner=${auth.address}`)
      .then((r) => r.json() as Promise<Mine>)
      .then((j) => setMine((j.mandates ?? []).map((x) => x.mandate)))
      .catch(() => undefined);
  }, [auth.address]);

  useEffect(() => {
    if (!sel) return;
    let live = true;
    const get = () =>
      fetch(`/api/agents/console?m=${sel}`)
        .then((r) => r.json() as Promise<View>)
        .then((j) => {
          if (!live) return;
          setView(j);
          setBusy(false);
        })
        .catch(() => live && setBusy(false));
    void Promise.resolve().then(() => live && setBusy(true));
    void get();
    const t = setInterval(get, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [sel]);

  const list = [
    ...(DEMO ? [{ id: DEMO, label: "Demo mandate" }] : []),
    ...mine
      .filter((m) => m.toLowerCase() !== DEMO.toLowerCase())
      .map((m) => ({ id: m, label: `Yours · ${short(m)}` })),
  ];
  const ok = view && !view.error;
  const events = ok
    ? view.events.filter(
        (e) => filter === "all" || e.kind === filter || (filter === "refused" && e.kind === "frozen"),
      )
    : [];

  return (
    <Workspace
      id="agent-console"
      panes={[
        {
          id: "mandates",
          title: "Mandates",
          zone: "left",
          node: (
            <Instrument code="AG-C1" title="Mandates">
              <ul className="py-1">
                {list.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      aria-pressed={sel.toLowerCase() === m.id.toLowerCase()}
                      onClick={() => setSel(m.id)}
                      className={cx(
                        "block w-full border-l-2 px-4 py-2.5 text-left",
                        sel.toLowerCase() === m.id.toLowerCase()
                          ? "border-leaf bg-leaf/5"
                          : "border-transparent hover:bg-white/[0.03]",
                      )}
                    >
                      <span className="block text-[13.5px] text-text">{m.label}</span>
                      <span className="block font-mono text-[11.5px] text-muted">{short(m.id)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (/^0x[0-9a-fA-F]{40}$/.test(paste.trim())) {
                    setSel(paste.trim());
                    setPaste("");
                  }
                }}
                className="border-t border-line p-3"
              >
                <label
                  htmlFor="mc-paste"
                  className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted"
                >
                  Any mandate
                </label>
                <input
                  id="mc-paste"
                  value={paste}
                  onChange={(e) => setPaste(e.target.value)}
                  placeholder="0x…"
                  spellCheck={false}
                  className="mt-1.5 h-9 w-full rounded-lg border border-line bg-bg px-2.5 font-mono text-[12.5px] text-text"
                />
              </form>
              {!auth.address && (
                <p className="border-t border-line px-4 py-3 text-[12.5px] text-muted">
                  Sign in to see the mandates you own here.
                </p>
              )}
            </Instrument>
          ),
        },
        {
          id: "decisions",
          title: "Decisions",
          zone: "center",
          node: (
            <Instrument
              code="AG-C2"
              title="Decisions"
              busy={busy}
              status={
                ok && (
                  <span className="font-mono text-[12px] text-muted">{`${view.counts.trades} traded · ${view.counts.refused} refused · block ${Number(view.block).toLocaleString("en-US")}`}</span>
                )
              }
              foot={
                <span>
                  Every line is an event the contract wrote on chain. Open the transaction to check it.
                </span>
              }
            >
              <div className="flex gap-1 border-b border-line px-4 py-2">
                {(["all", "trade", "refused"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={cx(
                      "rounded-md px-2.5 py-1 text-[12.5px]",
                      filter === f ? "bg-white/[0.07] text-text" : "text-muted hover:text-text",
                    )}
                  >
                    {f === "all" ? "Everything" : f === "trade" ? "Trades" : "Refusals"}
                  </button>
                ))}
              </div>
              {view?.error ? (
                <Idle>{view.error}</Idle>
              ) : events.length ? (
                <ol className="max-h-[560px] overflow-y-auto">
                  {events.map((e) => (
                    <li
                      key={`${e.tx}-${e.text}`}
                      className="grid grid-cols-[92px_78px_minmax(0,1fr)_64px] items-baseline gap-3 border-t border-line px-4 py-2 first:border-t-0"
                    >
                      <span className="font-mono text-[12px] text-muted">{when(e.at)}</span>
                      <span
                        className={cx(
                          "font-mono text-[11.5px] uppercase tracking-[0.08em]",
                          KIND[e.kind].cls,
                        )}
                      >
                        {KIND[e.kind].label}
                      </span>
                      <span
                        className={cx(
                          "text-[13.5px]",
                          e.kind === "refused" || e.kind === "frozen" ? "text-flesh" : "text-text",
                        )}
                      >
                        {e.text}
                      </span>
                      <a
                        href={txBase() + e.tx}
                        target="_blank"
                        rel="noreferrer"
                        className="text-right font-mono text-[11.5px] text-muted underline-offset-2 hover:text-text hover:underline"
                      >
                        {e.tx.slice(0, 8)}
                      </a>
                    </li>
                  ))}
                </ol>
              ) : (
                <Idle>{busy ? "Reading the mandate from the chain" : "No decisions yet"}</Idle>
              )}
            </Instrument>
          ),
        },
        {
          id: "state",
          title: "State",
          zone: "right",
          node: (
            <Instrument
              code="AG-C3"
              title="State"
              status={
                ok && (
                  <Led
                    tone={view.frozen ? "bad" : "on"}
                    live={!view.frozen}
                    label={view.frozen ? "Frozen" : "Active"}
                  />
                )
              }
            >
              {ok ? (
                <dl className="grid grid-cols-2 gap-px bg-line text-[13px]">
                  {[
                    ["Agent", short(view.agent)],
                    ["Owner", short(view.owner)],
                    ["Bond", `${n(view.bond.amount)} ${view.bond.symbol}`],
                    ["Strikes", `${view.strikes} / ${view.rules.strikesToFreeze}`],
                    ["Each strike costs", `${(view.rules.slashBps / 100).toFixed(0)}% of bond`],
                    ["Price rule", `${(view.rules.maxSlippageBps / 100).toFixed(1)}% worst`],
                    ["Score line", view.minScore ? `${view.minScore} or more` : "Off"],
                    [
                      "Ends",
                      view.endsAt ? new Date(view.endsAt * 1000).toISOString().slice(0, 10) : "No end",
                    ],
                  ].map(([k, v]) => (
                    <div key={k} className="bg-bg px-3 py-2">
                      <dt className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{k}</dt>
                      <dd
                        className={cx(
                          "mt-0.5 truncate",
                          k === "Strikes" && view.strikes ? "text-flesh" : "text-text",
                        )}
                      >
                        {v}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <Idle className="min-h-32">{busy ? "Reading" : "—"}</Idle>
              )}
            </Instrument>
          ),
        },
        {
          id: "envelopes",
          title: "Budget envelopes",
          zone: "right",
          node: (
            <Instrument
              code="AG-C4"
              title="Budget envelopes"
              foot={<span>One envelope per token. The contract refuses a trade over any of them.</span>}
            >
              {ok && view.envelopes.length ? (
                view.envelopes.map((e) => <Envelope key={e.token} e={e} />)
              ) : (
                <Idle className="min-h-32">{busy ? "Reading" : "No envelopes set"}</Idle>
              )}
            </Instrument>
          ),
        },
      ]}
    />
  );
}
