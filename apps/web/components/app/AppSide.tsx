"use client";

/**
 * Desktop app shell: a left rail with every tool visible (no menus to open), grouped by task, and a token
 * search for the top bar (Ctrl K or /). Phones keep the top menu (AppNav).
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { blockTone, PORTFOLIO_TONE } from "@corbel/config";
import { cx } from "@corbel/ui";
import { NAV_GROUPS } from "./AppNav";
import { NavIcon } from "./NavIcon";
import { pageZoom } from "../../lib/zoom";
import { useNet } from "./useNet";


const FOLD_KEY = "corbel.side.folded";
const WIDTH_KEY = "corbel.side.width";
/** Rail width in px: drag its right edge. Under COMPACT only the icons show. */
const MIN_W = 68, MAX_W = 380, DEF_W = 240, COMPACT = 150;
/** under this the names do not fit: the menu goes to icons instead of showing names cut to a letter */
const SNAP = 200;
const snap = (v: number) => (v < SNAP ? MIN_W : v);
const applyWidth = (w: number) => document.documentElement.style.setProperty("--side", `${w}px`);

/** Each section speaks in the colour of its roadmap block; Overview wears all of them mixed (the tone-mix gradient). */
/** What Corbel runs on Elysium: each one is a panel of the Elysium desk, opened in place (the token stays chosen). */
const ELY = "#33bfe0";
export const ELY_TOOLS = [
  { pane: "tokens", title: "Tokens", text: "Every token traded on Elysium" },
  { pane: "chart", title: "Chart", text: "Candles from every swap on chain" },
  { pane: "token", title: "Token check", text: "Owner, code, liquidity, sell test" },
  { pane: "holders", title: "Holders", text: "Rebuilt from the transfer log" },
  { pane: "swap", title: "Swap", text: "From your wallet, simulated first" },
  { pane: "trades", title: "Trades", text: "Every swap, newest first" },
  { pane: "radar", title: "Radar", text: "New pools, before any market" },
  { pane: "network", title: "Network", text: "Totals and chain facts" },
] as const;

const MIX_STOPS = ["trade", "check", "predict", "agents", "stocks", "wallet", "compute", "earn"].map((id) => blockTone(id)!);
export function ToneMixDefs() {
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      <defs>
        <linearGradient id="tone-mix" x1="0" y1="0" x2="1" y2="1">
          {MIX_STOPS.map((c, i) => <stop key={c + i} offset={`${(i / (MIX_STOPS.length - 1)) * 100}%`} stopColor={c} />)}
        </linearGradient>
      </defs>
    </svg>
  );
}

/** A menu title read on Elysium: its gas coin named as Elysium's. */
const titleOn = (t: string, net: string) => (net === "elysium" ? t.replace(/\bETH\b/g, "HYPE") : t);

