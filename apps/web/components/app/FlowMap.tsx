"use client";

/**
 * Who trades where. Three views of the same venue × stock-token links (24h volume):
 *  - Flow: venues on the left, the busiest stock tokens on the right, a ribbon per pair as wide as its volume, with
 *    packets running along the biggest ribbons;
 *  - Matrix: a heat grid of venue × token;
 *  - Split: for each token, how its volume divides between venues (one venue or many).
 * Hover or click a venue or a token to isolate it; the side panel counts what is lit.
 */
import { useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Bay, CountUp, SubTabs } from "./Bay";
import { TokenAvatar } from "./TokenAvatar";

type Stock = { token: string; symbol: string; volume: number; change?: number | null };
type Venue = { id: string; volume: number; liquidity: number; pools: number; stocks: number };
type Link = { venue: string; token: string; volume: number; liquidity: number; pools: number };
type Focus = { kind: "venue" | "stock"; id: string } | null;

const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(0)}`);
const PAL = ["#6fe7a8", "#5cc8e0", "#8f9bff", "#e3b341", "#ff9a5c", "#c77dff", "#ff7d95", "#7fd1b9"];
const VIEWS = [
  { id: "towers", label: "Towers" },
  { id: "flow", label: "Flow" },
  { id: "matrix", label: "Matrix" },
  { id: "split", label: "Split" },
] as const;
const W = 1000, PAD = 8;
// venue marks, kept on our own host; unknown venues fall back to initials
const LOGOS = new Set(["uniswap", "aero", "metric", "ramses", "up", "giga", "alandale", "nami", "abyss", "sheriff", "morpheus", "sushiswap", "robinswap"]);
const logoOf = (id: string) => {
  const k = id.split(" ")[0]!.toLowerCase();
  return LOGOS.has(k) ? `/venues/${k}.png` : null;
};
const initials = (id: string) => id.replace(/[^A-Za-z0-9 ]/g, "").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export function VenueMark({ id, color, size = 18 }: { id: string; color: string; size?: number }) {
  const src = logoOf(id);
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full bg-[#0b1214]" style={{ width: size, height: size, boxShadow: `0 0 0 1.5px ${color}` }} />
  ) : (
    <span className="grid shrink-0 place-items-center rounded-full font-mono text-[12px] font-semibold" style={{ width: size, height: size, color, boxShadow: `0 0 0 1.5px ${color}`, background: "#0b1214" }}>
      {initials(id)}
    </span>
  );
}

export function FlowMap({ stocks, venues, links, grown }: { stocks: Stock[]; venues: Venue[]; links: Link[]; grown: boolean }) {
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("towers");
  const [focus, setFocus] = useState<Focus>(null);
  const [hover, setHover] = useState<Focus>(null);
  const act = hover ?? focus;
  // the flow is drawn for wide screens; a phone opens on the split, which reads at any width
  useEffect(() => {
    if (window.matchMedia("(max-width: 639px)").matches) void Promise.resolve().then(() => setView("split"));
  }, []);

  const g = useMemo(() => {
    const vs = venues.filter((v) => v.volume > 0).slice(0, 8);
    const top = stocks.filter((s) => s.volume > 0).slice(0, 14);
    const key = (t: string) => t.toLowerCase();
    const tset = new Set(top.map((s) => key(s.token)));
    const vset = new Set(vs.map((v) => v.id));
    const ls = links.filter((l) => vset.has(l.venue) && tset.has(key(l.token)) && l.volume > 0).map((l) => ({ ...l, token: key(l.token) }));
    const color = new Map(vs.map((v, i) => [v.id, PAL[i % PAL.length]!]));
    const vSum = new Map(vs.map((v) => [v.id, ls.filter((l) => l.venue === v.id).reduce((a, l) => a + l.volume, 0)]));
    const sSum = new Map(top.map((s) => [key(s.token), ls.filter((l) => l.token === key(s.token)).reduce((a, l) => a + l.volume, 0)]));
    const total = ls.reduce((a, l) => a + l.volume, 0) || 1;
    // sankey geometry: node heights share the column height, ribbons stack inside each node in the other side's order
    const H = Math.max(440, top.length * 34, vs.length * 44);
    const col = (ids: string[], sum: Map<string, number>) => {
      const room = H - PAD * (ids.length - 1);
      const pos = new Map<string, { y: number; h: number }>();
      let y = 0;
      for (const id of ids) {
        const h = Math.max(4, ((sum.get(id) ?? 0) / total) * room);
        pos.set(id, { y, h });
        y += h + PAD;
      }
      const k = H / Math.max(H, y - PAD);
      for (const p of pos.values()) {
        p.y *= k;
        p.h *= k;
      }
      return pos;
    };
    const vpos = col(vs.map((v) => v.id), vSum);
    const spos = col(top.map((s) => key(s.token)), sSum);
    const vOrder = vs.map((v) => v.id), sOrder = top.map((s) => key(s.token));
    const vOff = new Map(vOrder.map((id) => [id, 0])), sOff = new Map(sOrder.map((id) => [id, 0]));
    const X1 = 210, X2 = 760;
    const ribbons = [...ls]
      .sort((a, b) => vOrder.indexOf(a.venue) - vOrder.indexOf(b.venue) || sOrder.indexOf(a.token) - sOrder.indexOf(b.token))
      .map((l) => {
        const vp = vpos.get(l.venue)!, sp = spos.get(l.token)!;
        const hv = (l.volume / (vSum.get(l.venue) || 1)) * vp.h, hs = (l.volume / (sSum.get(l.token) || 1)) * sp.h;
        const y1 = vp.y + vOff.get(l.venue)!, y2 = sp.y + sOff.get(l.token)!;
        vOff.set(l.venue, vOff.get(l.venue)! + hv);
        sOff.set(l.token, sOff.get(l.token)! + hs);
        const m = (X1 + X2) / 2;
        const d = `M${X1},${y1} C${m},${y1} ${m},${y2} ${X2},${y2} L${X2},${y2 + hs} C${m},${y2 + hs} ${m},${y1 + hv} ${X1},${y1 + hv} Z`;
        const c = `M${X1},${y1 + hv / 2} C${m},${y1 + hv / 2} ${m},${y2 + hs / 2} ${X2},${y2 + hs / 2}`;
        return { l, d, c, w: Math.min(hv, hs) };
      });
    const maxL = Math.max(...ls.map((l) => l.volume), 1);
    // label rows: at each node's middle, pushed apart to at least `gap`, then pulled back inside the column
    const spread = (ids: string[], pos: Map<string, { y: number; h: number }>, gap: number) => {
      const ys = ids.map((id) => pos.get(id)!.y + pos.get(id)!.h / 2);
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i]!, ys[i - 1]! + gap);
      let lim = H - gap / 2;
      for (let i = ys.length - 1; i >= 0; i--) {
        ys[i] = Math.min(ys[i]!, lim);
        lim = ys[i]! - gap;
      }
      return new Map(ids.map((id, i) => [id, ys[i]!]));
    };
    const vLab = spread(vOrder, vpos, 38);
    const sLab = spread(sOrder, spos, 26);
    return { vs, top, ls, color, vSum, sSum, total, H, vpos, spos, ribbons, X1, X2, maxL, vLab, sLab };
  }, [stocks, venues, links]);

  const lit = (l: { venue: string; token: string }) => !act || (act.kind === "venue" ? l.venue === act.id : l.token === act.id);
  const sel = g.ls.filter(lit);
  const selVol = sel.reduce((a, l) => a + l.volume, 0), selLiq = sel.reduce((a, l) => a + l.liquidity, 0), selPools = sel.reduce((a, l) => a + l.pools, 0);
  const sym = (t: string) => g.top.find((s) => s.token.toLowerCase() === t)?.symbol ?? "?";
  const label = act ? (act.kind === "venue" ? act.id : sym(act.id)) : "Every venue";
  const pick = (f: NonNullable<Focus>) => setFocus(focus && focus.kind === f.kind && focus.id === f.id ? null : f);
  const nodeOn = (kind: "venue" | "stock", id: string) => !act || (act.kind === kind ? act.id === id : g.ls.some((l) => lit(l) && (kind === "venue" ? l.venue === id : l.token === id)));
  const topLinks = [...sel].sort((a, b) => b.volume - a.volume).slice(0, 5);

  return (
    <Bay tone="ice" kicker="Venues" title="Who trades where" right={<SubTabs label="View" value={view} onChange={setView} tabs={VIEWS} />} foot={<span>{`24h volume of the ${g.top.length} busiest stock tokens on the ${g.vs.length} busiest venues. Hover to look, click to pin.`}</span>}>
      <div className="grid gap-4 px-5 pb-5 lg:grid-cols-[minmax(0,1fr)_15rem]" onMouseLeave={() => setHover(null)}>
        <div key={view} className="pane-in min-w-0 overflow-hidden rounded-2xl bg-(--bay-bg2)">
          {view === "towers" && <Towers g={g} lit={lit} nodeOn={nodeOn} setHover={setHover} pick={pick} act={act} grown={grown} />}

          {view === "flow" && <FlowSankey g={g} lit={lit} nodeOn={nodeOn} setHover={setHover} pick={pick} act={act} grown={grown} />}

          {view === "matrix" && (
            <div className="overflow-x-auto p-3">
              <table className="w-full min-w-[620px] border-separate border-spacing-[3px] text-[12px]">
                <thead>
                  <tr>
                    <th />
                    {g.vs.map((v) => (
                      <th key={v.id} scope="col" className="pb-1 font-normal">
                        <button type="button" onMouseEnter={() => setHover({ kind: "venue", id: v.id })} onClick={() => pick({ kind: "venue", id: v.id })} className={cx("w-full truncate rounded-md px-1 py-1 text-center", nodeOn("venue", v.id) ? "text-text" : "text-[#5d6b64]")}>
                          <span className="mx-auto mb-1 block w-fit">
                            <VenueMark id={v.id} color={g.color.get(v.id)!} size={20} />
                          </span>
                          {v.id}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {g.top.map((s, r) => {
                    const id = s.token.toLowerCase();
                    return (
                      <tr key={id}>
                        <th scope="row" className="pr-2 text-left font-normal">
                          <button type="button" onMouseEnter={() => setHover({ kind: "stock", id })} onClick={() => pick({ kind: "stock", id })} className={cx("flex items-center gap-2 font-mono", nodeOn("stock", id) ? "text-text" : "text-[#5d6b64]")}>
                            <TokenAvatar address={s.token} symbol={s.symbol} stock size={16} />
                            {s.symbol}
                          </button>
                        </th>
                        {g.vs.map((v, c) => {
                          const l = g.ls.find((x) => x.venue === v.id && x.token === id);
                          const k = l ? Math.log10(1 + l.volume) / Math.log10(1 + g.maxL) : 0;
                          const on = l && lit(l);
                          return (
                            <td key={v.id} title={l ? `${s.symbol} on ${v.id}: ${usd(l.volume)} volume, ${usd(l.liquidity)} liquidity` : `${s.symbol} has no pool on ${v.id}`} className="tile-in h-8 rounded-md text-center font-mono transition-opacity" style={{ background: l ? `color-mix(in srgb, ${g.color.get(v.id)} ${Math.round(10 + k * 70)}%, #0b1214)` : "#0f1a1d", opacity: !act || on ? 1 : 0.25, color: k > 0.55 ? "#061012" : "#cfe3e6", animationDelay: `${(r + c) * 0.015}s` }}>
                              {l ? usd(l.volume) : ""}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {view === "split" && (
            <ul className="space-y-2.5 p-4">
              {g.top.map((s, i) => {
                const id = s.token.toLowerCase();
                const parts = g.ls.filter((l) => l.token === id).sort((a, b) => b.volume - a.volume);
                const sum = g.sSum.get(id) || 1;
                const lead = parts[0];
                return (
                  <li key={id} onMouseEnter={() => setHover({ kind: "stock", id })} onClick={() => pick({ kind: "stock", id })} className={cx("grid cursor-pointer grid-cols-[6rem_minmax(0,1fr)_7.5rem] items-center gap-3 text-[12.5px] transition-opacity", !nodeOn("stock", id) && "opacity-30")}>
                    <span className="flex items-center gap-2 font-mono text-text">
                      <TokenAvatar address={s.token} symbol={s.symbol} stock size={18} />
                      {s.symbol}
                    </span>
                    <span className="bar-grow flex h-4 overflow-hidden rounded-md" style={{ animationDelay: `${i * 0.04}s` }}>
                      {parts.map((p) => (
                        <span key={p.venue} title={`${p.venue}: ${usd(p.volume)} (${((p.volume / sum) * 100).toFixed(0)}%)`} className="h-full border-r border-[#0b1214] last:border-0" style={{ width: `${(p.volume / sum) * 100}%`, background: g.color.get(p.venue) }} />
                      ))}
                    </span>
                    <span className="text-right tabular-nums text-[12px] text-muted">{lead ? `${parts.length} ${parts.length === 1 ? "venue" : "venues"} · ${((lead.volume / sum) * 100).toFixed(0)}% top` : ""}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <aside className="flex flex-col rounded-2xl bg-(--bay-bg2) p-4">
          <p className="text-[12px] text-muted">{focus ? "Pinned" : hover ? "Looking at" : "Showing"}</p>
          <p className="mt-0.5 flex items-center gap-2 truncate text-[18px] font-semibold text-text">
            {act?.kind === "venue" && <VenueMark id={act.id} color={g.color.get(act.id)!} size={22} />}
            {label}
          </p>
          <div className="mt-4">
            <p className="text-[12px] text-muted">24h volume</p>
            <p className="font-mono text-[24px] text-text">
              <CountUp value={selVol} fmt={usd} />
            </p>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[#0b1214]">
              <span className="block h-full rounded-full bg-(--bay-acc) transition-[width] duration-500" style={{ width: `${(selVol / g.total) * 100}%` }} />
            </span>
            <p className="mt-1 font-mono text-[12px] text-muted">{`${((selVol / g.total) * 100).toFixed(0)}% of what is drawn`}</p>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3">
            {(
              [
                ["Liquidity", selLiq, usd],
                ["Pools", selPools, (x: number) => `${Math.round(x)}`],
              ] as const
            ).map(([k, v, f]) => (
              <div key={k}>
                <dt className="text-[12px] text-muted">{k}</dt>
                <dd className="font-mono text-[17px] text-text">
                  <CountUp value={v} fmt={f} />
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-[12px] text-muted">Biggest links</p>
          <ul className="mt-1.5 space-y-1.5">
            {topLinks.map((l) => (
              <li key={`${l.venue}-${l.token}`} className="flex items-center gap-2 text-[12px]">
                <VenueMark id={l.venue} color={g.color.get(l.venue)!} size={16} />
                <span className="truncate text-text">{`${sym(l.token)} · ${l.venue}`}</span>
                <span className="ml-auto font-mono text-muted">{usd(l.volume)}</span>
              </li>
            ))}
          </ul>
          {focus && (
            <button type="button" onClick={() => setFocus(null)} className="mt-auto w-full rounded-lg border border-(--bay-edge) py-1.5 text-[12px] text-text transition-colors hover:border-(--bay-acc)">
              Show everything
            </button>
          )}
        </aside>
      </div>
    </Bay>
  );
}

/**
 * Flow: venues on the left, the busiest stock tokens on the right, one ribbon per venue × token pair.
 *  - Widths on a square-root scale, so one giant pair cannot swallow the chart and small venues stay visible; every
 *    number shown is exact.
 *  - Tokens are ordered by where their volume comes from (the weighted average venue row), which uncrosses ribbons.
 *  - Each ribbon fades from its venue's colour into the token's colour (green rose today, red fell, grey unknown).
 *  - The biggest pairs carry their value on the ribbon and a few light particles moving at a speed set by volume.
 *  - Hover a ribbon, a venue or a token to light it; click to pin.
 */
function FlowSankey({ g, lit, nodeOn, setHover, pick, act, grown }: { g: G; lit: (l: { venue: string; token: string }) => boolean; nodeOn: (k: "venue" | "stock", id: string) => boolean; setHover: (f: Focus) => void; pick: (f: NonNullable<Focus>) => void; act: Focus; grown: boolean }) {
  const [hl, setHl] = useState<string | null>(null);
  const [still, setStill] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => setStill(window.matchMedia("(prefers-reduced-motion: reduce)").matches));
  }, []);
  const f = useMemo(() => {
    const H = 600, GAP = 12, X1 = 250, X2 = 742, NW = 7;
    const wOf = (v: number) => Math.sqrt(Math.max(0, v));
    const vIdx = new Map(g.vs.map((v, i) => [v.id, i]));
    const tk = (t: string) => t.toLowerCase();
    // tokens in the order of their weighted average venue row: fewer crossings
    const bary = new Map(
      g.top.map((s) => {
        const ls = g.ls.filter((l) => l.token === tk(s.token));
        const sw = ls.reduce((a, l) => a + wOf(l.volume), 0) || 1;
        return [tk(s.token), ls.reduce((a, l) => a + (vIdx.get(l.venue) ?? 0) * wOf(l.volume), 0) / sw] as const;
      }),
    );
    const tOrder = [...g.top].sort((a, b) => (bary.get(tk(a.token)) ?? 0) - (bary.get(tk(b.token)) ?? 0) || b.volume - a.volume);
    const vW = new Map(g.vs.map((v) => [v.id, g.ls.filter((l) => l.venue === v.id).reduce((a, l) => a + wOf(l.volume), 0)]));
    const tW = new Map(tOrder.map((s) => [tk(s.token), g.ls.filter((l) => l.token === tk(s.token)).reduce((a, l) => a + wOf(l.volume), 0)]));
    const vVol = new Map(g.vs.map((v) => [v.id, g.ls.filter((l) => l.venue === v.id).reduce((a, l) => a + l.volume, 0)]));
    const tVol = new Map(tOrder.map((s) => [tk(s.token), g.ls.filter((l) => l.token === tk(s.token)).reduce((a, l) => a + l.volume, 0)]));
    const total = g.ls.reduce((a, l) => a + l.volume, 0) || 1;
    const sumW = g.ls.reduce((a, l) => a + wOf(l.volume), 0) || 1;
    const scaleFor = (n: number) => (H - GAP * (n - 1)) / sumW;
    const k = Math.min(scaleFor(g.vs.length), scaleFor(tOrder.length));
    const place = (ids: string[], w: Map<string, number>) => {
      const used = ids.reduce((a, id) => a + (w.get(id) ?? 0) * k, 0) + GAP * (ids.length - 1);
      let y = (H - used) / 2;
      const pos = new Map<string, { y: number; h: number }>();
      for (const id of ids) {
        const h = Math.max(2, (w.get(id) ?? 0) * k);
        pos.set(id, { y, h });
        y += h + GAP;
      }
      return pos;
    };
    const vpos = place(g.vs.map((v) => v.id), vW);
    const tpos = place(tOrder.map((s) => tk(s.token)), tW);
    const tRow = new Map(tOrder.map((s, i) => [tk(s.token), i]));
    const vOff = new Map(g.vs.map((v) => [v.id, 0])), tOff = new Map(tOrder.map((s) => [tk(s.token), 0]));
    const m1 = X1 + (X2 - X1) * 0.42, m2 = X1 + (X2 - X1) * 0.58;
    const ribbons = [...g.ls]
      .sort((a, b) => (vIdx.get(a.venue)! - vIdx.get(b.venue)!) || tRow.get(a.token)! - tRow.get(b.token)!)
      .map((l) => {
        const h = wOf(l.volume) * k;
        const vp = vpos.get(l.venue)!, tp = tpos.get(l.token)!;
        const y1 = vp.y + vOff.get(l.venue)!, y2 = tp.y + tOff.get(l.token)!;
        vOff.set(l.venue, vOff.get(l.venue)! + h);
        tOff.set(l.token, tOff.get(l.token)! + h);
        // a hair of space between ribbons sharing a node, so each reads as its own stream
        const gp = Math.min(1.2, h * 0.25), a1 = y1 + gp / 2, a2 = y2 + gp / 2, hh = Math.max(0.6, h - gp);
        return {
          l,
          h,
          y1,
          y2,
          d: `M${X1},${a1} C${m1},${a1} ${m2},${a2} ${X2},${a2} L${X2},${a2 + hh} C${m2},${a2 + hh} ${m1},${a1 + hh} ${X1},${a1 + hh} Z`,
          top: `M${X1},${a1} C${m1},${a1} ${m2},${a2} ${X2},${a2}`,
          bot: `M${X1},${a1 + hh} C${m1},${a1 + hh} ${m2},${a2 + hh} ${X2},${a2 + hh}`,
          mid: `M${X1},${y1 + h / 2} C${m1},${y1 + h / 2} ${m2},${y2 + h / 2} ${X2},${y2 + h / 2}`,
        };
      });
    // byproduct ordering for the back-to-front draw: small ribbons on top, so they stay visible
    const draw = [...ribbons].sort((a, b) => b.h - a.h);
    const lead = [...ribbons].sort((a, b) => b.l.volume - a.l.volume).slice(0, 6);
    // label rows outside each column, pushed apart so they never overlap
    const spread = (ys: number[], gap: number) => {
      const out = [...ys];
      for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i]!, out[i - 1]! + gap);
      const over = out.length ? out[out.length - 1]! - (H - 8) : 0;
      if (over > 0) for (let i = 0; i < out.length; i++) out[i]! -= over;
      for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i]!, out[i + 1]! - gap);
      return out;
    };
    const vLab = spread(g.vs.map((v) => vpos.get(v.id)!.y + vpos.get(v.id)!.h / 2), 40);
    const tLab = spread(tOrder.map((s) => tpos.get(tk(s.token))!.y + tpos.get(tk(s.token))!.h / 2), 36);
    const UNITS = [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000];
    const unit = UNITS.find((u) => total / u <= 60) ?? UNITS[UNITS.length - 1]!;
    return { H, X1, X2, NW, ribbons, draw, lead, vpos, tpos, tOrder, vVol, tVol, total, vLab, tLab, unit };
  }, [g]);
  const tCol = (ch: number | null | undefined) => (ch == null ? "#8a929d" : ch >= 0 ? "#6fe7a8" : "#ff4560");
  const key = (l: { venue: string; token: string }) => `${l.venue}|${l.token}`;
  const hot = hl ? f.ribbons.find((r) => key(r.l) === hl) : null;
  return (
    <svg viewBox={`0 0 ${W} ${f.H + 44}`} className="block h-auto w-full" role="img" aria-label="Volume from each venue to each stock token">
      <defs>
        {f.ribbons.map((r) => (
          <linearGradient key={key(r.l)} id={`fx-${key(r.l).replace(/[^a-z0-9]/gi, "")}`} gradientUnits="userSpaceOnUse" x1={f.X1} y1={0} x2={f.X2} y2={0}>
            <stop offset="0" stopColor={g.color.get(r.l.venue)} stopOpacity="0.95" />
            <stop offset="0.4" stopColor={g.color.get(r.l.venue)} stopOpacity="0.3" />
            <stop offset="0.6" stopColor={tCol(g.top.find((s) => s.token.toLowerCase() === r.l.token)?.change)} stopOpacity="0.3" />
            <stop offset="1" stopColor={tCol(g.top.find((s) => s.token.toLowerCase() === r.l.token)?.change)} stopOpacity="0.95" />
          </linearGradient>
        ))}
        <filter id="fx-glow" x="-200%" y="-200%" width="500%" height="500%">
          <feGaussianBlur stdDeviation="2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <g transform="translate(0 32)">
        {/* column guides and heads */}
        <line x1={f.X1 + 0.5} x2={f.X1 + 0.5} y1={-14} y2={f.H + 4} stroke="rgba(255,255,255,0.06)" />
        <line x1={f.X2 + f.NW - 0.5} x2={f.X2 + f.NW - 0.5} y1={-14} y2={f.H + 4} stroke="rgba(255,255,255,0.06)" />
        <text x={f.X1 - f.NW} y={-22} textAnchor="end" className="fill-(--stx-dim) text-[10px] tracking-[0.12em]">
          VENUES
        </text>
        <text x={f.X2} y={-22} className="fill-(--stx-dim) text-[10px] tracking-[0.12em]">
          STOCK TOKENS
        </text>
        {/* ribbons: screen blending, so where flows cross they brighten instead of turning to mud */}
        <g style={{ mixBlendMode: "screen", isolation: "isolate" }}>
        {f.draw.map((r, i) => {
          const on = lit(r.l);
          const id = `fx-${key(r.l).replace(/[^a-z0-9]/gi, "")}`;
          const isHl = hl === key(r.l);
          return (
            <g key={key(r.l)}>
            <path
              d={r.d}
              fill={`url(#${id})`}
              fillOpacity={isHl ? 1 : !on ? 0.06 : hl ? 0.2 : act ? 0.9 : r.l.volume / f.total < 0.01 ? 0.3 : r.l.volume / f.total < 0.04 ? 0.55 : 0.8}
              stroke="none"
              className="cursor-pointer"
              onMouseEnter={() => setHl(key(r.l))}
              onMouseLeave={() => setHl(null)}
              onClick={() => pick({ kind: "venue", id: r.l.venue })}
              style={{ opacity: grown ? 1 : 0, transition: `fill-opacity .25s, opacity .9s ease ${Math.min(i, 40) * 18}ms` }}
            />
            {on && r.h > 2.5 && (
              <>
                <path d={r.top} fill="none" stroke={`url(#${id})`} strokeWidth={0.8} strokeOpacity={isHl ? 1 : 0.55} className="pointer-events-none" />
                <path d={r.bot} fill="none" stroke={`url(#${id})`} strokeWidth={0.6} strokeOpacity={isHl ? 0.9 : 0.3} className="pointer-events-none" />
              </>
            )}
            </g>
          );
        })}
        </g>
        {/* money moving: each dot is one fixed amount of today's volume, all at one speed, so a ribbon's density is its volume */}
        {!still &&
          grown &&
          f.ribbons
            .filter((r) => lit(r.l))
            .flatMap((r) => {
              const n = Math.min(10, Math.round(r.l.volume / f.unit));
              const c = tCol(g.top.find((s) => s.token.toLowerCase() === r.l.token)?.change);
              return Array.from({ length: n }, (_, i) => (
                <circle key={`${key(r.l)}-${i}`} r={2.1} fill={c} stroke="#07080a" strokeWidth={0.6} className="pointer-events-none">
                  <animateMotion dur="7s" begin={`-${((i / n) * 7).toFixed(2)}s`} repeatCount="indefinite" path={r.mid} />
                </circle>
              ));
            })}
        {/* the value on the biggest ribbons, where they are widest */}
        {f.lead.filter((r, i, all) => r.h >= 11 && all.slice(0, i).every((o) => Math.abs(o.y1 + o.h / 2 - (r.y1 + r.h / 2)) > 22)).map((r) => {
          if (!lit(r.l)) return null;
          const y = r.y1 + r.h / 2;
          const t = `${usd(r.l.volume)}`;
          return (
            <g key={`v-${key(r.l)}`} className="pointer-events-none">
              <rect x={f.X1 + 14} y={y - 9} width={t.length * 6.8 + 12} height={18} rx={9} fill="rgba(7,8,10,0.78)" stroke="rgba(255,255,255,0.12)" />
              <text x={f.X1 + 20} y={y + 4} className="fill-text font-mono text-[11px] font-semibold">
                {t}
              </text>
            </g>
          );
        })}
        {/* venues */}
        {g.vs.map((v, i) => {
          const p = f.vpos.get(v.id)!;
          const ly = f.vLab[i]!;
          const c = g.color.get(v.id)!;
          return (
            <g key={v.id} className="cursor-pointer" opacity={nodeOn("venue", v.id) ? 1 : 0.3} onMouseEnter={() => setHover({ kind: "venue", id: v.id })} onClick={() => pick({ kind: "venue", id: v.id })}>
              <rect x={f.X1 - f.NW - 3} y={p.y - 1} width={f.NW + 6} height={p.h + 2} rx={4} fill={c} opacity={0.18} filter="url(#fx-glow)" />
              <rect x={f.X1 - f.NW} y={p.y} width={f.NW} height={p.h} rx={2} fill={c} />
              <rect x={f.X1 - f.NW} y={p.y} width={2} height={p.h} rx={1} fill="#fff" opacity={0.4} />
              <rect x={0} y={ly - 18} width={f.X1 - 14} height={36} fill="transparent" />
              <path d={`M${f.X1 - f.NW - 4},${p.y + p.h / 2} C${f.X1 - 30},${p.y + p.h / 2} ${f.X1 - 30},${ly} ${f.X1 - 44},${ly}`} fill="none" stroke={c} strokeOpacity=".45" />
              <foreignObject x={f.X1 - 70} y={ly - 12} width={24} height={24}>
                <VenueMark id={v.id} color={c} size={22} />
              </foreignObject>
              <text x={f.X1 - 78} y={ly - 2} textAnchor="end" className="fill-text text-[12.5px] font-medium">
                {v.id}
              </text>
              <text x={f.X1 - 78} y={ly + 13} textAnchor="end" className="fill-(--stx-muted) font-mono text-[11px]">
                {`${usd(f.vVol.get(v.id) ?? 0)} · ${(((f.vVol.get(v.id) ?? 0) / f.total) * 100).toFixed(0)}%`}
              </text>
            </g>
          );
        })}
        {/* tokens */}
        {f.tOrder.map((s, i) => {
          const id = s.token.toLowerCase();
          const p = f.tpos.get(id)!;
          const ly = f.tLab[i]!;
          const c = tCol(s.change);
          return (
            <g key={id} className="cursor-pointer" opacity={nodeOn("stock", id) ? 1 : 0.3} onMouseEnter={() => setHover({ kind: "stock", id })} onClick={() => pick({ kind: "stock", id })}>
              <rect x={f.X2 - 3} y={p.y - 1} width={f.NW + 6} height={p.h + 2} rx={4} fill={c} opacity={0.18} filter="url(#fx-glow)" />
              <rect x={f.X2} y={p.y} width={f.NW} height={p.h} rx={2} fill={c} />
              <rect x={f.X2 + f.NW - 2} y={p.y} width={2} height={p.h} rx={1} fill="#fff" opacity={0.35} />
              <rect x={f.X2 + f.NW} y={ly - 16} width={W - f.X2 - f.NW} height={32} fill="transparent" />
              <path d={`M${f.X2 + f.NW + 4},${p.y + p.h / 2} C${f.X2 + 26},${p.y + p.h / 2} ${f.X2 + 26},${ly} ${f.X2 + 38},${ly}`} fill="none" stroke={c} strokeOpacity=".4" />
              <foreignObject x={f.X2 + 42} y={ly - 12} width={24} height={24}>
                <TokenAvatar address={s.token} symbol={s.symbol} stock size={24} className="!rounded-full" />
              </foreignObject>
              <text x={f.X2 + 74} y={ly - 1} className="fill-text font-mono text-[12.5px] font-semibold">
                {s.symbol}
              </text>
              <text x={f.X2 + 74} y={ly + 13} className="fill-(--stx-muted) font-mono text-[11px]">
                {usd(f.tVol.get(id) ?? 0)}
              </text>
              {s.change != null && (
                <text x={W - 4} y={ly + 5} textAnchor="end" className="font-mono text-[11.5px] font-semibold" fill={c}>
                  {`${s.change >= 0 ? "▲" : "▼"} ${Math.abs(s.change).toFixed(1)}%`}
                </text>
              )}
            </g>
          );
        })}
        {/* the hovered pair, said in words in the middle */}
        {hot && (
          <g className="pointer-events-none">
            <rect x={(f.X1 + f.X2) / 2 - 150} y={-30} width={300} height={24} rx={12} fill="rgba(7,8,10,0.92)" stroke="rgba(255,255,255,0.15)" />
            <text x={(f.X1 + f.X2) / 2} y={-14} textAnchor="middle" className="fill-text text-[11.5px]">
              {`${g.top.find((s) => s.token.toLowerCase() === hot.l.token)?.symbol ?? "?"} on ${hot.l.venue} · ${usd(hot.l.volume)} · ${(((hot.l.volume || 0) / (f.tVol.get(hot.l.token) || 1)) * 100).toFixed(0)}% of its volume`}
            </text>
          </g>
        )}
      </g>
      <text x={W - 4} y={f.H + 42} textAnchor="end" className="fill-(--stx-dim) text-[10.5px]">
        {`each moving dot = ${usd(f.unit)} of today's volume, coloured by the token's day · ribbon width on a square-root scale · every number is exact`}
      </text>
    </svg>
  );
}

type G = {
  vs: Venue[];
  top: Stock[];
  ls: Link[];
  color: Map<string, string>;
  maxL: number;
};

/**
 * Towers: the venue × token grid in isometric 3D. Each bar stands on its cell as tall as the pair's 24h volume (log
 * scale, so a small venue still shows); venues run down the left edge with their marks, tokens down the right.
 * Painted back to front so nearer bars cover farther ones; a hovered venue or token keeps its row lit.
 */
function Towers({ g, lit, nodeOn, setHover, pick, act, grown }: { g: G; lit: (l: { venue: string; token: string }) => boolean; nodeOn: (k: "venue" | "stock", id: string) => boolean; setHover: (f: Focus) => void; pick: (f: NonNullable<Focus>) => void; act: Focus; grown: boolean }) {
  const nv = g.vs.length, nt = g.top.length;
  const cw = Math.min(32, 600 / Math.max(1, nv + nt)), chh = cw / 2;
  const ox = 250 + nv * cw, oy = 200, TALL = 190;
  const P = (i: number, j: number) => [ox + (j - i) * cw, oy + (i + j) * chh] as const;
  const cells: { i: number; j: number; l: Link | undefined }[] = [];
  for (let i = 0; i < nv; i++) for (let j = 0; j < nt; j++) cells.push({ i, j, l: g.ls.find((x) => x.venue === g.vs[i]!.id && x.token === g.top[j]!.token.toLowerCase()) });
  // painted back to front: farther cells first
  cells.sort((a, b) => a.i + a.j - (b.i + b.j));
  const pt = (xs: (readonly [number, number])[]) => xs.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  // the six biggest pairs get a lit top, so the eye lands on where the money is
  const lead = new Set([...g.ls].sort((a, b) => b.volume - a.volume).slice(0, 6).map((l) => `${l.venue}|${l.token}`));
  // labels sit in their own columns outside the floor, joined to their row by a hairline, never over a tower
  const spread = (ys: number[], gap: number) => {
    const out = [...ys];
    for (let k = 1; k < out.length; k++) out[k] = Math.max(out[k]!, out[k - 1]! + gap);
    return out;
  };
  const vRows = spread(g.vs.map((_, i) => P(i + 0.5, 0)[1]), 21);
  const tRows = spread(g.top.map((_, j) => P(nv, j + 0.5)[1] + 6), 15);
  const LX = 175, RX = W - 92;
  const VH = Math.max(oy + (nv + nt) * chh + 56, (tRows.at(-1) ?? 0) + 30, (vRows.at(-1) ?? 0) + 30);
  return (
    <svg viewBox={`0 0 ${W} ${VH}`} className="block h-auto w-full" role="group" aria-label="24h volume of each stock token on each venue, as towers">
      <defs>
        <linearGradient id="tw-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0d1014" />
          <stop offset="1" stopColor="#08090b" />
        </linearGradient>
        <linearGradient id="tw-shade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0.05" />
          <stop offset="1" stopColor="#000" stopOpacity="0.55" />
        </linearGradient>
        <radialGradient id="tw-pool" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.05" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <filter id="tw-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      {/* the floor: a dark plate, a soft light in its middle, hairline cells */}
      <polygon points={pt([P(0, 0), P(0, nt), P(nv, nt), P(nv, 0)])} fill="url(#tw-floor)" stroke="rgba(255,255,255,0.08)" />
      <ellipse cx={P(nv / 2, nt / 2)[0]} cy={P(nv / 2, nt / 2)[1]} rx={(nv + nt) * cw * 0.55} ry={(nv + nt) * chh * 0.55} fill="url(#tw-pool)" />
      {Array.from({ length: nv + 1 }, (_, i) => (
        <line key={`r${i}`} x1={P(i, 0)[0]} y1={P(i, 0)[1]} x2={P(i, nt)[0]} y2={P(i, nt)[1]} stroke="rgba(255,255,255,0.045)" />
      ))}
      {Array.from({ length: nt + 1 }, (_, j) => (
        <line key={`c${j}`} x1={P(0, j)[0]} y1={P(0, j)[1]} x2={P(nv, j)[0]} y2={P(nv, j)[1]} stroke="rgba(255,255,255,0.045)" />
      ))}
      {cells.map(({ i, j, l }) => {
        if (!l) return null;
        const k = Math.log10(1 + l.volume) / Math.log10(1 + g.maxL);
        const h = grown ? 3 + k * TALL : 1.5;
        const on = lit(l);
        // colour is meaning: green when the stock rose today, red when it fell, grey when unknown; brighter the bigger the move
        const ch = g.top[j]!.change;
        const base = ch == null ? "#6b737d" : ch >= 0 ? "#6fe7a8" : "#ff4560";
        const c = ch == null ? base : `color-mix(in srgb, ${base} ${Math.round(58 + Math.min(42, Math.abs(ch) * 9))}%, #23262b)`;
        const g0 = 0.16, a = P(i + g0, j + g0), b = P(i + g0, j + 1 - g0), d = P(i + 1 - g0, j + g0), e = P(i + 1 - g0, j + 1 - g0);
        const up = (q: readonly [number, number]) => [q[0], q[1] - h] as const;
        const top = pt([up(a), up(b), up(e), up(d)]);
        const hot = lead.has(`${l.venue}|${l.token}`);
        return (
          <g key={`${i}-${j}`} opacity={on ? 1 : 0.12} style={{ transition: "opacity .3s" }}>
            <title>{`${g.top[j]!.symbol} on ${l.venue}: ${usd(l.volume)} in 24h`}</title>
            {/* a short shadow on the floor, to the front-right */}
            <polygon points={pt([d, e, [e[0] + h * 0.18, e[1] + h * 0.06], [d[0] + h * 0.18, d[1] + h * 0.06]])} fill="#000" opacity={0.35} />
            {/* left face lit, right face in shade, each darkening to the floor */}
            <polygon points={pt([d, e, up(e), up(d)])} fill={`color-mix(in srgb, ${c} 62%, #06080a)`} />
            <polygon points={pt([d, e, up(e), up(d)])} fill="url(#tw-shade)" />
            <polygon points={pt([b, e, up(e), up(b)])} fill={`color-mix(in srgb, ${c} 36%, #06080a)`} />
            <polygon points={pt([b, e, up(e), up(b)])} fill="url(#tw-shade)" />
            {hot && on && <polygon points={top} fill={c} opacity={0.55} filter="url(#tw-glow)" />}
            <polygon points={top} fill={c} stroke="rgba(255,255,255,0.28)" strokeWidth={0.6} />
            {/* the front edge catches the light */}
            <line x1={up(e)[0]} y1={up(e)[1]} x2={e[0]} y2={e[1]} stroke="rgba(255,255,255,0.12)" strokeWidth={0.6} />
          </g>
        );
      })}
      {g.vs.map((v, i) => {
        const [x, y] = P(i + 0.5, 0);
        const ly = vRows[i]!;
        const on = nodeOn("venue", v.id);
        return (
          <g key={v.id} className="cursor-pointer" opacity={on ? 1 : 0.3} onMouseEnter={() => setHover({ kind: "venue", id: v.id })} onClick={() => pick({ kind: "venue", id: v.id })}>
            <rect x={0} y={ly - 13} width={LX + 30} height={26} fill="transparent" />
            <path d={`M${LX + 16},${ly} L${x - 18},${ly} L${x - 6},${y}`} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={0.8} />
            <circle cx={x - 6} cy={y} r={1.8} fill="rgba(255,255,255,0.4)" />
            <foreignObject x={LX - 7} y={ly - 8} width={16} height={16}>
              <VenueMark id={v.id} color="#3a4049" size={15} />
            </foreignObject>
            <text x={LX - 13} y={ly + 3} textAnchor="end" className="fill-text text-[9.5px]">
              {v.id}
            </text>
          </g>
        );
      })}
      {g.top.map((s, j) => {
        const id = s.token.toLowerCase();
        const [x, y] = P(nv, j + 0.5);
        const ly = tRows[j]!;
        const on = nodeOn("stock", id);
        const ch = s.change;
        return (
          <g key={id} className="cursor-pointer" opacity={on ? 1 : 0.3} onMouseEnter={() => setHover({ kind: "stock", id })} onClick={() => pick({ kind: "stock", id })}>
            <rect x={RX - 20} y={ly - 10} width={W - RX + 20} height={20} fill="transparent" />
            <path d={`M${x + 4},${y + 2} L${RX - 26},${ly} L${RX - 14},${ly}`} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth={0.8} />
            <text x={RX - 8} y={ly + 4} className="fill-text font-mono text-[9px] font-semibold">
              {s.symbol}
            </text>
            {ch != null && (
              <text x={W - 4} y={ly + 4} textAnchor="end" className="font-mono text-[8.5px]" fill={ch >= 0 ? "#6fe7a8" : "#ff4560"}>
                {`${ch >= 0 ? "+" : ""}${ch.toFixed(1)}%`}
              </text>
            )}
          </g>
        );
      })}
      {!act && (
        <text x={12} y={28} className="fill-muted font-mono text-[8.5px]" opacity={0.7}>
          height = 24h volume, log scale · green rose today, red fell
        </text>
      )}
    </svg>
  );
}
