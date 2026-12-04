"use client";

/**
 * Trade · Big swaps. The largest single swaps of the last day in the tokens Corbel reads swap by swap
 * (/api/whales). Three views that each answer one question:
 *  Tape     - what just happened: the newest big swaps, one row each, size drawn as a bar, the new ones flash in;
 *  Tokens   - where the big money went: net flow per token, buys pushing right, sells left, from one centre line;
 *  Wallets  - who moved it: the signers behind the swaps (not the router the pool paid), ranked by volume.
 * Each swap carries what the price did 1 hour after it (from later swaps of the same token) and labels for its wallet
 * read from the day's swaps: fresh wallet, repeat whale, flipped (bought and sold the same token), via a contract.
 * The list refreshes every 8 seconds while the tab is visible; a clear empty state says what is being read when nothing has come in yet.
 */
import { useNet } from "./useNet";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "@corbel/ui";
import { Bay, CountUp, SubTabs } from "./Bay";
import { short } from "./kit";
import { TokenAvatar } from "./TokenAvatar";

type Row = { token: string; symbol: string; t: number; side: "buy" | "sell"; usd: number; amount: number; price: number; who: string; tx: string; signer?: boolean; after5?: number | null; after60?: number | null; tags?: string[]; day?: { n: number; b: number; s: number } | null };
const TAG_TIP: Record<string, string> = {
  "fresh wallet": "Fewer than 10 transactions before this swap",
  "repeat whale": "3 or more swaps of $500+ in the last day",
  flipped: "Bought and sold this token within the last day",
  "via a contract": "The signer is not read yet: this is the address the pool paid",
  "bot-like": "40 or more swaps of $500+ in the last day, both ways: a trading bot or a router, not market flow",
  "wash-like": "Bought and sold the same token at least twice each in this list, in amounts within 15% of each other: volume that may be traded with itself",
};
/**
 * Wash-trade flag (roadmap): a wallet and token pair with at least two buys and two sells in the list whose totals sit
 * within 15% of each other. Volume that goes round in a circle, not a view on the token. A mark, not a verdict.
 */
