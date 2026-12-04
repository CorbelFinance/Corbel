"use client";

/**
 * My feed (2026-11-30, rebuilt 3 Dec 2026): one personal feed for what you hold. The tokens and wallets you follow are
 * watched on the server (lib/watchEngine): every 3 minutes their pools (the creator buying or selling, single swaps of
 * $1,000 or more, liquidity taken out, a launch curve about to move to a pool) and every 15 minutes the full check (a
 * check getting worse, pool depth halved, a lookalike ticker, a watched wallet losing its funds). The same events go
 * to Telegram and to a webhook; how many followed items Telegram sends depends on the $CORBEL tier.
 *
 * Before sign-in, and while a new feed is still quiet, the page shows the same kinds of events as they happen on the
 * whole chain right now (the day's largest swaps, pools found drained, launches that reached a pool), so the feed is
 * never an empty box.
 */
import { Skel } from "./wallet/Reading";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { AI_ACCESS } from "@corbel/config";
import { useSession } from "./session";
import { loadPortfolio } from "./walletData";
import { TokenAvatar } from "./TokenAvatar";
import { AddrMark } from "./wallet/AddrMark";
import { RadarRow, TelegramRow, WebhookRow } from "./WatchAlerts";

type Kind = "check" | "liquidity" | "ticker" | "drain" | "creator" | "whale" | "pool" | "curve" | "loan";
type Ev = { id: number | string; token: string; symbol: string; kind: Kind; text: string; at: number; sub?: string };
type Feed = { events: Ev[]; checkedAt: number | null; watching: number; everyMin: number; error?: string };
type Item = { kind: "token" | "address"; value: string; label: string; added: number };
type Tone = "bad" | "mid" | "good" | "info";

