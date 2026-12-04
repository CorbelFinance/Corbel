"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Idle, Instrument, Led, Seg, short } from "./kit";
import { useSession } from "./session";
import { SignInRow, useLinked } from "./wallet";
import { setWatch, useWatch } from "./WatchButton";
import { WatchAlerts } from "./WatchAlerts";

type Live = { verdict?: { pass: number; warn: number; fail: number }; price?: number | null; eth?: string; usdg?: string; err?: boolean };

type Item = { kind: "token" | "address"; value: string; label: string; added: number };
const KINDS = [
  { id: "token", label: "Token" },
  { id: "address", label: "Address" },
] as const;

/** Account → Dashboard: who is signed in, and their watchlist. Sign-in is one wallet message, never a transaction. */
export function AccountPanel() {
  const { linked } = useLinked();
  const auth = useSession();
  const items = useWatch() as Item[] | null;
  const setItems = setWatch;
  const [live, setLive] = useState<Record<string, Live>>({});
  const [kind, setKind] = useState<"token" | "address">("token");
  const [value, setValue] = useState("");
  const [label, setLabel] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // live readings for each saved item, one after another (the API is rate-limited per visitor)
  useEffect(() => {
    if (!items?.length) return;
    let alive = true;
    const todo = items.filter((it) => !live[it.value]);
    const one = async (it: Item) => {
      const v: Live = {};
      try {
        if (it.kind === "token") {
          // over the per-visitor limit: wait what the server asks, once (2026-11-30: part of the board got 429)
          let tr = await fetch(`/api/token?q=${it.value}&auto=1`);
          if (tr.status === 429) {
            await new Promise((ok) => setTimeout(ok, Math.min(10, Number(tr.headers.get("retry-after")) || 3) * 1000));
            tr = await fetch(`/api/token?q=${it.value}&auto=1`);
          }
          if (tr.ok) {
            const j = (await tr.json()) as { checks?: { result: string }[] };
            const c = j.checks ?? [];
            v.verdict = { pass: c.filter((x) => x.result === "pass").length, warn: c.filter((x) => x.result === "warn").length, fail: c.filter((x) => x.result === "fail").length };
          }
          const q = await fetch(`/api/quote?from=${it.value}&to=USDG&amount=1`);
          if (q.ok) {
            const j = (await q.json()) as { best: number | null; routes: { amountOut: string | null }[] };
            v.price = j.best !== null && j.routes[j.best]?.amountOut ? Number(j.routes[j.best]!.amountOut) / 1e6 : null;
          }
        } else {
          const wr = await fetch(`/api/wallet?address=${it.value}`);
          if (wr.ok) {
            const j = (await wr.json()) as { balances?: { symbol: string; value: string }[] };
            v.eth = j.balances?.find((b) => b.symbol === "ETH")?.value;
            v.usdg = j.balances?.find((b) => b.symbol === "USDG")?.value;
          }
        }
      } catch {
        v.err = true;
      }
      if (alive) setLive((m) => ({ ...m, [it.value]: v }));
    };
    void (async () => {
      for (const it of todo) {
        if (!alive) break;
        await one(it);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only new items need a reading
  }, [items]);

  const add = async () => {
    setErr(null);
    // an empty field is said at once, never sent (2026-11-30: a silent 400)
    if (!value.trim()) return setErr(kind === "address" ? "Paste a wallet address first." : "Paste a token address first.");
    const r = await fetch("/api/account/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, value: value.trim(), label }) });
    const j = (await r.json()) as { items?: Item[]; error?: string };
    if (!r.ok) return setErr(j.error ?? "Could not add it.");
    setItems(j.items ?? []);
    setValue("");
    setLabel("");
  };
  const remove = async (v: string) => {
    const r = await fetch(`/api/account/watch?value=${v}`, { method: "DELETE" });
    if (r.ok) setItems(((await r.json()) as { items: Item[] }).items);
    else setItems(items);
  };

  const signedIn = !!auth.address;

  // roadmap "A board from one sentence": say what to watch, see the plan, add it; every add can be undone
  const [say, setSay] = useState("");
  const [plan, setPlan] = useState<{ kind: "token" | "address"; value: string; label: string; why: string }[] | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [skipped, setSkipped] = useState<{ ticker: string; why: string }[]>([]);
  const [lastAdded, setLastAdded] = useState<string[]>([]);
  const makePlan = async () => {
    if (say.trim().length < 4) return setErr("Write what you want to watch, in a few words.");
    setErr(null);
    setPlanBusy(true);
    try {
      const r = await fetch("/api/account/board-plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sentence: say }) });
      const j = (await r.json().catch(() => ({}))) as { items?: { kind: "token" | "address"; value: string; label: string; why: string }[]; skipped?: { ticker: string; why: string }[]; error?: string };
      if (!r.ok || !j.items) return setErr(j.error ?? "The planner did not answer.");
      setPlan(j.items.filter((x) => !(items ?? []).some((i) => i.value.toLowerCase() === x.value)));
      setSkipped(j.skipped ?? []);
    } catch {
      setErr("The planner did not answer. Try again in a minute.");
    } finally {
      setPlanBusy(false);
    }
  };
  const addPlan = async () => {
    if (!plan?.length) return;
    const done: string[] = [];
    let last: Item[] | null = null;
    for (const x of plan) {
      const r = await fetch("/api/account/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: x.kind, value: x.value, label: x.label }) });
      if (r.ok) {
        done.push(x.value);
        last = ((await r.json().catch(() => ({}))) as { items?: Item[] }).items ?? last;
      }
    }
    if (last) setItems(last);
    setLastAdded(done);
    setPlan(null);
    setSay("");
  };
  const undoPlan = async () => {
    for (const v of lastAdded) await fetch(`/api/account/watch?value=${v}`, { method: "DELETE" });
    const r = await fetch("/api/account/watch", { cache: "no-store" });
    if (r.ok) setItems(((await r.json()) as { items: Item[] }).items);
    setLastAdded([]);
  };

  // before any wallet is linked the cabinet above already asks for one: this list has nothing to add yet
  if (auth.ready && !signedIn && !linked) return null;
  return (
    <Instrument
      code="A-00"
      tone="moss"
      title="Saved tokens and wallets"
      status={<Led tone={signedIn ? "on" : "off"} live={signedIn} label={signedIn ? `Signed in · ${short(auth.address!)}` : linked?.via === "wallet" ? `Connected · ${short(linked.address)} · sign once to open` : "No wallet connected"} />}
      foot={<span>Sign-in proves you hold the address: one message, no gas, nothing moves. Only the address and your list are stored.</span>}
    >
      {!auth.ready ? (
        <Idle className="min-h-24">Checking the session…</Idle>
      ) : !signedIn ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4">
          <p className="min-w-0 flex-1 text-[13.5px] text-muted">
            <span className="text-text">Save tokens and wallets to follow them on any device.</span> Sign in with one wallet message: no gas, nothing moves.
          </p>
          {linked?.via === "wallet" ? <SignInRow address={linked.address} rdns={linked.rdns} /> : <span className="font-mono text-[12px] text-muted">Link a wallet at the top right to sign in</span>}
        </div>
      ) : (
        <div>
          <form
            className="grid gap-3 border-b border-line p-4 sm:grid-cols-[auto_1fr_12rem_auto] sm:items-center"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <Seg label="What to watch" value={kind} options={KINDS} onChange={setKind} />
            <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="0x… contract or wallet" spellCheck={false} autoComplete="off" aria-label="Address to watch" className="h-10 border border-line bg-bg px-3 font-mono text-xs text-text placeholder:text-muted focus:border-ui/60 focus:outline-none" />
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional)" maxLength={40} aria-label="Label" className="h-10 border border-line bg-bg px-3 text-sm text-text placeholder:text-muted focus:border-ui/60 focus:outline-none" />
            <button type="submit" className="ibtn h-10 px-5">
              Add
            </button>
          </form>
          <form
            className="flex flex-wrap items-center gap-2 border-b border-line p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void makePlan();
            }}
          >
            <input value={say} onChange={(e) => setSay(e.target.value)} maxLength={300} placeholder="Or say it: the three busiest stock tokens, CORBEL and my wallet" aria-label="Describe your board" className="h-10 min-w-0 flex-1 border border-line bg-bg px-3 text-sm text-text" />
            <button type="submit" disabled={planBusy} className="ibtn h-10 px-5 disabled:opacity-60">
              {planBusy ? "Planning…" : "Plan my board"}
            </button>
          </form>
          {plan && (
            <div className="border-b border-line p-4">
              {skipped.map((x) => (
                <p key={x.ticker} className="mb-2 text-[13px] text-amber">{`Left out ${x.ticker}: ${x.why}.`}</p>
              ))}
              {plan.length === 0 ? (
                <p className="text-[13.5px] text-muted">Nothing new to add for that sentence: try naming tokens, stock tickers or a wallet.</p>
              ) : (
                <>
                  <ul className="space-y-1.5">
                    {plan.map((x) => (
                      <li key={x.value} className="flex flex-wrap items-baseline gap-2 text-[13.5px]">
                        <span className="font-mono text-leaf">{x.kind === "address" ? "wallet" : "token"}</span>
                        <span className="text-text">{x.label}</span>
                        <span className="font-mono text-[12px] text-muted">{short(x.value)}</span>
                        <span className="text-[12.5px] text-muted">{x.why}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => void addPlan()} className="ibtn h-9 px-4">{`Add ${plan.length} to my board`}</button>
                    <button type="button" onClick={() => setPlan(null)} className="h-9 border border-line px-4 text-[13px] text-muted hover:text-text">Cancel</button>
                  </div>
                </>
              )}
            </div>
          )}
          {lastAdded.length > 0 && (
            <p className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px] text-muted">
              {`Added ${lastAdded.length} from your sentence.`}
              <button type="button" onClick={() => void undoPlan()} className="font-mono text-[12.5px] text-leaf hover:underline">Undo</button>
            </p>
          )}
          {err && <p className="border-b border-line bg-flesh-deep/50 px-4 py-2.5 text-sm text-text">{err}</p>}
          {items === null ? (
            <Idle className="min-h-24">Loading your list…</Idle>
          ) : items.length === 0 ? (
            <Idle className="min-h-24">Nothing saved yet. Add a token to check it later, or a wallet to follow.</Idle>
          ) : (
            <ul className="divide-y divide-line">
              {items.map((it) => (
                <li key={it.value} className="irow grid grid-cols-[4.5rem_1fr_auto_auto] items-center gap-3 px-4 py-3 text-sm sm:grid-cols-[4.5rem_1fr_13rem_auto_auto]">
                  <span className={cx("font-medium text-[12px] uppercase tracking-[0.08em]", it.kind === "token" ? "text-leaf" : "text-text")}>{it.kind}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-text">{it.label || short(it.value)}</span>
                    <span className="block font-mono text-[12px] text-muted">{it.value}</span>
                  </span>
                  <span className="col-span-4 col-start-2 text-[12px] tabular-nums sm:col-span-1 sm:col-start-auto">
                    {(() => {
                      const l = live[it.value];
                      if (!l) return <span className="text-muted">reading…</span>;
                      if (l.err) return <span className="text-muted">no answer</span>;
                      if (it.kind === "address") return <span className="text-text">ETH {Number(l.eth ?? 0).toLocaleString("en", { maximumFractionDigits: 4 })} · USDG {Number(l.usdg ?? 0).toLocaleString("en", { maximumFractionDigits: 2 })}</span>;
                      return (
                        <span className="flex flex-wrap items-center gap-x-3">
                          {l.verdict && (
                            <span>
                              <span className="text-leaf">✓{l.verdict.pass}</span> <span className="text-text">▲{l.verdict.warn}</span> <span className={l.verdict.fail ? "text-flesh" : "text-muted"}>✕{l.verdict.fail}</span>
                            </span>
                          )}
                          <span className="text-text">{l.price != null ? `${l.price.toLocaleString("en", { maximumSignificantDigits: 6 })} USDG` : "no route"}</span>
                        </span>
                      );
                    })()}
                  </span>
                  <Link href={it.kind === "token" ? `/app/trust/check?q=${it.value}` : `/app/portfolio?address=${it.value}`} className="font-medium text-[12px] uppercase tracking-[0.08em] text-ui underline decoration-ui/30 underline-offset-4 hover:decoration-ui">
                    {it.kind === "token" ? "Check →" : "Open →"}
                  </Link>
                  <button type="button" onClick={() => void remove(it.value)} className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted hover:text-flesh" aria-label={`Remove ${it.label || it.value}`}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <WatchAlerts />
          <div className="flex items-center justify-between border-t border-line px-4 py-3">
            <span className="font-medium text-[12px] uppercase tracking-[0.08em] text-muted">{items ? `${items.length} / 50 saved` : ""}</span>
            <button type="button" className="ibtn-ghost h-8" onClick={() => void auth.signOut()}>
              Sign out
            </button>
          </div>
        </div>
      )}
    </Instrument>
  );
}