function washPairs(rows: Row[]) {
  const m = new Map<string, { b: number; s: number; nb: number; ns: number }>();
  for (const r of rows) {
    const k = `${r.who.toLowerCase()}|${r.token.toLowerCase()}`;
    const x = m.get(k) ?? { b: 0, s: 0, nb: 0, ns: 0 };
    if (r.side === "buy") (x.b += r.usd), x.nb++;
    else (x.s += r.usd), x.ns++;
    m.set(k, x);
  }
  return new Set([...m.entries()].filter(([, x]) => x.nb >= 2 && x.ns >= 2 && Math.abs(x.b - x.s) / Math.max(x.b, x.s) <= 0.15).map(([k]) => k));
}
const movePct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100) < 0.05 ? "0.0" : Math.abs(v * 100).toFixed(1)}%`;
type Res = { rows: Row[]; tokens: number; since: number | null; kept?: number; botsHidden?: number };
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const ago = (s: number, now: number) => {
  const d = Math.max(0, now - s);
  return d < 60 ? "now" : d < 3600 ? `${Math.round(d / 60)}m` : `${(d / 3600).toFixed(1)}h`;
};
const MINS = [
  { id: "1000", label: "$1K+" },
  { id: "5000", label: "$5K+" },
  { id: "25000", label: "$25K+" },
] as const;
const VIEWS = [
  { id: "tape", label: "Tape" },
  { id: "tokens", label: "Tokens" },
  { id: "wallets", label: "Wallets" },
  { id: "followed", label: "Followed" },
] as const;
/** wallets the visitor follows, kept in this browser only */
const FOLLOW_KEY = "corbel.follow";
const readFollow = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(FOLLOW_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : [];
  } catch {
    return [];
  }
};
function Star({ on, who, toggle }: { on: boolean; who: string; toggle: (w: string) => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={on ? `Stop following ${who}` : `Follow ${who}`} title={on ? "Following: its big swaps show under Followed" : "Follow this wallet"} onClick={(e) => (e.preventDefault(), e.stopPropagation(), toggle(who))} className={cx("shrink-0 text-[14px] leading-none transition-colors", on ? "text-amber" : "text-[#4a4a4a] hover:text-text")}>
      {on ? "★" : "☆"}
    </button>
  );
}
const EXPLORER = "https://robinhoodchain.blockscout.com/tx/";

export function WhaleRadar() {
  const chainNet = useNet();
  const [min, setMin] = useState<(typeof MINS)[number]["id"]>("1000");
  const [side, setSide] = useState<"all" | "buy" | "sell">("all");
  // bots trade dozens of times a day and can fill the whole list: left out unless asked for
  const [bots, setBots] = useState<"hide" | "show">("hide");
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("tape");
  const [res, setRes] = useState<Res | null>(null);
  const wash = useMemo(() => washPairs(res?.rows ?? []), [res]);
  const [now, setNow] = useState(0);
  const seen = useRef<Set<string>>(new Set());
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  useEffect(() => {
    let off = false;
    const load = () =>
      fetch(`/api/whales?min=${min}${bots === "hide" ? "&bots=0" : ""}`)
        .then((r) => r.json())
        .then((j: Res) => {
          if (off) return;
          const first = seen.current.size === 0;
          const nw = new Set<string>();
          for (const r of j.rows) {
            const k = `${r.tx}:${r.side}:${r.token}`;
            if (!seen.current.has(k)) {
              if (!first) nw.add(k);
              seen.current.add(k);
            }
          }
          setFresh(nw);
          setRes(j);
          setNow(Math.floor(Date.now() / 1000));
        })
        .catch(() => undefined);
    // a cheap market read keeps the server's warm-up of the busiest tokens going, which this list is built from
    fetch("/api/market?token=0x0bd7d308f8e1639fab988df18a8011f41eacad73&w=4&auto=1").catch(() => undefined);
    void load();
    // a live stream (roadmap): new large swaps every 8 s, paused while the tab is hidden
    const t = setInterval(() => !document.hidden && load(), 8_000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, [min, bots]);

  const [follow, setFollow] = useState<string[]>([]);
  const [wsort, setWsort] = useState<"volume" | "net">("volume");
  useEffect(() => {
    void Promise.resolve().then(() => setFollow(readFollow()));
  }, []);
  const toggleFollow = (w: string) =>
    setFollow((cur) => {
      const k = w.toLowerCase();
      const next = cur.includes(k) ? cur.filter((x) => x !== k) : [k, ...cur].slice(0, 200);
      try {
        localStorage.setItem(FOLLOW_KEY, JSON.stringify(next));
      } catch {
        /* storage off: for this visit only */
      }
      return next;
    });
  const all = useMemo(() => (res?.rows ?? []).filter((r) => side === "all" || r.side === side), [res, side]);
  // the Followed view is the tape of the followed wallets only
  const rows = useMemo(() => (view === "followed" ? all.filter((r) => follow.includes(r.who.toLowerCase())) : all), [all, view, follow]);
  const bought = rows.filter((r) => r.side === "buy").reduce((s, r) => s + r.usd, 0);
  const sold = rows.filter((r) => r.side === "sell").reduce((s, r) => s + r.usd, 0);
  const max = Math.max(1, ...rows.map((r) => r.usd));

  const tokens = useMemo(() => {
    const m = new Map<string, { token: string; symbol: string; b: number; s: number; n: number }>();
    for (const r of rows) {
      const x = m.get(r.token) ?? { token: r.token, symbol: r.symbol, b: 0, s: 0, n: 0 };
      if (r.side === "buy") x.b += r.usd;
      else x.s += r.usd;
      x.n++;
      m.set(r.token, x);
    }
    return [...m.values()].sort((a, b) => b.b + b.s - (a.b + a.s)).slice(0, 14);
  }, [rows]);
  const tmax = Math.max(1, ...tokens.map((x) => Math.max(x.b, x.s)));

  // roadmap "Convergence signal": one token bought by 3 or more different big-swap wallets inside one hour (bots left out)
  const converge = useMemo(() => {
    const by = new Map<string, Row[]>();
    for (const r of rows) {
      if (r.side !== "buy" || (r.tags ?? []).includes("bot-like")) continue;
      by.set(r.token, [...(by.get(r.token) ?? []), r]);
    }
    const out: { token: string; symbol: string; n: number; usd: number; from: number; to: number }[] = [];
    for (const [token, list] of by) {
      const xs = [...list].sort((a, b) => a.t - b.t);
      let best: { n: number; usd: number; from: number; to: number } | null = null;
      for (let i = 0; i < xs.length; i++) {
        const t0 = xs[i]!.t;
        const win = xs.filter((r) => r.t >= t0 && r.t < t0 + 3600);
        const who = new Set(win.map((r) => r.who.toLowerCase()));
        if (who.size >= 3 && (!best || who.size > best.n)) best = { n: who.size, usd: win.reduce((a, r) => a + r.usd, 0), from: win[0]!.t, to: win[win.length - 1]!.t };
      }
      if (best) out.push({ token, symbol: xs[0]!.symbol, ...best });
    }
    return out.sort((a, b) => b.n - a.n || b.usd - a.usd).slice(0, 4);
  }, [rows]);

  // roadmap "How this pool recovers": the average price move 5 minutes and 1 hour after this token's big sells
  const recover = useMemo(() => {
    const m = new Map<string, { symbol: string; a5: number[]; a60: number[] }>();
    for (const r of rows) {
      if (r.side !== "sell") continue;
      const x = m.get(r.token) ?? { symbol: r.symbol, a5: [], a60: [] };
      if (typeof r.after5 === "number") x.a5.push(r.after5);
      if (typeof r.after60 === "number") x.a60.push(r.after60);
      m.set(r.token, x);
    }
    const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
    return [...m.entries()]
      .filter(([, x]) => x.a5.length >= 2)
      .map(([token, x]) => ({ token, symbol: x.symbol, n: x.a5.length, m5: avg(x.a5)!, n60: x.a60.length, m60: avg(x.a60) }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 8);
  }, [rows]);

  const wallets = useMemo(() => {
    const m = new Map<string, { who: string; b: number; s: number; n: number; signer: boolean; last: number; tokens: Set<string>; tags: Set<string> }>();
    for (const r of rows) {
      const k = r.who.toLowerCase();
      const x = m.get(k) ?? { who: r.who, b: 0, s: 0, n: 0, signer: !!r.signer, last: 0, tokens: new Set<string>(), tags: new Set<string>() };
      for (const t of r.tags ?? []) if (t !== "via a contract") x.tags.add(t);
      if (r.side === "buy") x.b += r.usd;
      else x.s += r.usd;
      x.n++;
      x.last = Math.max(x.last, r.t);
      x.tokens.add(r.symbol);
      m.set(k, x);
    }
    // by volume, or by the day's net: dollars from big sells minus dollars into big buys (cash moved, not full profit)
    return [...m.values()].sort((a, b) => (wsort === "net" ? b.s - b.b - (a.s - a.b) : b.b + b.s - (a.b + a.s))).slice(0, 15);
  }, [rows, wsort]);
  const wmax = Math.max(1, ...wallets.map((x) => x.b + x.s));
  const net = bought - sold;
  // one wallet trading back and forth can make most of the dollars: say so, and show the totals without it
  const lead = wallets[0];
  const leadShare = lead && bought + sold > 0 ? (lead.b + lead.s) / (bought + sold) : 0;

  return (
    <Bay
      tone="moss"
      kicker={res?.since ? `${res.tokens} busiest tokens, read swap by swap · last ${Math.max(1, Math.round((now - res.since) / 3600))} h` : "Reading the busiest tokens swap by swap"}
      title={`Big swaps on ${chainNet === "elysium" ? "Elysium" : "Robinhood Chain"}`}
      busy={!res}
      right={
        <div className="flex flex-wrap gap-2">
          <SubTabs label="Size" value={min} onChange={setMin} tabs={MINS} />
          <SubTabs label="Side" value={side} onChange={setSide} tabs={[{ id: "all", label: "All" }, { id: "buy", label: "Buys" }, { id: "sell", label: "Sells" }]} />
          <SubTabs label="Bots" value={bots} onChange={setBots} tabs={[{ id: "hide", label: "No bots" }, { id: "show", label: "With bots" }]} />
        </div>
      }
      foot={<span>{`Single swaps only. The wallet is the one that signed the transaction once read; before that, the address the pool paid.${bots === "hide" && res?.botsHidden ? ` ${res.botsHidden.toLocaleString("en-US")} swaps by bot-like wallets (40+ big swaps a day) are left out.` : ""}`}</span>}
    >
      <div className="grid gap-px border-y border-(--bay-edge) bg-(--bay-edge) sm:grid-cols-4">
        {(
          [
            ["Bought", bought, "text-leaf"],
            ["Sold", sold, "text-flesh"],
            ["Net", net, net >= 0 ? "text-leaf" : "text-flesh"],
          ] as const
        ).map(([k, v, c]) => (
          <div key={k} className="bg-(--bay-bg) px-5 py-3">
            <p className="text-[13px] text-muted">{`${k} in big swaps`}</p>
            <p className={cx("font-mono text-[22px]", c)}>
              {/* nothing collected yet is not "$0 traded": it shows a dash until the first swaps are in */}
              {!res || (res.kept ?? res.rows.length) === 0 ? <span className="text-muted">—</span> : <CountUp value={v} fmt={(x) => `${x < 0 ? "−" : ""}${usd(Math.abs(x))}`} />}
            </p>
          </div>
        ))}
        <div className="bg-(--bay-bg) px-5 py-3">
          <p className="flex justify-between text-[13px] text-muted">
            Buy share <span className="font-mono">{`${rows.length} swaps`}</span>
          </p>
          <div className="mt-2.5 flex h-2.5 overflow-hidden rounded-full bg-[#2a1416]">
            <span className="h-full rounded-full bg-leaf transition-[width] duration-700" style={{ width: `${bought + sold ? (bought / (bought + sold)) * 100 : 50}%` }} />
          </div>
          <p className="mt-1.5 font-mono text-[13px] text-muted">{bought + sold ? `${Math.round((bought / (bought + sold)) * 100)}% of the dollars are buys` : "—"}</p>
        </div>
      </div>
      {lead && leadShare >= 0.4 && (
        <p role="note" className="border-b border-(--bay-edge) bg-amber/5 px-5 py-2.5 text-[14px] text-amber">
          {`One wallet, ${lead.who.slice(0, 6)}…${lead.who.slice(-4)}, made ${Math.round(leadShare * 100)}% of these dollars in ${lead.n} swaps: its trades back and forth are not market flow. Without it: bought ${usd(bought - lead.b)}, sold ${usd(sold - lead.s)}.`}
        </p>
      )}

      {converge.length > 0 && (
        <div className="border-b border-(--bay-edge) px-5 py-2.5 text-[13.5px]">
          <span className="text-muted">Several wallets, one token, one hour: </span>
          {converge.map((c, i) => (
            <span key={c.token}>
              {i > 0 && <span className="text-muted"> · </span>}
              <Link href={`/app/trade/terminal?token=${c.token}`} className="font-mono text-leaf hover:underline">{c.symbol}</Link>
              <span className="text-text">{` ${c.n} wallets bought ${usd(c.usd)}`}</span>
            </span>
          ))}
          <span className="text-[12.5px] text-muted"> Big buys only, bots left out. Not advice.</span>
        </div>
      )}

      {(() => {
        // did the price go the way of the big buys? Only buys an hour old count; a small sample is said to be one
        const done = rows.filter((r) => r.side === "buy" && typeof r.after60 === "number" && !(r.tags ?? []).includes("bot-like"));
        if (done.length < 5) return null;
        const up = done.filter((r) => r.after60! > 0).length;
        const avg = done.reduce((s2, r) => s2 + r.after60!, 0) / done.length;
        return (
          <p className="border-b border-(--bay-edge) px-5 py-2.5 text-[13.5px] text-muted">
            {`After ${done.length} of these big buys (bots left out), the price was higher an hour later ${up} times (${Math.round((up / done.length) * 100)}%), ${movePct(avg)} on average. `}
            <span className="text-[12.5px]">{done.length < 30 ? "A small sample: not a signal." : "Past swaps, not a forecast."}</span>
          </p>
        );
      })()}

      <div className="px-5 pb-5 pt-4">
        <SubTabs label="View" value={view} onChange={setView} tabs={VIEWS.map((v) => ({ ...v, n: v.id === "tape" ? all.length || undefined : v.id === "tokens" ? tokens.length || undefined : v.id === "followed" ? follow.length || undefined : wallets.length || undefined }))} />

        {res && view === "followed" && !rows.length && (
          <div className="mt-4 grid place-items-center rounded-2xl border border-dashed border-(--bay-edge) py-14 text-center">
            <p className="text-[14px] text-text">{follow.length ? "None of the wallets you follow made a swap this size in the window." : "You follow no wallet yet."}</p>
            <p className="mt-1 text-[13px] text-muted">Tap ☆ next to a wallet in Tape or Wallets: its big swaps then show here, in this browser.</p>
          </div>
        )}

        {res && view !== "followed" && !rows.length && (
          <div className="mt-4 grid place-items-center rounded-2xl border border-dashed border-(--bay-edge) py-14 text-center">
            <p className="text-[14px] text-text">No swaps this size yet in the window.</p>
            <p className="mt-1 text-[13px] text-muted">Try a smaller size, or come back in a few minutes: the list fills as swaps happen.</p>
          </div>
        )}

        {(view === "tape" || view === "followed") && rows.length > 0 && (
          <ul key="tape" className="pane-in mt-4 divide-y divide-(--bay-edge) overflow-hidden rounded-2xl border border-(--bay-edge)">
            {[...rows]
              .sort((a, b) => b.t - a.t)
              .slice(0, 60)
              .map((r) => {
                const isNew = fresh.has(`${r.tx}:${r.side}:${r.token}`);
                return (
                  <li key={`${r.tx}:${r.side}:${r.token}`} className={cx("grid grid-cols-[3rem_minmax(0,9rem)_minmax(0,1fr)_6rem] items-center gap-3 px-4 py-2.5 text-[14px] sm:grid-cols-[3rem_9rem_4rem_minmax(0,1fr)_6.5rem_5.5rem_12rem_5.5rem]", isNew && "whale-new")}>
                    <span className="font-mono text-[13px] text-muted">{ago(r.t, now)}</span>
                    <Link href={`/app/trade/terminal?token=${r.token}`} className="flex min-w-0 items-center gap-2 hover:text-(--bay-acc)">
                      <TokenAvatar address={r.token} symbol={r.symbol} size={22} />
                      <span className="truncate font-mono text-text">{r.symbol}</span>
                    </Link>
                    <span className={cx("hidden rounded-md px-1.5 py-0.5 text-center font-mono text-[13px] sm:block", r.side === "buy" ? "bg-leaf/12 text-leaf" : "bg-flesh/12 text-flesh")}>{r.side}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-[#181818]">
                      <span className={cx("block h-full rounded-full", r.side === "buy" ? "bg-leaf" : "bg-flesh")} style={{ width: `${Math.max(3, Math.sqrt(r.usd / max) * 100)}%` }} />
                    </span>
                    <span className={cx("text-right tabular-nums", r.side === "buy" ? "text-leaf" : "text-flesh")}>{usd(r.usd)}</span>
                    {(() => {
                      const m = typeof r.after60 === "number" ? r.after60 : typeof r.after5 === "number" ? r.after5 : null;
                      const span = typeof r.after60 === "number" ? "1h" : "5m";
                      // green when the price then went the trade's way (up after a buy, down after a sell)
                      const withIt = m !== null && (r.side === "buy" ? m > 0 : m < 0);
                      return (
                        <span className={cx("hidden text-right font-mono text-[12.5px] sm:block", m === null ? "text-muted" : withIt ? "text-leaf" : "text-flesh")} title={m === null ? "Too recent: no later swap yet" : `Price ${span} after this swap, from later swaps of the same token`}>
                          {m === null ? "…" : `${movePct(m)} ${span}`}
                        </span>
                      );
                    })()}
                    <span className="hidden min-w-0 items-center gap-1.5 sm:flex">
                      <Star on={follow.includes(r.who.toLowerCase())} who={r.who} toggle={toggleFollow} />
                      <Link href={`/app/wallet/exposure?address=${r.who}`} className="truncate font-mono text-[13px] text-muted hover:text-text" title={r.signer ? "Signer of the transaction" : "Address the pool paid"}>
                        {short(r.who)}
                      </Link>
                      {(wash.has(`${r.who.toLowerCase()}|${r.token.toLowerCase()}`) ? ["wash-like", ...(r.tags ?? [])] : (r.tags ?? [])).filter((t) => t !== "via a contract").slice(0, 1).map((t) => (
                        <span key={t} title={TAG_TIP[t]} className={cx("shrink-0 rounded-md px-1.5 py-px text-[11px]", t === "fresh wallet" ? "bg-amber/12 text-amber" : t === "wash-like" ? "bg-flesh/12 text-flesh" : t === "bot-like" ? "bg-[#181818] text-muted" : "bg-(--bay-bg2) text-text")}>
                          {t}
                        </span>
                      ))}
                    </span>
                    <a href={`${EXPLORER}${r.tx}`} target="_blank" rel="noreferrer" className="hidden text-right tabular-nums text-[13px] text-muted hover:text-text sm:block">
                      {`${r.tx.slice(0, 6)}… ↗`}
                    </a>
                  </li>
                );
              })}
          </ul>
        )}

        {view === "tokens" && rows.length > 0 && (
          <ul key="tokens" className="pane-in mt-4 space-y-2">
            {tokens.map((x, i) => (
              <li key={x.token} className="grid grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)_6rem] items-center gap-3 text-[14px]">
                <Link href={`/app/trade/terminal?token=${x.token}`} className="flex min-w-0 items-center gap-2 hover:text-(--bay-acc)">
                  <TokenAvatar address={x.token} symbol={x.symbol} size={22} />
                  <span className="truncate font-mono text-text">{x.symbol}</span>
                </Link>
                <span className="flex h-5 justify-end">
                  <span className="bar-grow h-full rounded-l-md bg-flesh/80" style={{ width: `${(x.s / tmax) * 100}%`, animationDelay: `${i * 0.03}s`, transformOrigin: "right" }} title={`Sold ${usd(x.s)}`} />
                </span>
                <span className="flex h-5 border-l border-(--bay-dim)">
                  <span className="bar-grow h-full rounded-r-md bg-leaf/85" style={{ width: `${(x.b / tmax) * 100}%`, animationDelay: `${i * 0.03}s` }} title={`Bought ${usd(x.b)}`} />
                </span>
                <span className={cx("text-right tabular-nums", x.b - x.s >= 0 ? "text-leaf" : "text-flesh")}>{`${x.b - x.s >= 0 ? "+" : "−"}${usd(Math.abs(x.b - x.s))}`}</span>
              </li>
            ))}
            <li className="grid grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)_6rem] gap-3 pt-1 font-mono text-[13px] text-muted">
              <span />
              <span className="text-right">← sold</span>
              <span>bought →</span>
              <span className="text-right">net</span>
            </li>
          </ul>
        )}
        {view === "tokens" && recover.length > 0 && (
          <div className="mt-5 border-t border-(--bay-dim) pt-4">
            <p className="text-[14px] text-text">How each pool recovers after a big sell</p>
            <p className="mt-0.5 text-[12.5px] text-muted">Average price move after each token&apos;s big sells today. Past swaps, not a forecast.</p>
            <ul className="mt-3 space-y-1.5">
              {recover.map((x) => (
                <li key={x.token} className="grid grid-cols-[8rem_6rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 font-mono text-[13.5px]">
                  <span className="truncate text-text">{x.symbol}</span>
                  <span className="text-muted">{`${x.n} sells`}</span>
                  <span className={x.m5 >= 0 ? "text-leaf" : "text-flesh"}>{`5m ${movePct(x.m5)}`}</span>
                  <span className={x.m60 === null ? "text-muted" : x.m60 >= 0 ? "text-leaf" : "text-flesh"}>{x.m60 === null ? "1h not yet" : `1h ${movePct(x.m60)}`}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {view === "wallets" && rows.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <SubTabs label="Rank wallets" value={wsort} onChange={setWsort} tabs={[{ id: "volume", label: "By volume" }, { id: "net", label: "By net cash" }]} />
            <span className="text-[12.5px] text-muted">{wsort === "net" ? "Dollars from its big sells minus dollars into its big buys today. Not a full profit: what it still holds is not counted." : "Dollars traded in big swaps today."}</span>
          </div>
        )}
        {view === "wallets" && rows.length > 0 && (
          <ul key="wallets" className="pane-in mt-3 space-y-1.5">
            {wallets.map((x, i) => (
              <li key={x.who}>
                <Link href={`/app/wallet/exposure?address=${x.who}`} className="grid grid-cols-[1.5rem_9.5rem_minmax(0,1fr)_6rem] items-center gap-3 rounded-xl px-2 py-2 text-[14px] transition-colors hover:bg-(--bay-bg2) sm:grid-cols-[1.5rem_9.5rem_minmax(0,1fr)_16rem_6rem]">
                  <span className="font-mono text-[13px] text-muted">{i + 1}</span>
                  <span className="flex items-center gap-1.5 font-mono text-text">
                    <Star on={follow.includes(x.who.toLowerCase())} who={x.who} toggle={toggleFollow} />
                    {short(x.who)}
                  </span>
                  <span className="flex h-3 overflow-hidden rounded-full bg-[#181818]" style={{ width: `${((x.b + x.s) / wmax) * 100}%` }}>
                    <span className="h-full bg-leaf" style={{ width: `${(x.b / (x.b + x.s)) * 100}%` }} />
                    <span className="h-full flex-1 bg-flesh" />
                  </span>
                  <span className="hidden truncate text-[13px] text-muted sm:block">
                    {`${x.n} swaps · ${[...x.tokens].slice(0, 3).join(", ")}`}
                    {[...x.tags].map((t) => (
                      <span key={t} title={TAG_TIP[t]} className={cx("ml-1.5 rounded-md px-1.5 py-px text-[11px]", t === "fresh wallet" ? "bg-amber/12 text-amber" : "bg-(--bay-bg2) text-text")}>
                        {t}
                      </span>
                    ))}
                  </span>
                  {wsort === "net" ? (
                    <span className={cx("text-right tabular-nums", x.s - x.b >= 0 ? "text-leaf" : "text-flesh")}>{`${x.s - x.b >= 0 ? "+" : "−"}${usd(Math.abs(x.s - x.b))}`}</span>
                  ) : (
                    <span className="text-right tabular-nums text-text">{usd(x.b + x.s)}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Bay>
  );
}
