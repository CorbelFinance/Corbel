"use client";

/**
 * Wallet · linked wallets: the wallets an address is tied to on chain, drawn around it. A line is $CORBEL sent between
 * two wallets (thicker = more), green when it comes in to the centre, red when it goes out; wallets that share a first
 * gas funder are ringed. Chain data only; for holders from the Plus tier. Inside the Wallet desk it reads the desk's
 * address, and "Map it" moves every tab to the wallet picked.
 */
import { Skel } from "./wallet/Reading";
import { useContext, useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { InDesk } from "./WalletPick";
import { AddrMark } from "./wallet/AddrMark";
import { getAddr, isAddr, onAddr, setAddr } from "./wallet/addr";

type Node = { address: string; center: boolean; contract: boolean | null; funder: string | null; inflow: number; outflow: number };
type Edge = { src: string; dst: string; total: number; count: number; last: number };
type R = { address: string; nodes: Node[]; edges: Edge[]; sharedFunders: { funder: string; wallets: string[] }[]; error?: string; gate?: number };

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const big = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : v.toFixed(0));
const SCAN = "https://robinhoodchain.blockscout.com/address/";
const W = 640, H = 420, CX = W / 2, CY = H / 2;
const IN = "#6fe7a8", OUT = "#ff4560", FUND = "#e3b341", CONTRACT = "#8f9bff";

/** What the map draws, as a sketch without data: shown until the reader may open the real one. */
function Sketch() {
  const ring = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    return { x: 160 + Math.cos(a) * 118, y: 110 + Math.sin(a) * 82, kind: i % 4 === 0 ? "out" : i % 4 === 2 ? "fund" : i === 5 ? "contract" : "in", w: 1 + ((i * 5) % 4) };
  });
  const col = (k: string) => (k === "out" ? OUT : k === "fund" ? FUND : k === "contract" ? CONTRACT : IN);
  return (
    <svg viewBox="0 0 320 220" className="mx-auto w-full max-w-[360px]" aria-hidden>
      <defs>
        <radialGradient id="lk-glow">
          <stop offset="0" stopColor="#ff7aa8" stopOpacity="0.28" />
          <stop offset="1" stopColor="#ff7aa8" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="160" cy="110" r="70" fill="url(#lk-glow)" />
      {ring.map((n, i) => (
        <line key={`l${i}`} x1="160" y1="110" x2={n.x} y2={n.y} stroke={col(n.kind)} strokeOpacity="0.55" strokeWidth={n.w} strokeDasharray={n.kind === "fund" ? "3 4" : undefined} />
      ))}
      {ring.map((n, i) => (
        <g key={`n${i}`}>
          {n.kind === "fund" && <circle cx={n.x} cy={n.y} r="13" fill="none" stroke={FUND} strokeOpacity="0.6" />}
          <rect x={n.x - 8} y={n.y - 8} width="16" height="16" rx="4" fill="#15181d" stroke={col(n.kind)} strokeOpacity="0.7" />
        </g>
      ))}
      <rect x="146" y="96" width="28" height="28" rx="7" fill="#1a0f14" stroke="#ff7aa8" />
      <text x="160" y="114" textAnchor="middle" fontSize="9" fill="#f2f2f2" fontFamily="ui-monospace, monospace">0x…</text>
    </svg>
  );
}