export function AppSide() {
  const path = usePathname() ?? "";
  const net = useNet();
  const onEly = path.startsWith("/app/elysium") || net === "elysium";
  const [hash, setHash] = useState("");
  useEffect(() => {
    const on = () => setHash(location.hash);
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, [path]);
  // folded groups are remembered on this device; any group folds, the one you are in too
  const [folded, setFolded] = useState<string[]>([]);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(FOLD_KEY) ?? "[]") as string[];
      void Promise.resolve().then(() => setFolded(v));
    } catch {
      // storage off: everything open
    }
  }, []);
  const [w, setW] = useState(DEF_W);
  const drag = useRef<{ x: number; w: number } | null>(null);
  useEffect(() => {
    try {
      const v = Number(localStorage.getItem(WIDTH_KEY));
      if (v >= MIN_W && v <= MAX_W) void Promise.resolve().then(() => (setW(snap(v)), applyWidth(snap(v))));
    } catch {
      // default width
    }
  }, []);
  const setWidth = (v: number) => {
    const n = snap(Math.round(Math.max(MIN_W, Math.min(MAX_W, v))));
    setW(n);
    applyWidth(n);
    try {
      localStorage.setItem(WIDTH_KEY, String(n));
    } catch {
      // convenience only
    }
  };
  const compact = w < COMPACT;
  // icons only: a group's tools open beside the rail on hover
  const [fly, setFly] = useState<{ id: string; top: number } | null>(null);
  const flyT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flyOpen = (id: string, el: HTMLElement) => {
    if (flyT.current) clearTimeout(flyT.current);
    setFly({ id, top: el.getBoundingClientRect().top / pageZoom() });
  };
  const flyClose = () => {
    if (flyT.current) clearTimeout(flyT.current);
    flyT.current = setTimeout(() => setFly(null), 160);
  };
  const toggle = (id: string) =>
    setFolded((f) => {
      const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify(next));
      } catch {
        // convenience only
      }
      return next;
    });
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-[var(--side)] flex-col border-r border-[#1e1e1f] bg-[#09090a] xl:flex">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the menu: drag, or double-click to switch icons only"
        aria-valuenow={w}
        aria-valuemin={MIN_W}
        aria-valuemax={MAX_W}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, w };
        }}
        onPointerMove={(e) => drag.current && setWidth(drag.current.w + (e.clientX - drag.current.x) / pageZoom())}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => setWidth(compact ? DEF_W : MIN_W)}
        onKeyDown={(e) => (e.key === "ArrowLeft" ? setWidth(w - 20) : e.key === "ArrowRight" ? setWidth(w + 20) : undefined)}
        className="absolute inset-y-0 -right-1 z-50 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-[2px] after:bg-transparent after:transition-colors hover:after:bg-leaf focus-visible:after:bg-leaf"
      />
      <a href="/" className={cx("flex h-16 shrink-0 items-center gap-2.5", compact ? "justify-center" : "px-5")} aria-label="Corbel, home">
        {/* eslint-disable-next-line @next/next/no-img-element -- static mark */}
        <img src="/brand/corbel-logo-128.png" alt="" width={26} height={26} />
        {!compact && <span className="text-[17px] font-semibold tracking-tight text-text">Corbel</span>}
        {!compact && <span title="Corbel is in beta: features change and can break. Start small." className="rounded-md border border-amber/40 bg-amber/10 px-1.5 py-px text-[11px] font-semibold uppercase tracking-[0.08em] text-amber">Beta</span>}
      </a>
      <nav aria-label="App" className={cx("side-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-4", compact ? "px-2" : "px-3")}>
        <a href={onEly ? "/app/trade/terminal" : "/app/overview"} title="Overview" aria-current={path.startsWith("/app/overview") || path.startsWith("/app/elysium") ? "page" : undefined} className={cx("mt-1 flex items-center gap-3 rounded-lg py-2", compact ? "justify-center px-0" : "px-2", path.startsWith("/app/overview") || path.startsWith("/app/elysium") ? "bg-[#181818] text-text" : "text-muted hover:bg-[#131313] hover:text-text")}>
          <ToneMixDefs />
          <NavIcon id="overview" className="h-[22px] w-[22px] shrink-0 text-text" />
          {!compact && <span className="text-[15px] font-semibold text-text">Overview</span>}
        </a>
        {NAV_GROUPS.filter((g) => g.id !== "elysium").map((g) => {
          const here = g.match.some((m) => path.startsWith(m)) || g.items.some((i) => path.startsWith(i.href));
          const open = !folded.includes(g.id);
          if (compact) {
            const first = g.items.find((i) => i.href.startsWith("/app"));
            return (
              <a key={g.id} href={g.soon || !first ? undefined : first.href} aria-label={g.label} style={{ color: blockTone(g.id) }} onMouseEnter={(e) => flyOpen(g.id, e.currentTarget)} onMouseLeave={flyClose} onFocus={(e) => flyOpen(g.id, e.currentTarget)} className={cx("mt-1 grid h-11 place-items-center rounded-lg", g.soon && "opacity-50", here ? "bg-[#181818]" : "hover:bg-[#181818]", fly?.id === g.id && "bg-[#1c1c1c]")}>
                <NavIcon id={g.id} className="h-[22px] w-[22px]" />
              </a>
            );
          }
          if (g.soon)
            return (
              <div key={g.id} className="mt-2 flex cursor-default items-center gap-3 rounded-lg px-2 py-2 first:mt-1" title={`${g.label} opens soon`}>
                <NavIcon id={g.id} className="h-[22px] w-[22px] shrink-0 opacity-60" style={{ color: blockTone(g.id) }} />
                <span className="flex-1 text-[15px] font-semibold text-muted">{g.label}</span>
                <span className="rounded-full border border-line px-1.5 text-[12px] text-muted">soon</span>
              </div>
            );
          const tone = blockTone(g.id);
          return (
          <div key={g.id} className="mt-2 first:mt-1" style={tone ? ({ "--leaf": tone } as React.CSSProperties) : undefined}>
            <button type="button" aria-expanded={open} onClick={() => toggle(g.id)} className="group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-[#181818]">
              <NavIcon id={g.id} className="h-[22px] w-[22px] shrink-0" style={{ color: tone }} />
              <span className="flex-1 text-[15px] font-semibold" style={{ color: tone }}>{g.label}</span>
              <span aria-hidden className={cx("text-[12px] text-muted transition-transform", open ? "rotate-0" : "-rotate-90")}>
                ▾
              </span>
            </button>
            {open && (
            <ul className="ml-[1.2rem] border-l border-[#242424] pl-2">
              {g.items
                .filter((i) => i.href.startsWith("/app"))
                .map((i) => {
                  const on = path.startsWith(i.href);
                  return (
                    <li key={i.href}>
                      <a href={i.href} aria-current={on ? "page" : undefined} className={cx("relative flex h-[34px] items-center gap-2 rounded-lg px-2.5 text-[15.5px] transition-colors", on ? "bg-[#1c1c1c] font-medium text-text" : "text-[#c9ccca] hover:bg-[#181818] hover:text-text")}>
                        {on && <span aria-hidden className="absolute -left-[0.6rem] bottom-1.5 top-1.5 w-0.5 rounded-full bg-leaf" />}
                        <span className="truncate">{titleOn(i.title, net)}</span>
                        {i.tag && <span className="ml-auto rounded-full border border-line px-1.5 text-[12px] text-muted">{i.tag}</span>}
                      </a>
                    </li>
                  );
                })}
            </ul>
            )}
          </div>
          );
        })}
        <div className="mt-4">
          <a href="/app/portfolio" title="Portfolio" className={cx("flex items-center gap-2 rounded-lg py-1.5 text-[14px]", compact ? "justify-center px-0" : "px-2.5", path.startsWith("/app/portfolio") ? "bg-[#181818]" : "hover:bg-[#131313]")} style={{ color: PORTFOLIO_TONE }}>
            <NavIcon id="portfolio" className="h-[22px] w-[22px]" />
            {!compact && <span className="text-[15px] font-semibold">Portfolio</span>}
          </a>
        </div>
      </nav>
      {compact && fly && (() => {
        const g = NAV_GROUPS.find((x) => x.id === fly.id);
        if (!g) return null;
        const tone = blockTone(g.id);
        return (
          <div role="menu" aria-label={g.label} className="side-fly fixed z-[60] w-60 overflow-hidden rounded-xl border border-[#2a2a2a] bg-[#141414] py-1.5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9)]" style={{ left: w + 6, top: Math.max(8, fly.top - 6) }} onMouseEnter={() => flyT.current && clearTimeout(flyT.current)} onMouseLeave={flyClose}>
            <p className="flex items-center gap-2 px-3.5 pb-1.5 pt-1 text-[14px] font-semibold" style={{ color: tone }}>
              {g.label}
              {g.soon && <span className="rounded-full border border-line px-1.5 text-[11px] font-normal text-muted">soon</span>}
            </p>
            {!g.soon &&
              g.items
                .filter((i) => i.href.startsWith("/app"))
                .map((i) => {
                  const on = path.startsWith(i.href);
                  return (
                    <a key={i.href} role="menuitem" href={i.href} className={cx("relative mx-1.5 flex h-[34px] items-center gap-2 rounded-lg px-2.5 text-[15px]", on ? "bg-[#1f1f1f] text-text" : "text-[#c9ccca] hover:bg-[#1a1a1a] hover:text-text")}>
                      {on && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full" style={{ background: tone }} />}
                      <span className="truncate">{titleOn(i.title, net)}</span>
                      {i.tag && <span className="ml-auto rounded-full border border-line px-1.5 text-[11px] text-muted">{i.tag}</span>}
                    </a>
                  );
                })}
          </div>
        );
      })()}
      <button type="button" onClick={() => setWidth(compact ? DEF_W : MIN_W)} title={compact ? "Show the menu with names" : "Icons only: more room for the tool"} aria-label={compact ? "Expand the menu" : "Collapse the menu to icons"} className={cx("mx-2 mb-2 mt-1 flex h-11 shrink-0 items-center gap-2.5 rounded-lg border border-[#2a2a2a] bg-[#171717] text-[14.5px] font-medium text-text transition-colors hover:border-[#3a3a3a] hover:bg-[#1c1c1c]", compact ? "justify-center" : "px-3.5")}>
        <svg viewBox="0 0 24 24" aria-hidden className={cx("h-[18px] w-[18px] transition-transform duration-300", compact && "rotate-180")} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 6 8.5 12l6 6" /><path d="M19 5v14" /></svg>
        {!compact && "Icons only"}
      </button>
      <div className={cx("border-t border-line px-5 py-3 text-[12px] text-muted", compact && "hidden")}>
        <Link href="/docs/overview" className="hover:text-text">
          Docs
        </Link>
        {" · "}
        <Link href="/docs/api" className="hover:text-text">
          API
        </Link>
        {" · "}
        <Link href="/docs/risks" className="hover:text-text">
          Risks
        </Link>
      </div>
    </aside>
  );
}

