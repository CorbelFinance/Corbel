"use client";

/**
 * Elysium, as a workspace: every token traded on the chain on the left (busiest, deepest or newest), the token picked
 * in the centre (its contract read from the chain, what its code lets someone do, its pools on every venue), and the
 * network's facts on the right. The analyst (Ask Corbel) reads the same chain.
 */
import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Idle, Instrument, Led } from "./kit";
import { Workspace } from "./Workspace";
import { ElyHolders, ElyRadar, ElySimTable, type ElySim } from "./ElysiumMore";
import { ElyChart, ElyTape, ElyTicket } from "./ElysiumTrade";

const TEAL = "#33bfe0";
type Tok = { address: string; symbol: string; name: string; price: number | null; liquidity: number; volume: number; change: number | null; buys: number; sells: number; pairs: number; venues: string[]; created: number | null };
type Check = { id: string; name: string; result: "pass" | "warn" | "fail" | "unknown"; reason: string };
type Pool = { pair: string; venue: string; kind: string | null; quote: string; liquidity: number; volume: number; price: number | null; buys: number; sells: number; created: number | null };
type Detail = { address: string; block: string; name: string | null; symbol: string | null; supply: number | null; owner: string | null; proxy: string | null; liquidity: number; volume: number; pools: Pool[]; checks: Check[]; sim?: ElySim[]; error?: string };

const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const price = (v: number | null) => (v === null ? "—" : v >= 1 ? `$${v.toFixed(3)}` : `$${v.toPrecision(3)}`);
const ago = (t: number | null) => {
  if (!t) return "—";
  const h = (Date.now() - t) / 3_600_000;
  return h < 48 ? `${Math.max(1, Math.round(h))}h` : `${Math.round(h / 24)}d`;
};
const TONE: Record<Check["result"], string> = { pass: "text-leaf", warn: "text-[#f4c152]", fail: "text-flesh", unknown: "text-muted" };
const EXPLORER = "https://elysium.kinetiq.xyz/explorer";

