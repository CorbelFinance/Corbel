"use client";

/**
 * Wallet desk (3 Dec 2026): every wallet tab on one surface. One tab bar for all of them, then one bar for the
 * address they all read: who it is, what anyone can see it holds, and its mix, picked once and kept while moving
 * between tabs. Before an address is picked the bar offers the linked wallet and real wallets behind the chain's
 * largest swaps of the day, so no tab opens empty.
 */
import { Skel, useSince } from "./Reading";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";
import { InDesk } from "../WalletPick";
import { TokenAvatar } from "../TokenAvatar";
import { useLinked } from "../wallet";
import { linesOf, usd, usePortfolio } from "../walletData";
import { getAddr, isAddr, onAddr, setAddr } from "./addr";
import { AddrMark } from "./AddrMark";

export { AddrMark };

export type DeskTool = { id: string; label: string; line: string };
const SCAN = "https://robinhoodchain.blockscout.com";
/** Tabs that read no address of their own: the feed (the signed-in wallet), paper trading, a transaction preview. */
const NO_ADDR = new Set(["feed", "paper", "preview"]);
const MIX = ["#ff7aa8", "#6fe7a8", "#8f9bff", "#e3b341", "#4fbfd3", "#c98bff"];
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ago = (t: number) => {
  const s = Math.max(1, Math.round(Date.now() / 1000 - t));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86_400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86_400)}d ago`;
};

function Icon({ id }: { id: string }) {
  const d: Record<string, string> = {
    feed: "M4 6h12M4 10h12M4 14h7",
    approvals: "M10 3l6 2.5v4c0 4-2.6 6.4-6 7.5-3.4-1.1-6-3.5-6-7.5v-4L10 3z",
    xray: "M3 10s2.6-5 7-5 7 5 7 5-2.6 5-7 5-7-5-7-5zm7 2.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4z",
    preview: "M5 3h7l3 3v11H5zM8 9h5M8 12h5",
    report: "M4 16V9m4 7V5m4 11v-5m4 5V7",
    exposure: "M10 3a7 7 0 100 14 7 7 0 000-14zm0 4a3 3 0 100 6 3 3 0 000-6z",
    stress: "M3 5l4 5 3-3 7 8M13 15h4v-4",
    paper: "M4 4h12v12H4zM4 8h12M8 8v8",
    share: "M8 11l4-4M7 8.5L5.2 10.3a2.6 2.6 0 003.7 3.7L10.7 12M13 11.5l1.8-1.8a2.6 2.6 0 00-3.7-3.7L9.3 7.8",
    linked: "M6 6a2 2 0 100-.01M14 6a2 2 0 100-.01M10 15a2 2 0 100-.01M7.3 7.4l1.8 5.7M12.7 7.4l-1.8 5.7M8 6h4",
  };
  return (
    <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={d[id] ?? d.feed} />
    </svg>
  );
}

type Whale = { who: string; usd: number; symbol: string; token: string; side: "buy" | "sell"; t: number };

/** Wallets behind the largest swaps of the day: real addresses to read when you have none of your own at hand. */
function BusyWallets({ onPick }: { onPick: (a: string) => void }) {
  const [rows, setRows] = useState<Whale[] | null>(null);
  useEffect(() => {
    let off = false;
    fetch("/api/whales?min=1000")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { rows?: Whale[] } | null) => {
        if (off) return;
        const seen = new Set<string>();
        const list = (j?.rows ?? []).filter((r) => isAddr(r.who) && !seen.has(r.who.toLowerCase()) && !!seen.add(r.who.toLowerCase()));
        setRows(list.sort((a, b) => b.usd - a.usd).slice(0, 4));
      })
      .catch(() => !off && setRows([]));
    return () => {
      off = true;
    };
  }, []);
  if (rows && !rows.length) return null;
  return (
    <div className="wd-busy">
      <p className="stx-label">Or read a busy wallet: the largest swaps of the day</p>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {(rows ?? Array.from({ length: 4 }, () => null)).map((r, i) =>
          r ? (
            <li key={r.who}>
              <button type="button" onClick={() => onPick(r.who)} className="wd-card group">
                <AddrMark address={r.who} size={34} />
                <span className="min-w-0 flex-1 text-left">
                  <span className="block font-mono text-[12.5px] text-(--stx-text)">{short(r.who)}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-(--stx-muted)">
                    <span className={r.side === "buy" ? "text-(--stx-up)" : "text-(--stx-down)"}>{r.side === "buy" ? "Bought" : "Sold"}</span>
                    <TokenAvatar address={r.token} symbol={r.symbol} size={14} />
                    <span className="truncate text-(--stx-text)">{r.symbol}</span>
                    <span>{`· ${ago(r.t)}`}</span>
                  </span>
                </span>
                <span className="text-right">
                  <span className="block font-mono text-[13px] text-(--stx-text)">{usd(r.usd)}</span>
                  <span className="block text-[11px] text-(--stx-dim) transition-colors group-hover:text-(--stx-acc)">Read →</span>
                </span>
              </button>
            </li>
          ) : (
            <li key={i} className="wd-card">
              <Skel w={34} h={34} round={8} />
              <i className="stx-skel" />
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function PickBar({ onPick, current }: { onPick: (a: string) => void; current?: string | null }) {
  const { linked } = useLinked();
  const [v, setV] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const x = v.trim();
        if (!isAddr(x)) return setErr("Paste a 0x address, 42 characters.");
        setErr(null);
        setV("");
        onPick(x);
      }}
      className="wd-pick"
    >
      <input value={v} onChange={(e) => setV(e.target.value.trim())} placeholder="Paste any wallet: 0x…" aria-label="Wallet address" spellCheck={false} />
      {linked && linked.address.toLowerCase() !== (current ?? "").toLowerCase() && (
        <button type="button" onClick={() => onPick(linked.address)} className="wd-ghost">
          <AddrMark address={linked.address} size={16} className="rounded-[4px]" />
          My wallet
        </button>
      )}
      <button type="submit" className="wd-go">
        Read
      </button>
      {err && <p className="w-full text-[12px] text-(--stx-down)">{err}</p>}
    </form>
  );
}

/** Who the address is and what anyone can see it hold: the bar every tab shares. */
function IdBar({ addr, onPick }: { addr: string; onPick: (a: string | null) => void }) {
  const { linked } = useLinked();
  const { p, busy } = usePortfolio(`/api/portfolio?address=${addr}`);
  const v = useMemo(() => (p && !p.error ? linesOf(p) : null), [p]);
  const secs = useSince(busy);
  const [edit, setEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const mine = linked?.address.toLowerCase() === addr.toLowerCase();
  const top = v?.lines.slice(0, 6) ?? [];
  const rest = v ? v.total - top.reduce((s, l) => s + l.usd, 0) : 0;
  return (
    <section className="wd-id" aria-label="The wallet these tabs read">
      <div className="wd-who">
        <AddrMark address={addr} size={46} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[15px] text-(--stx-text)">{short(addr)}</span>
            <span className={cx("wd-chip", mine && "on")}>{mine ? "Your wallet" : "Any wallet, read-only"}</span>
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-(--stx-muted)">
            <button type="button" onClick={() => void navigator.clipboard?.writeText(addr).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1200)))} className="hover:text-(--stx-text)">
              {copied ? "Copied" : "Copy"}
            </button>
            <a href={`${SCAN}/address/${addr}`} target="_blank" rel="noreferrer" className="hover:text-(--stx-text)">
              Explorer ↗
            </a>
            <Link href={`/app/portfolio?address=${addr}`} className="hover:text-(--stx-text)">
              Portfolio
            </Link>
            <button type="button" onClick={() => setEdit((x) => !x)} className="text-(--stx-acc) hover:brightness-125">
              {edit ? "Keep this one" : "Change wallet"}
            </button>
          </p>
        </div>
      </div>
      <div className="wd-cell">
        <p className="stx-label">Anyone can see it holds</p>
        <p className="stx-num">{v ? usd(v.total) : busy ? <i className="stx-skel" /> : "—"}</p>
        <p className="stx-sub">{v ? `${v.lines.length} assets · at pool prices` : busy ? `reading the chain · ${secs}s` : "not read"}</p>
      </div>
      <div className="wd-cell">
        <p className="stx-label">Largest holding</p>
        {v && v.lines[0] ? (
          <>
            <p className="mt-1.5 flex items-center gap-2">
              <TokenAvatar address={v.lines[0].token} symbol={v.lines[0].symbol} size={22} stock={v.lines[0].kind === "stock"} />
              <span className="truncate text-[15px] font-medium text-(--stx-text)">{v.lines[0].symbol}</span>
              <span className="font-mono text-[13px] text-(--stx-muted)">{v.total ? `${((v.lines[0].usd / v.total) * 100).toFixed(0)}%` : ""}</span>
            </p>
            <p className="stx-sub truncate">{`${usd(v.lines[0].usd)} · ${v.lines[0].name || v.lines[0].symbol}`}</p>
          </>
        ) : (
          <p className="stx-num">{busy ? <i className="stx-skel" /> : "—"}</p>
        )}
      </div>
      <div className="wd-cell wd-mix">
        <p className="stx-label">What it is made of</p>
        {v && v.total > 0 ? (
          <>
            <div className="stx-split mt-2.5" role="img" aria-label={top.map((l) => `${l.symbol} ${((l.usd / v.total) * 100).toFixed(0)}%`).join(", ")}>
              {top.map((l, i) => (
                <span key={l.token} style={{ width: `${(l.usd / v.total) * 100}%`, background: MIX[i] }} />
              ))}
              {rest > 0 && <span style={{ width: `${(rest / v.total) * 100}%`, background: "#2a2e35" }} />}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-(--stx-muted)">
              {top.slice(0, 4).map((l, i) => (
                <li key={l.token} className="flex items-center gap-1.5">
                  <i className="h-2 w-2 rounded-[2px]" style={{ background: MIX[i] }} />
                  <span className="text-(--stx-text)">{l.symbol}</span>
                  <span className="font-mono">{`${((l.usd / v.total) * 100).toFixed(0)}%`}</span>
                </li>
              ))}
              {v.lines.length > 4 && <li>{`+${v.lines.length - 4} more`}</li>}
            </ul>
          </>
        ) : (
          <p className="mt-2 text-[12px] text-(--stx-dim)">{busy ? <Skel /> : "Nothing of value found."}</p>
        )}
      </div>
      {edit && (
        <div className="wd-edit">
          <PickBar current={addr} onPick={(a) => (setEdit(false), onPick(a))} />
        </div>
      )}
    </section>
  );
}

export function WalletDesk({ tool, tools, title, children }: { tool: string; tools: readonly DeskTool[]; title: string; children: ReactNode }) {
  const path = usePathname();
  const { linked } = useLinked();
  const [addr, setA] = useState<string | null>(null);
  useEffect(() => {
    const first = getAddr() ?? linked?.address ?? null;
    if (isAddr(first)) void Promise.resolve().then(() => (setA(first), setAddr(first)));
  }, [linked]);
  useEffect(() => onAddr((a) => setA(a)), []);
  const pick = (a: string | null) => {
    setA(a);
    setAddr(a);
  };
  const q = addr ? `?address=${addr}` : "";
  // on a phone the tab row scrolls: bring the open tab into view without moving the page
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = tabs.current;
    const on = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && on && (on.offsetLeft < el.scrollLeft || on.offsetLeft + on.offsetWidth > el.scrollLeft + el.clientWidth)) el.scrollLeft = on.offsetLeft - 16;
  }, [tool]);
  return (
    <InDesk.Provider value={true}>
      <div className="stx stx-wallet">
        <h1 className="sr-only">{title}</h1>
        <nav className="stx-bar" aria-label="Wallet tabs">
          <div ref={tabs} className="stx-tabs">
            {tools.map((t) => (
              <Link key={t.id} href={`/app/wallet/${t.id}${q}`} aria-current={path?.endsWith(`/wallet/${t.id}`) ? "page" : undefined} className="stx-tab wd-tab" title={t.line}>
                <Icon id={t.id} />
                {t.label}
              </Link>
            ))}
          </div>
        </nav>
        {NO_ADDR.has(tool) ? null : addr ? (
          <IdBar addr={addr} onPick={pick} />
        ) : (
          <section className="wd-id wd-empty" aria-label="Pick a wallet">
            <div className="wd-who">
              <span className="wd-ghostmark" aria-hidden>
                <Icon id={tool} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-medium text-(--stx-text)">Which wallet should these tabs read?</p>
                <p className="mt-0.5 text-[12.5px] text-(--stx-muted)">Any address on Robinhood Chain. Reading needs no signature; the choice stays while you move between tabs.</p>
                <div className="mt-3">
                  <PickBar onPick={pick} />
                </div>
              </div>
            </div>
            <BusyWallets onPick={pick} />
          </section>
        )}
        <div className="stx-body wd-body">{children}</div>
      </div>
    </InDesk.Provider>
  );
}