const KIND: Record<Kind, { label: string; tone: Tone; why: string }> = {
  creator: { label: "Creator", tone: "bad", why: "The wallet that made the token bought or sold." },
  whale: { label: "Big swap", tone: "info", why: "One swap of $1,000 or more." },
  pool: { label: "Liquidity out", tone: "bad", why: "Money taken out of the pool." },
  liquidity: { label: "Depth halved", tone: "bad", why: "A sale now moves the price twice as much." },
  check: { label: "Check worse", tone: "bad", why: "The token's check found a new risk." },
  ticker: { label: "Lookalike", tone: "mid", why: "Another token took the same ticker." },
  curve: { label: "To a pool", tone: "mid", why: "A launch curve moved to a trading pool." },
  drain: { label: "Wallet", tone: "bad", why: "A followed wallet lost its funds." },
  loan: { label: "Loan", tone: "mid", why: "A loan came close to liquidation." },
};
const DOT: Record<Tone, string> = { bad: "#ff4560", mid: "#e3b341", good: "#6fe7a8", info: "#8f9bff" };
const FILTERS: [string, Kind[] | null][] = [
  ["Everything", null],
  ["Creator", ["creator"]],
  ["Big swaps", ["whale"]],
  ["Liquidity", ["pool", "liquidity"]],
  ["Checks", ["check", "ticker"]],
  ["Curves", ["curve"]],
  ["Wallets", ["drain"]],
  ["Loans", ["loan"]],
];
const ago = (t: number) => {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86_400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86_400)}d ago`;
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const dayOf = (t: number) => {
  const d = new Date(t).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const y = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return d === today ? "Today" : d === y ? "Yesterday" : d;
};
const hrefOf = (e: Ev) => (e.kind === "loan" ? "/app/stocks/loan" : e.kind === "drain" ? `/app/portfolio?address=${e.token}` : `/app/trust/check?q=${e.token}`);
const MAX_ITEMS = 50;

/** One event: the token's logo with the kind's dot, what happened, when, and where to look. */
function Row({ e, live }: { e: Ev; live?: boolean }) {
  const k = KIND[e.kind] ?? { label: e.kind, tone: "info" as Tone, why: "" };
  return (
    <li className={cx("wd-ev", live && "wd-new")}>
      <span className="wd-evic">
        {e.kind === "drain" ? <AddrMark address={e.token} size={36} /> : <TokenAvatar address={e.token} symbol={e.symbol} size={36} />}
        <span className="k" aria-hidden>
          <i style={{ background: DOT[k.tone] }} />
        </span>
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <Link href={hrefOf(e)} className="truncate text-[14px] font-semibold text-(--stx-text) hover:text-(--stx-acc)">
            {e.symbol || short(e.token)}
          </Link>
          <span className="wd-tag" data-tone={k.tone} title={k.why}>
            {k.label}
          </span>
        </span>
        <span className="mt-0.5 block text-[13px] leading-snug text-(--stx-muted)">{e.text}</span>
      </span>
      <span className="text-right">
        <span className="block font-mono text-[12px] text-(--stx-text)">{ago(e.at)}</span>
        <span className="block text-[11.5px] text-(--stx-dim)">{e.sub ?? new Date(e.at).toISOString().slice(11, 16) + " UTC"}</span>
      </span>
    </li>
  );
}

function Days({ list, live }: { list: Ev[]; live?: boolean }) {
  const groups = useMemo(() => {
    const m = new Map<string, Ev[]>();
    for (const e of list) {
      const d = dayOf(e.at);
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    return [...m.entries()];
  }, [list]);
  return (
    <div>
      {groups.map(([d, evs]) => (
        <section key={d} aria-label={d}>
          <p className="wd-day">
            <span>{d}</span>
            <span>{`${evs.length} event${evs.length === 1 ? "" : "s"}`}</span>
          </p>
          <ul>
            {evs.map((e) => (
              <Row key={e.id} e={e} live={live} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type Whale = { token: string; symbol: string; t: number; side: "buy" | "sell"; usd: number; tx: string; who: string };
type Pulse = { events?: { kind: string; token: string; symbol: string | null; pad: string | null; block: number }[]; head?: number; counts?: { drained?: number; launches24h?: number } };

/** The same kinds of events, for the whole chain, right now: what a feed shows once you follow something. */
function useChainNow() {
  const [evs, setEvs] = useState<Ev[] | null>(null);
  useEffect(() => {
    let off = false;
    const load = async () => {
      const [w, p, rate] = await Promise.all([
        fetch("/api/whales?min=1000").then((r) => (r.ok ? (r.json() as Promise<{ rows?: Whale[] }>) : null)).catch(() => null),
        fetch("/api/pulse").then((r) => (r.ok ? (r.json() as Promise<Pulse>) : null)).catch(() => null),
        fetch("/api/radar?kind=v2&limit=1").then((r) => (r.ok ? (r.json() as Promise<{ head?: number; bps?: number }>) : null)).catch(() => null),
      ]);
      if (off) return;
      const out: Ev[] = [];
      for (const s of (w?.rows ?? []).sort((a, b) => b.t - a.t).slice(0, 14))
        out.push({ id: `w${s.tx}`, token: s.token, symbol: s.symbol, kind: "whale", at: s.t * 1000, text: `${s.side === "buy" ? "Bought" : "Sold"} ${usd(s.usd)} in one swap, by ${short(s.who)}.`, sub: s.side === "buy" ? "buy" : "sell" });
      // pool events carry a block, not a time: its age comes from the chain's own measured block rate; without the
      // rate they are left out rather than given a guessed time
      const head = rate?.head ?? p?.head ?? 0;
      const bps = rate?.bps ?? 0;
      for (const e of bps > 0 && head ? (p?.events ?? []).filter((x) => x.kind === "drained" || x.kind === "listed").slice(0, 10) : []) {
        const at = Date.now() - (Math.max(0, head - e.block) / bps) * 1000;
        out.push(
          e.kind === "drained"
            ? { id: `d${e.token}`, token: e.token, symbol: e.symbol ?? "", kind: "pool", at, text: "The pool was found drained: the money in it was taken out.", sub: `block ${e.block.toLocaleString("en-US")}` }
            : { id: `l${e.token}`, token: e.token, symbol: e.symbol ?? "", kind: "curve", at, text: `Left its launch curve${e.pad ? ` on ${e.pad}` : ""} and now trades in a pool.`, sub: `block ${e.block.toLocaleString("en-US")}` },
        );
      }
      setEvs(out.sort((a, b) => b.at - a.at));
    };
    void load();
    const t = setInterval(() => !document.hidden && void load(), 60_000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);
  return evs;
}

function ChainNow({ title, note }: { title: string; note: string }) {
  const evs = useChainNow();
  const [all, setAll] = useState(false);
  const shown = all ? evs ?? [] : (evs ?? []).slice(0, 10);
  return (
    <section className="stx-panel">
      <header className="stx-head">
        <span className="stx-title">{title}</span>
        <span className="stx-note">{note}</span>
        <span className="ml-auto flex items-center gap-1.5 text-[11.5px] text-(--stx-dim)">
          <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-(--stx-up)" aria-hidden />
          live, every minute
        </span>
      </header>
      {!evs ? (
        <ul>
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="wd-ev">
              <Skel w="2.25rem" h="2.25rem" round="999px" />
              <Skel w="66%" />
              <Skel w="3rem" />
            </li>
          ))}
        </ul>
      ) : evs.length ? (
        <>
          <Days list={shown} />
          {evs.length > 10 && (
            <button type="button" onClick={() => setAll((x) => !x)} className="stx-foot w-full text-left hover:text-(--stx-text)">
              {all ? "Show the newest only" : `Show all ${evs.length}`}
            </button>
          )}
        </>
      ) : (
        <p className="px-4 py-8 text-[13px] text-(--stx-muted)">The chain is quiet this minute.</p>
      )}
    </section>
  );
}

export function MyFeed() {
  const auth = useSession();
  const [feed, setFeed] = useState<Feed | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [filter, setFilter] = useState(0);
  const [add, setAdd] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [allItems, setAllItems] = useState(false);

  const load = useCallback(() => {
    void fetch("/api/account/alerts", { cache: "no-store" })
      .then((r) => r.json() as Promise<Feed>)
      .then(setFeed)
      .catch(() => undefined);
    void fetch("/api/account/watch", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ items?: Item[] }>)
      .then((j) => setItems(j.items ?? []))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!auth.address) return;
    load();
    const t = setInterval(() => !document.hidden && load(), 60_000);
    return () => clearInterval(t);
  }, [auth.address, load]);

  async function follow(value: string, label: string, kind: "token" | "address" = "token") {
    const r = await fetch("/api/account/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, value, label }) });
    const j = (await r.json().catch(() => ({}))) as { items?: Item[]; error?: string };
    if (!r.ok) throw new Error(j.error ?? "No answer.");
    if (j.items) setItems(j.items);
  }
  async function unfollow(value: string) {
    await fetch(`/api/account/watch?value=${value}`, { method: "DELETE" }).catch(() => undefined);
    setItems((x) => (x ?? []).filter((i) => i.value.toLowerCase() !== value.toLowerCase()));
  }
  async function followHoldings() {
    if (!auth.address) return;
    setBusy(true);
    setMsg(null);
    try {
      const p = (await loadPortfolio(`/api/portfolio?address=${auth.address}`)) as unknown as { holdings?: { token: string; symbol: string | null }[]; error?: string };
      const have = new Set((items ?? []).map((i) => i.value.toLowerCase()));
      const skip = new Set(["0x5fc5360d0400a0fd4f2af552add042d716f1d168", "0x0bd7d308f8e1639fab988df18a8011f41eacad73"]);
      const todo = (p.holdings ?? []).filter((h) => !have.has(h.token.toLowerCase()) && !skip.has(h.token.toLowerCase())).slice(0, Math.max(0, MAX_ITEMS - have.size));
      let n = 0;
      for (const h of todo) {
        try {
          await follow(h.token, h.symbol ?? "");
          n++;
        } catch {
          break;
        }
      }
      // the wallet itself too: the alarm when its funds leave
      if (!have.has(auth.address.toLowerCase())) await follow(auth.address, "My wallet", "address").catch(() => undefined);
      setMsg({ ok: true, text: n ? `Following ${n} more token${n === 1 ? "" : "s"} you hold, and your wallet.` : "You already follow everything this wallet holds." });
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message || "The wallet could not be read. Try again in a minute." });
    } finally {
      setBusy(false);
    }
  }
  async function addOne() {
    const v = add.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(v)) return setMsg({ ok: false, text: "Paste a token or wallet address: 0x and 40 characters." });
    setBusy(true);
    try {
      await follow(v, "");
      setAdd("");
      setMsg({ ok: true, text: "Followed. Its first events arrive after the next look, within a few minutes." });
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const shown = useMemo(() => {
    const ks = FILTERS[filter]![1];
    return (feed?.events ?? []).filter((e) => !ks || ks.includes(e.kind));
  }, [feed, filter]);
  const counts = useMemo(() => {
    const c = new Map<Kind, number>();
    for (const e of feed?.events ?? []) c.set(e.kind, (c.get(e.kind) ?? 0) + 1);
    return c;
  }, [feed]);

  if (!auth.ready)
    return (
      <div className="stx-panel px-4 py-10">
        <Skel w="50%" />
      </div>
    );

  if (!auth.address)
    return (
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <ChainNow title="Happening on the chain right now" note="the events a feed sends, for every token: sign in and keep only yours" />
        <aside className="space-y-4">
          <section className="stx-panel">
            <header className="stx-head">
              <span className="stx-title">Your own feed</span>
            </header>
            <div className="px-4 pb-4">
              <p className="text-[13px] leading-relaxed text-(--stx-muted)">Sign in with your wallet from the top bar, then follow everything it holds in one click. From then on only your tokens and wallets show here, and in Telegram if you like.</p>
              <ul className="mt-3 space-y-2">
                {(["creator", "whale", "pool", "check", "curve", "drain"] as Kind[]).map((k) => (
                  <li key={k} className="flex items-start gap-2.5">
                    <span className="wd-tag mt-0.5 w-[6.6rem] justify-center" data-tone={KIND[k].tone}>
                      {KIND[k].label}
                    </span>
                    <span className="text-[12.5px] leading-snug text-(--stx-text)">{KIND[k].why}</span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="stx-foot">Pools are looked at every 3 minutes, full checks every 15.</p>
          </section>
          <section className="stx-panel">
            <header className="stx-head">
              <span className="stx-title">Sent to Telegram</span>
              <span className="stx-note">followed items, by $CORBEL tier</span>
            </header>
            <ul className="px-4 pb-4">
              {AI_ACCESS.tiers.map((t, i) => (
                <li key={t.name} className="flex items-center gap-3 py-1.5 text-[12.5px]">
                  <span className="w-20 text-(--stx-text)">{t.name}</span>
                  <span className="wd-bar flex-1">
                    <i style={{ width: `${t.alerts === null ? 100 : Math.min(100, (t.alerts / MAX_ITEMS) * 100)}%`, background: "var(--stx-acc)", opacity: 0.45 + (i / AI_ACCESS.tiers.length) * 0.55 }} />
                  </span>
                  <span className="w-10 text-right font-mono text-(--stx-muted)">{t.alerts === null ? "all" : t.alerts}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    );

  const followed = items ?? [];
  const today = (feed?.events ?? []).filter((e) => Date.now() - e.at < 86_400_000).length;
  const bad = (feed?.events ?? []).filter((e) => Date.now() - e.at < 86_400_000 && KIND[e.kind]?.tone === "bad").length;
  const list = allItems ? followed : followed.slice(0, 8);
  return (
    <div className="space-y-4">
      <div className="stx-strip" aria-label="Your feed">
        <div className="stx-cell">
          <p className="stx-label">Following</p>
          <p className="stx-num">{items ? `${followed.length}` : <i className="stx-skel" />}</p>
          <div className="wd-bar mt-2">
            <i style={{ width: `${(followed.length / MAX_ITEMS) * 100}%`, background: "var(--stx-acc)" }} />
          </div>
          <p className="stx-sub">{`of ${MAX_ITEMS} tokens and wallets`}</p>
        </div>
        <div className="stx-cell">
          <p className="stx-label">Events, 24h</p>
          <p className="stx-num">{feed ? today : <i className="stx-skel" />}</p>
          <p className="stx-sub">{feed ? (bad ? <span className="text-(--stx-down)">{`${bad} need a look`}</span> : "nothing alarming") : " "}</p>
        </div>
        <div className="stx-cell">
          <p className="stx-label">Last look</p>
          <p className="stx-num">{feed?.checkedAt ? ago(feed.checkedAt) : "—"}</p>
          <p className="stx-sub">pools every 3 min · checks every 15</p>
        </div>
        <div className="stx-cell">
          <p className="stx-label">Signed in as</p>
          <p className="mt-1.5 flex items-center gap-2">
            <AddrMark address={auth.address} size={22} className="rounded-[6px]" />
            <span className="font-mono text-[14px] text-(--stx-text)">{short(auth.address)}</span>
          </p>
          <p className="stx-sub">the feed belongs to this wallet</p>
        </div>
        <div className="stx-cell stx-cell-wide">
          <p className="stx-label">What the feed caught, 24h</p>
          {feed && today ? (
            <>
              <div className="stx-split mt-2.5" role="img" aria-label="Events by kind">
                {(Object.keys(KIND) as Kind[]).map((k) => {
                  const n = (feed.events ?? []).filter((e) => e.kind === k && Date.now() - e.at < 86_400_000).length;
                  return n ? <span key={k} style={{ width: `${(n / today) * 100}%`, background: DOT[KIND[k].tone] }} title={`${KIND[k].label} ${n}`} /> : null;
                })}
              </div>
              <p className="mt-2 text-[11.5px] text-(--stx-muted)">
                {(Object.keys(KIND) as Kind[])
                  .map((k) => [k, (feed.events ?? []).filter((e) => e.kind === k && Date.now() - e.at < 86_400_000).length] as const)
                  .filter(([, n]) => n)
                  .map(([k, n]) => `${KIND[k].label} ${n}`)
                  .join(" · ")}
              </p>
            </>
          ) : (
            <p className="mt-2 text-[12px] text-(--stx-dim)">{feed ? "Quiet in the last 24 hours." : <Skel />}</p>
          )}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <section className="stx-panel">
            <header className="stx-head">
              <span className="stx-title">Your feed</span>
              <div className="stx-toggle ml-auto flex-wrap" role="tablist" aria-label="Kinds">
                {FILTERS.map(([label, ks], i) => {
                  const n = ks ? ks.reduce((s, k) => s + (counts.get(k) ?? 0), 0) : (feed?.events.length ?? 0);
                  if (i > 0 && !n) return null;
                  return (
                    <button key={label} type="button" role="tab" aria-selected={filter === i} onClick={() => setFilter(i)}>
                      {label}
                      {n > 0 && <span className="ml-1.5 font-mono text-[11px] text-(--stx-dim)">{n}</span>}
                    </button>
                  );
                })}
              </div>
            </header>
            {!feed ? (
              <p className="px-4 py-10">
                <Skel w="50%" />
              </p>
            ) : !followed.length ? (
              <div className="flex flex-wrap items-center gap-4 px-4 py-6">
                <p className="min-w-0 flex-1 text-[13.5px] text-(--stx-muted)">Nothing followed yet. One click follows every token this wallet holds, and the wallet itself.</p>
                <button type="button" disabled={busy} onClick={() => void followHoldings()} className="wd-go disabled:opacity-60">
                  Follow everything I hold
                </button>
              </div>
            ) : !shown.length ? (
              <p className="px-4 py-8 text-[13.5px] text-(--stx-muted)">{feed.events.length ? "Nothing of this kind yet." : "Quiet so far. Events land here within minutes of happening; below is what the whole chain is doing meanwhile."}</p>
            ) : (
              <Days list={shown} />
            )}
          </section>
          {feed && (!followed.length || !feed.events.length) && <ChainNow title="Meanwhile on the chain" note="the same kinds of events, for every token" />}
        </div>

        <aside className="space-y-4">
          <section className="stx-panel">
            <header className="stx-head">
              <span className="stx-title">What you follow</span>
              <span className="stx-note">{`${followed.length} of ${MAX_ITEMS}`}</span>
            </header>
            <div className="px-4">
              <button type="button" disabled={busy} onClick={() => void followHoldings()} className="wd-go w-full disabled:opacity-60">
                Follow everything I hold
              </button>
              <form className="mt-2 flex gap-2" onSubmit={(ev) => (ev.preventDefault(), void addOne())}>
                <input value={add} onChange={(ev) => setAdd(ev.target.value.trim())} placeholder="Or paste a token or wallet" aria-label="Token or wallet address" spellCheck={false} className="h-9 min-w-0 flex-1 rounded-lg border px-3 font-mono text-[12.5px] text-(--stx-text)" />
                <button type="submit" disabled={busy} className="wd-ghost h-9 disabled:opacity-60">
                  Follow
                </button>
              </form>
              {msg && <p className={cx("mt-2 text-[12.5px]", msg.ok ? "text-(--stx-up)" : "text-(--stx-down)")}>{msg.text}</p>}
            </div>
            <ul className="mt-3">
              {list.map((i) => {
                const n = (feed?.events ?? []).filter((e) => e.token.toLowerCase() === i.value.toLowerCase()).length;
                return (
                  <li key={i.value} className="group flex items-center gap-2.5 border-t border-(--stx-line) px-4 py-2">
                    {i.kind === "address" ? <AddrMark address={i.value} size={26} className="rounded-[7px]" /> : <TokenAvatar address={i.value} symbol={i.label} size={26} />}
                    <Link href={i.kind === "address" ? `/app/portfolio?address=${i.value}` : `/app/trust/check?q=${i.value}`} className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-(--stx-text) group-hover:text-(--stx-acc)">{i.label || (i.kind === "address" ? "Wallet" : "Token")}</span>
                      <span className="block font-mono text-[11px] text-(--stx-dim)">{short(i.value)}</span>
                    </Link>
                    {n > 0 ? (
                      <span className="wd-tag" data-tone="info">{`${n} event${n === 1 ? "" : "s"}`}</span>
                    ) : (
                      <span className="wd-tag" data-tone="dim">
                        {i.kind === "address" ? "wallet" : "quiet"}
                      </span>
                    )}
                    <button type="button" aria-label={`Stop following ${i.label || i.value}`} onClick={() => void unfollow(i.value)} className="px-1 text-(--stx-dim) opacity-0 transition-opacity hover:text-(--stx-down) group-hover:opacity-100 focus:opacity-100">
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
            {followed.length > 8 && (
              <button type="button" onClick={() => setAllItems((x) => !x)} className="stx-foot w-full text-left hover:text-(--stx-text)">
                {allItems ? "Show fewer" : `Show all ${followed.length}`}
              </button>
            )}
          </section>
          <section className="stx-panel overflow-hidden">
            <header className="stx-head">
              <span className="stx-title">Where alerts go</span>
              <span className="stx-note">this page shows every event</span>
            </header>
            <TelegramRow />
            <WebhookRow />
            <RadarRow />
          </section>
        </aside>
      </div>
    </div>
  );
}