/** Signed out, or signed in below the tier the map needs: what it shows and how to open it, never a bare error. */
function Locked({ gate, who }: { gate: number; who: string }) {
  const keys: [string, string][] = [
    [IN, "sent $CORBEL to this wallet"],
    [OUT, "got $CORBEL from it"],
    [FUND, "had its first gas paid by the same wallet"],
    [CONTRACT, "a contract, not a person"],
  ];
  return (
    <div className="grid items-center gap-6 px-5 py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <Sketch />
      <div>
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold text-(--stx-text)">{gate === 401 ? "Sign in to open the map" : "The map opens from the Plus tier"}</span>
          <span className="wd-tag" data-tone="info">Plus and up</span>
        </p>
        <p className="mt-1 max-w-[34rem] text-[13px] text-(--stx-muted)">
          {gate === 401
            ? `Linked wallets is for $CORBEL holders from the Plus tier. Sign in with your wallet from the top bar and the map opens${isAddr(who) ? ` for ${short(who)}` : ""}.`
            : "This wallet is signed in but its $CORBEL is below the Plus tier. Holding enough for Plus opens the map for any address."}
        </p>
        <ul className="mt-4 space-y-2 text-[12.5px]">
          {keys.map(([c, t]) => (
            <li key={t} className="flex items-center gap-2.5">
              <i className="h-[3px] w-6 rounded-full" style={{ background: c }} />
              <span className="text-(--stx-muted)">{t}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[12px] text-(--stx-dim)">Thicker line, more $CORBEL moved. Chain data only, two steps out at most.</p>
      </div>
    </div>
  );
}

export function LinkedMap() {
  const desk = useContext(InDesk);
  const [q, setQ] = useState("");
  const [r, setR] = useState<R | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const go = async (a = q) => {
    setBusy(true);
    const j = (await fetch(`/api/wallet/linked?a=${encodeURIComponent(a.trim())}`, { cache: "no-store" })
      .then(async (x) => ({ ...((await x.json()) as R), ...(x.status === 401 || x.status === 403 ? { gate: x.status } : {}) }))
      .catch(() => ({ error: "Not answering." }))) as R;
    setR(j);
    setBusy(false);
  };
  // the address the other wallet tabs read opens here too
  useEffect(() => {
    const first = getAddr();
    if (isAddr(first)) void Promise.resolve().then(() => (setQ(first), void go(first)));
    return onAddr((a) => isAddr(a) && (setQ(a), void go(a)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (a: string) => {
    setQ(a);
    if (desk) setAddr(a);
    else void go(a);
  };

  const ring = r && !r.error ? r.nodes.filter((n) => !n.center) : [];
  const pos = new Map<string, { x: number; y: number }>();
  if (r && !r.error) {
    pos.set(r.address, { x: CX, y: CY });
    ring.forEach((n, i) => {
      const a = (i / Math.max(1, ring.length)) * Math.PI * 2 - Math.PI / 2;
      const rad = ring.length > 14 ? (i % 2 ? 175 : 125) : 160;
      pos.set(n.address, { x: CX + Math.cos(a) * rad * 1.35, y: CY + Math.sin(a) * rad });
    });
  }
  const maxT = r && !r.error ? Math.max(1, ...r.edges.map((e) => e.total)) : 1;
  const sharedSet = new Set((r?.sharedFunders ?? []).flatMap((s) => s.wallets));
  // what each linked wallet sent to the centre (in) and got from it (out), from the edges themselves
  const toC = new Map<string, number>(), fromC = new Map<string, number>();
  for (const e of r && !r.error ? r.edges : []) {
    if (e.dst === r!.address) toC.set(e.src, (toC.get(e.src) ?? 0) + e.total);
    if (e.src === r!.address) fromC.set(e.dst, (fromC.get(e.dst) ?? 0) + e.total);
  }
  const inOf = (a: string) => toC.get(a) ?? 0;
  const outOf = (a: string) => fromC.get(a) ?? 0;
  const sorted = ring.slice().sort((a, b) => inOf(b.address) + outOf(b.address) - (inOf(a.address) + outOf(a.address)) || b.inflow + b.outflow - (a.inflow + a.outflow));
  const maxFlow = Math.max(1, ...sorted.map((n) => inOf(n.address) + outOf(n.address)));
  const list = all ? sorted : sorted.slice(0, 8);
  const tin = [...toC.values()].reduce((s, v) => s + v, 0);
  const tout = [...fromC.values()].reduce((s, v) => s + v, 0);
  return (
    <section className="stx-panel overflow-hidden">
      <header className="stx-head">
        <span className="stx-title">Linked wallets</span>
        <span className="stx-note">who it sent $CORBEL to and got it from, and who shares its first gas funder</span>
        {!desk && (
          <form
            className="ml-auto flex min-w-0 flex-1 gap-2 sm:max-w-md"
            onSubmit={(e) => {
              e.preventDefault();
              void go();
            }}
          >
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="0x… any wallet" spellCheck={false} className="h-9 min-w-0 flex-1 rounded-lg border px-3 font-mono text-[13px] text-text outline-none" />
            <button type="submit" disabled={busy} className="wd-go h-9 disabled:opacity-50">
              {busy ? "Reading…" : "Map"}
            </button>
          </form>
        )}
      </header>
      {busy && !r && (
        <p className="px-4 py-10">
          <Skel w="50%" />
        </p>
      )}
      {r?.gate && <Locked gate={r.gate} who={q} />}
      {r?.error && !r.gate && <p className="px-4 py-6 text-[13px] text-(--stx-down)">{r.error}</p>}
      {!r && !busy && <p className="px-4 py-6 text-[13px] text-muted">Pick a wallet above to see who it sent $CORBEL to, who sent it $CORBEL, and which of them share a first gas funder.</p>}
      {r && !r.error && (
        <>
          {r.edges.length === 0 ? (
            <p className="px-4 py-6 text-[13px] text-muted">No $CORBEL moved between this wallet and another in the indexed window.</p>
          ) : (
            <div className="grid border-t border-(--stx-line) lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
              <div className="min-w-0 border-b border-(--stx-line) lg:border-b-0 lg:border-r">
                <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Wallets linked to ${short(r.address)}`}>
                  <defs>
                    <radialGradient id="lm-glow">
                      <stop offset="0" stopColor="#ff7aa8" stopOpacity="0.18" />
                      <stop offset="1" stopColor="#ff7aa8" stopOpacity="0" />
                    </radialGradient>
                  </defs>
                  <circle cx={CX} cy={CY} r={150} fill="url(#lm-glow)" />
                  {r.edges.map((e) => {
                    const a = pos.get(e.src), b = pos.get(e.dst);
                    if (!a || !b) return null;
                    const into = e.dst === r.address, from = e.src === r.address;
                    return <line key={`${e.src}>${e.dst}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={into ? IN : from ? OUT : "#3a4049"} strokeOpacity={0.65} strokeWidth={1 + 5 * Math.sqrt(e.total / maxT)} strokeLinecap="round" />;
                  })}
                  {r.nodes.map((n) => {
                    const p = pos.get(n.address);
                    if (!p) return null;
                    return (
                      <g key={n.address} className={n.center ? undefined : "cursor-pointer"} onClick={n.center ? undefined : () => open(n.address)}>
                        <title>{`${n.address}${n.contract ? " · contract" : ""}${sharedSet.has(n.address) ? " · same first gas funder" : ""}`}</title>
                        {sharedSet.has(n.address) && <circle cx={p.x} cy={p.y} r={n.center ? 19 : 13} fill="none" stroke={FUND} strokeWidth={1.6} strokeDasharray="3 3" />}
                        <circle cx={p.x} cy={p.y} r={n.center ? 13 : 7.5} fill={n.center ? "#ff7aa8" : n.contract ? CONTRACT : "#d9dde3"} stroke="#0b0c0f" strokeWidth={2} />
                        <text x={p.x} y={p.y + (n.center ? 30 : 21)} textAnchor="middle" className="fill-[#8a929d] font-mono text-[10px]">
                          {short(n.address)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-(--stx-line) px-4 py-2 text-[11.5px] text-muted">
                  <span><i className="mr-1.5 inline-block h-0.5 w-4 align-middle" style={{ background: IN }} />$CORBEL in</span>
                  <span><i className="mr-1.5 inline-block h-0.5 w-4 align-middle" style={{ background: OUT }} />$CORBEL out</span>
                  <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: CONTRACT }} />contract</span>
                  <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full border border-dashed align-middle" style={{ borderColor: FUND }} />same first gas funder</span>
                </div>
              </div>
              <div className="min-w-0">
                <div className="grid grid-cols-3 border-b border-(--stx-line)">
                  <div className="stx-cell">
                    <p className="stx-label">Linked</p>
                    <p className="stx-num">{sorted.length}</p>
                    <p className="stx-sub">{`${sorted.filter((n) => n.contract).length} contracts`}</p>
                  </div>
                  <div className="stx-cell">
                    <p className="stx-label">In / out</p>
                    <p className="stx-num text-[17px]">
                      <span className="text-(--stx-up)">{big(tin)}</span>
                      <span className="text-(--stx-dim)"> / </span>
                      <span className="text-(--stx-down)">{big(tout)}</span>
                    </p>
                    <p className="stx-sub">$CORBEL to and from it</p>
                  </div>
                  <div className="stx-cell">
                    <p className="stx-label">Same funder</p>
                    <p className="stx-num">{sharedSet.size}</p>
                    <p className="stx-sub">wallets ringed</p>
                  </div>
                </div>
                <ul>
                  {list.map((n) => {
                    const i = inOf(n.address), o = outOf(n.address), f = i + o;
                    return (
                      <li key={n.address} className="group grid grid-cols-[auto_minmax(0,1fr)_7.5rem_auto] items-center gap-3 border-b border-[rgba(255,255,255,0.035)] px-4 py-2.5 last:border-0 hover:bg-[rgba(255,255,255,0.025)]">
                        <AddrMark address={n.address} size={30} className="rounded-[8px]" />
                        <span className="min-w-0">
                          <a href={SCAN + n.address} target="_blank" rel="noreferrer noopener" className="block truncate font-mono text-[12.5px] text-text hover:underline">{`${short(n.address)} ↗`}</a>
                          <span className="mt-0.5 flex flex-wrap gap-1">
                            {n.contract ? <span className="wd-tag" data-tone="info">contract</span> : <span className="wd-tag" data-tone="dim">wallet</span>}
                            {sharedSet.has(n.address) && <span className="wd-tag" data-tone="mid">same funder</span>}
                          </span>
                        </span>
                        <span className="text-right font-mono text-[12px]">
                          <span className="block">
                            <span className="text-(--stx-up)">{i ? `+${big(i)}` : ""}</span>
                            {i && o ? <span className="text-(--stx-dim)"> · </span> : null}
                            <span className="text-(--stx-down)">{o ? `−${big(o)}` : ""}</span>
                            {!f && <span className="text-(--stx-dim)">via others</span>}
                          </span>
                          <span className="mt-1 flex h-[5px] overflow-hidden rounded-full bg-[#1a1d22]" style={{ width: `${Math.max(12, (f / maxFlow) * 100)}%`, marginLeft: "auto" }}>
                            <i style={{ width: `${f ? (i / f) * 100 : 0}%`, background: IN }} />
                            <i style={{ width: `${f ? (o / f) * 100 : 0}%`, background: OUT }} />
                          </span>
                        </span>
                        <button type="button" onClick={() => open(n.address)} className={cx("wd-ghost h-8 px-2.5 text-[12px]")}>
                          Map it
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {sorted.length > 8 && (
                  <button type="button" onClick={() => setAll((x) => !x)} className="stx-foot w-full text-left hover:text-text">
                    {all ? "Show the largest only" : `Show all ${sorted.length}`}
                  </button>
                )}
              </div>
            </div>
          )}
          <p className="stx-foot">Only $CORBEL transfers and first gas funders, read from the chain. A link is a hint, not proof that one person runs both.</p>
        </>
      )}
    </section>
  );
}