export function ElysiumDesk() {
  const [rows, setRows] = useState<Tok[] | null>(null);
  const [sort, setSort] = useState<"volume" | "liquidity" | "new">("volume");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // a search from the top bar arrives as ?q=
    const fromQ = new URLSearchParams(location.search).get("q");
    if (fromQ) void Promise.resolve().then(() => setQ(fromQ));
    let live = true;
    const get = () =>
      fetch("/api/elysium/tokens")
        .then((r) => r.json() as Promise<{ rows?: Tok[] }>)
        .then((j) => {
          if (!live) return;
          setRows(j.rows ?? []);
          const fromUrl = new URLSearchParams(location.search).get("token");
          setSel((s) => s ?? fromUrl ?? j.rows?.[0]?.address ?? null);
        })
        .catch(() => live && setRows([]));
    void get();
    const t = setInterval(get, 120_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (!sel) return;
    // the token in the address bar: a shared link opens it, and Ask Corbel starts from it
    const u = new URL(location.href);
    if (u.searchParams.get("token") !== sel) {
      u.searchParams.set("token", sel);
      history.replaceState(null, "", u);
    }
    let live = true;
    void Promise.resolve().then(() => live && setBusy(true));
    fetch(`/api/elysium/token?address=${sel}`)
      .then((r) => r.json() as Promise<Detail>)
      .then((j) => live && setD(j))
      .catch(() => undefined)
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [sel]);

  const list = useMemo(() => {
    const f = (rows ?? []).filter((r) => !q || r.symbol.toLowerCase().includes(q.toLowerCase()) || r.address.includes(q.toLowerCase()));
    return [...f].sort((a, b) => (sort === "volume" ? b.volume - a.volume : sort === "liquidity" ? b.liquidity - a.liquidity : (b.created ?? 0) - (a.created ?? 0)));
  }, [rows, q, sort]);
  const totals = useMemo(() => ({ n: rows?.length ?? 0, vol: (rows ?? []).reduce((s, r) => s + r.volume, 0), liq: (rows ?? []).reduce((s, r) => s + r.liquidity, 0) }), [rows]);

  return (
    <div style={{ ["--ely" as string]: TEAL, ["--pane-hit" as string]: TEAL }}>
      <Workspace
        id="elysium"
        panes={[
          {
            id: "tokens",
            title: "Tokens",
            zone: "left",
            node: (
              <Instrument code="EL-1" title="Every token on Elysium" status={<Led tone={rows?.length ? "on" : "off"} live={!!rows?.length} label={rows ? `${rows.length}` : "…"} />}>
                <div className="space-y-2 border-b border-line p-3">
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Symbol or 0x…" aria-label="Find a token" spellCheck={false} className="h-9 w-full rounded-lg border border-line bg-bg px-2.5 text-[13px] text-text" />
                  <div className="flex gap-1" role="group" aria-label="Sort">
                    {(["volume", "liquidity", "new"] as const).map((s) => (
                      <button key={s} type="button" aria-pressed={sort === s} onClick={() => setSort(s)} className={cx("rounded-md px-2 py-1 text-[12px]", sort === s ? "bg-white/[0.07] text-text" : "text-muted hover:text-text")}>
                        {s === "volume" ? "Busiest" : s === "liquidity" ? "Deepest" : "Newest"}
                      </button>
                    ))}
                  </div>
                </div>
                {rows === null ? (
                  <Idle className="min-h-40">Reading the chain&apos;s markets</Idle>
                ) : (
                  <ul className="max-h-[640px] overflow-y-auto">
                    {list.map((r) => (
                      <li key={r.address}>
                        <button type="button" onClick={() => setSel(r.address)} aria-pressed={sel === r.address} className={cx("grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-2 border-l-2 px-3 py-2 text-left", sel === r.address ? "bg-white/[0.04]" : "border-transparent hover:bg-white/[0.03]")} style={sel === r.address ? { borderColor: TEAL } : undefined}>
                          <span className="truncate text-[13.5px] font-semibold text-text">{r.symbol}</span>
                          <span className="text-right font-mono text-[12.5px] tabular-nums text-text">{price(r.price)}</span>
                          <span className="truncate font-mono text-[11.5px] text-muted">{`${usd(r.volume)} vol · ${usd(r.liquidity)} liq`}</span>
                          <span className={cx("text-right font-mono text-[11.5px] tabular-nums", (r.change ?? 0) >= 0 ? "text-leaf" : "text-flesh")}>{r.change === null ? "" : `${r.change >= 0 ? "+" : ""}${r.change.toFixed(1)}%`}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Instrument>
            ),
          },
          {
            id: "chart",
            title: "Chart",
            zone: "center",
            node: <ElyChart token={sel} symbol={d && !d.error ? d.symbol : null} />,
          },
          {
            id: "token",
            title: "Token",
            zone: "center",
            node: (
              <Instrument code="EL-2" title={d?.symbol ? `${d.symbol}${d.name && d.name !== d.symbol ? ` · ${d.name}` : ""}` : "A token"} busy={busy} status={d && !d.error && <span className="font-mono text-[12px] text-muted">{`block ${Number(d.block).toLocaleString("en-US")}`}</span>} foot={<span>Read from the Elysium chain at the latest block. Pools from the market read of each pair. The sell test is a simulated buy and sell on the deepest pools.</span>}>
                {!d ? (
                  <Idle>{busy ? "Reading the contract" : "Pick a token on the left"}</Idle>
                ) : d.error ? (
                  <Idle>{d.error}</Idle>
                ) : (
                  <div className="space-y-4 p-4">
                    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
                      {[
                        ["Liquidity", usd(d.liquidity)],
                        ["Volume 24h", usd(d.volume)],
                        ["Supply", d.supply === null ? "—" : d.supply.toLocaleString("en-US", { maximumFractionDigits: 0 })],
                        ["Pools", String(d.pools.length)],
                      ].map(([k, v]) => (
                        <div key={k} className="bg-bg px-3 py-2.5">
                          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{k}</p>
                          <p className="mt-1 font-mono text-[17px] tabular-nums text-text">{v}</p>
                        </div>
                      ))}
                    </div>
                    <ol className="divide-y divide-line rounded-xl border border-line">
                      {d.checks.map((c) => (
                        <li key={c.id} className="grid grid-cols-[150px_70px_minmax(0,1fr)] items-baseline gap-3 px-3 py-2.5">
                          <span className="text-[13px] text-text">{c.name}</span>
                          <span className={cx("font-mono text-[11.5px] uppercase tracking-[0.08em]", TONE[c.result])}>{c.result}</span>
                          <span className="break-words text-[13px] text-muted">{c.reason}</span>
                        </li>
                      ))}
                    </ol>
                    <ElySimTable sim={d.sim ?? []} />
                    <div>
                      <p className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">Pools on every venue</p>
                      <table className="mt-2 w-full text-[13px]">
                        <thead>
                          <tr className="text-left font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
                            <th className="py-1 font-normal">Venue</th>
                            <th className="py-1 font-normal">Pair</th>
                            <th className="py-1 text-right font-normal">Liquidity</th>
                            <th className="py-1 text-right font-normal">24h vol</th>
                            <th className="py-1 text-right font-normal">Buys / sells</th>
                            <th className="py-1 text-right font-normal">Age</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.pools.slice(0, 10).map((p) => (
                            <tr key={p.pair} className="border-t border-line">
                              <td className="py-1.5">{`${p.venue}${p.kind ? ` ${p.kind}` : ""}`}</td>
                              <td className="py-1.5 font-mono text-[12px] text-muted">{`${d.symbol ?? "?"}/${p.quote}`}</td>
                              <td className="py-1.5 text-right font-mono tabular-nums">{usd(p.liquidity)}</td>
                              <td className="py-1.5 text-right font-mono tabular-nums">{usd(p.volume)}</td>
                              <td className="py-1.5 text-right font-mono tabular-nums">{`${p.buys} / ${p.sells}`}</td>
                              <td className="py-1.5 text-right font-mono tabular-nums text-muted">{ago(p.created)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {d.pools.length > 10 && <p className="mt-1.5 text-[12px] text-muted">{`and ${d.pools.length - 10} smaller pools`}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2 text-[12.5px]">
                      <a href={`${EXPLORER}/address/${d.address}`} target="_blank" rel="noreferrer" className="rounded-lg border border-line px-3 py-1.5 text-text hover:border-[var(--ely)]">
                        Contract on the explorer ↗
                      </a>
                      {d.owner && (
                        <a href={`${EXPLORER}/address/${d.owner}`} target="_blank" rel="noreferrer" className="rounded-lg border border-line px-3 py-1.5 text-muted hover:text-text">
                          {`Owner ${d.owner.slice(0, 8)}… ↗`}
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </Instrument>
            ),
          },
          {
            id: "holders",
            title: "Holders",
            zone: "center",
            node: <ElyHolders token={sel} />,
          },
          {
            id: "swap",
            title: "Swap",
            zone: "right",
            node: <ElyTicket token={sel} symbol={d && !d.error ? d.symbol : null} />,
          },
          {
            id: "trades",
            title: "Trades",
            zone: "right",
            node: <ElyTape token={sel} symbol={d && !d.error ? d.symbol : null} />,
          },
          {
            id: "radar",
            title: "Radar",
            zone: "left",
            node: <ElyRadar onPick={setSel} />,
          },
          {
            id: "network",
            title: "Network",
            zone: "right",
            node: (
              <Instrument code="EL-3" title="Elysium" status={<Led tone="on" live label="mainnet" />}>
                <dl className="grid grid-cols-2 gap-px bg-line text-[13px]">
                  {[
                    ["Tokens traded", String(totals.n)],
                    ["Volume 24h", usd(totals.vol)],
                    ["Liquidity", usd(totals.liq)],
                    ["Gas", "HYPE"],
                    ["Chain id", "99901"],
                    ["Settles to", "Hyperliquid"],
                  ].map(([k, v]) => (
                    <div key={k} className="bg-bg px-3 py-2">
                      <dt className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{k}</dt>
                      <dd className="mt-0.5 text-text">{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="border-t border-line px-4 py-3 text-[12.5px] leading-relaxed text-muted">An L2 for Hyperliquid, gas paid in HYPE. Ask Corbel (bottom right) reads Elysium too: any token, contract or transaction.</p>
              </Instrument>
            ),
          },
        ]}
      />
    </div>
  );
}