/** Where an address, a transaction or a ticker can be opened. The palette lists them; Enter takes the first. */
type Go = { group: string; label: string; href: string };
const RECENT_KEY = "corbel.recent";
function targets(v: string, ely = false): Go[] {
  const x = v.trim();
  // on Elysium a token address opens on Elysium first; the Robinhood tools follow under their own heading
  if (ely && /^0x[0-9a-fA-F]{40}$/.test(x)) {
    const e = (label: string, pane: string) => ({ group: "On Elysium", label, href: `/app/elysium?token=${x}#pane-${pane}` });
    return [e("Chart, check, holders and swap", "chart"), e("Token check", "token"), e("Holders", "holders"), ...targets(x).map((g) => ({ ...g, group: `${g.group} · Robinhood Chain` }))];
  }
  if (ely && x && !/^0x/i.test(x)) return [{ group: "On Elysium", label: `Find "${x.slice(0, 24)}" in Elysium tokens`, href: `/app/elysium?q=${encodeURIComponent(x)}#pane-tokens` }, ...targets(x)];
  if (/^0x[0-9a-fA-F]{64}$/.test(x)) return [{ group: "Transaction", label: "Failed sell replay", href: `/app/trust/replay?tx=${x}` }];
  if (/^0x[0-9a-fA-F]{40}$/.test(x)) {
    const t = (label: string, href: string) => ({ group: "As a token", label, href });
    const w = (label: string, href: string) => ({ group: "As a wallet or contract", label, href });
    return [
      t("Chart and trade", `/app/trade/terminal?token=${x}`),
      t("Corbel Check", `/app/trust/check?q=${x}`),
      t("Orders", `/app/trade/orders?token=${x}`),
      w("Address: who it is, what it moved", `/app/trust/address?a=${x}`),
      w("Creator dossier", `/app/trust/creator?address=${x}`),
      w("Portfolio", `/app/portfolio?address=${x}`),
      w("Approvals", `/app/wallet/approvals?address=${x}`),
    ];
  }
  if (!x) return [];
  return [{ group: "Ticker or name", label: `Check "${x.slice(0, 24)}"`, href: `/app/trust/check?q=${encodeURIComponent(x)}` }];
}
const readRecent = (): string[] => {
  try {
    const r = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(r) ? r.filter((a): a is string => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a)).slice(0, 6) : [];
  } catch {
    return [];
  }
};
const keepRecent = (a: string) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([a, ...readRecent().filter((x) => x.toLowerCase() !== a.toLowerCase())].slice(0, 6)));
  } catch {
    /* private window: nothing to remember */
  }
};

/**
 * Ctrl K or "/" opens it. Paste an address and it lists every tool that can open it, as a token and as a wallet; a
 * transaction hash opens the failed-sell replay; anything else is a ticker for the check. The last addresses you opened
 * come back here, so one subject follows you from tab to tab.
 */
export function TokenSearch() {
  const router = useRouter();
  const net0 = useNet();
  const onEly = (usePathname() ?? "").startsWith("/app/elysium") || net0 === "elysium";
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest("input, textarea, select");
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const list = targets(q, onEly);
  const go = (g: Go) => {
    const a = g.href.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/)?.[0];
    if (a) keepRecent(a);
    // the Elysium desk reads its token from the address on load: open it as a page, not a client route
    if (g.href.startsWith("/app/elysium")) location.assign(g.href);
    else router.push(g.href);
    setQ("");
    setOpen(false);
    ref.current?.blur();
  };
  return (
    <div className="relative w-full">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          const g = list[sel] ?? list[0];
          if (g) go(g);
        }}
        className="flex h-10 w-full items-center gap-2 rounded-xl border border-[#242424] bg-[#131313] px-3 focus-within:border-ui/60"
      >
        <span aria-hidden className="text-muted">
          ⌕
        </span>
        <label htmlFor="app-q" className="sr-only">
          Search a token, wallet or transaction
        </label>
        <input
          ref={ref}
          id="app-q"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onFocus={() => {
            setRecent(readRecent());
            setOpen(true);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((i) => Math.min(list.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((i) => Math.max(0, i - 1));
            } else if (e.key === "Escape") ref.current?.blur();
          }}
          role="combobox"
          aria-expanded={open && (list.length > 0 || recent.length > 0)}
          aria-controls="app-q-list"
          placeholder="Token, wallet or tx…"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none placeholder:text-muted"
        />
      </form>
      {open && (list.length > 0 || recent.length > 0) && (
        <div id="app-q-list" role="listbox" className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-xl border border-[#2a2a2a] bg-[#121212] shadow-2xl">
          {list.length ? (
            list.map((g, i) => (
              <div key={g.href}>
                {(i === 0 || list[i - 1]!.group !== g.group) && <p className="px-3 pb-1 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{g.group}</p>}
                <button type="button" role="option" aria-selected={i === sel} onMouseDown={(e) => e.preventDefault()} onClick={() => go(g)} onMouseEnter={() => setSel(i)} className={cx("block w-full px-3 py-2 text-left text-[13.5px]", i === sel ? "bg-white/[0.06] text-text" : "text-muted")}>
                  {g.label}
                </button>
              </div>
            ))
          ) : (
            <>
              <p className="px-3 pb-1 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">Recent</p>
              {recent.map((a) => (
                <button key={a} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(a); setSel(0); }} className="block w-full px-3 py-2 text-left font-mono text-[13px] text-muted hover:bg-white/[0.06] hover:text-text">
                  {`${a.slice(0, 8)}…${a.slice(-6)}`}
                </button>
              ))}
            </>
          )}
          <p className="border-t border-line px-3 py-2 text-[11.5px] text-muted">↑ ↓ to pick · Enter to open · Esc to close</p>
        </div>
      )}
    </div>
  );
}
