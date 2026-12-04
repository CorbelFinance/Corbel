"use client";

/**
 * The best route as a picture: what you pay on the left, the pools in the middle, what you get on the right. Lines are
 * as thick as the share of the trade they carry; dots travel along them while the quote is live. A split fans out into
 * its pools and joins again; a two-hop route passes through its middle asset. Hooks are named.
 *
 * The drawing is laid out at the box's real width (ResizeObserver), so its text keeps its size on every screen instead of
 * shrinking with a fixed viewBox. Under 520 px it turns vertical: pay at the top, the pools as rows, get at the bottom.
 * Still for people who ask for less motion.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { hookKnown, hookName } from "./hooks";

type Hop = { venue: "v2" | "v4" | "unwrap"; pool: string; from: string; to: string; fee: number | null; hooked: boolean; key?: { hooks: string } };
type Route = { hops: Hop[]; amountOut: string | null; parts?: { share: number; amountOut: string; hop: Hop }[] };
type Props = { route: Route; sym: (a: string) => string; fromSym: string; toSym: string; fmtOut: (raw: string) => string };

const sub = (cb: () => void) => {
  const m = window.matchMedia("(prefers-reduced-motion: reduce)");
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const feeOf = (h: Hop) => (h.venue === "unwrap" ? "1:1" : h.fee === null ? "dynamic fee" : `${Number((h.fee / 10_000).toPrecision(2))}% fee`);
const venueOf = (h: Hop) => (h.venue === "v2" ? "V2" : h.venue === "v4" ? "Uniswap v4" : "unwrap");
const hookOf = (h: Hop) => (h.hooked && h.key?.hooks ? hookName(h.key.hooks) : null);
const hookLine = (h: Hop) => {
  const k = hookOf(h);
  return k ? (hookKnown(h.key!.hooks) ? `hook: ${k}` : k) : "no hook";
};
const fit = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1))}…`);

type Lane = { share: number; hops: Hop[]; out: string };
const lanesOf = (route: Route): Lane[] =>
  route.parts ? route.parts.map((p) => ({ share: p.share, hops: [p.hop], out: p.amountOut })) : [{ share: 1, hops: route.hops.filter((h) => h.venue !== "unwrap"), out: route.amountOut ?? "0" }];

export function RouteFlow(p: Props) {
  const box = useRef<HTMLElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const lanes = lanesOf(p.route);
  const pools = lanes[0]!.hops.length;
  return (
    <figure ref={box} className="route-flow border-b border-line px-4 pb-4 pt-4">
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13px]">
        <span className="font-semibold text-text">{p.route.parts ? `Split between ${p.route.parts.length} pools` : pools > 1 ? "Two hops" : "One pool"}</span>
        <span className="font-mono text-[12px] text-muted">{p.route.parts ? p.route.parts.map((x) => `${Math.round(x.share * 100)}%`).join(" / ") : "best route, simulated at the latest block"}</span>
      </figcaption>
      {w === 0 ? <div style={{ height: 96 }} /> : w < 520 ? <Vertical {...p} lanes={lanes} /> : <Across {...p} lanes={lanes} W={w} />}
    </figure>
  );
}

/** Wide screens: left to right, laid out in real pixels. */
function Across({ route, sym, fromSym, toSym, fmtOut, lanes, W }: Props & { lanes: Lane[]; W: number }) {
  const reduced = useSyncExternalStore(sub, still, () => true);
  const split = !!route.parts;
  const H = split ? 176 : 104,
    cy = H / 2,
    r = 24;
  const L = r + 2,
    R = W - r - 2;
  const n = lanes[0]!.hops.length;
  const gap = (R - L) / (n + 1);
  const bw = Math.min(200, gap - 28),
    chars = Math.floor((bw - 16) / 6.9);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block" role="img" aria-label={`From ${fromSym} to ${toSym}${split ? ", split" : ""}`}>
      <defs>
        <linearGradient id="rf-line" x1="0" x2="1">
          <stop offset="0" stopColor="#6fe7a8" stopOpacity="0.85" />
          <stop offset="0.5" stopColor="#7fb7ff" stopOpacity="0.7" />
          <stop offset="1" stopColor="#6fe7a8" stopOpacity="0.85" />
        </linearGradient>
      </defs>
      {lanes.map((lane, li) => {
        const y = split ? cy + (li === 0 ? -46 : 46) : cy;
        const xs = Array.from({ length: n }, (_, i) => L + gap * (i + 1));
        const pts = [[L, cy], ...xs.map((x) => [x, y]), [R, cy]] as [number, number][];
        const d = pts.map(([x, yy], i) => (i === 0 ? `M ${x} ${yy}` : `C ${(pts[i - 1]![0] + x) / 2} ${pts[i - 1]![1]} ${(pts[i - 1]![0] + x) / 2} ${yy} ${x} ${yy}`)).join(" ");
        const sw = 2 + lane.share * 6;
        const id = `rf-p-${li}`;
        return (
          <g key={li}>
            <path id={id} d={d} fill="none" stroke="#1f2a24" strokeWidth={sw + 6} strokeLinecap="round" />
            <path d={d} fill="none" stroke="url(#rf-line)" strokeWidth={sw} strokeLinecap="round" />
            {!reduced &&
              [0, 1, 2].map((k) => (
                <circle key={k} r={2.4 + lane.share * 1.4} fill="#eafff3">
                  <animateMotion dur={`${2.8 - lane.share * 0.6}s`} begin={`${k * 0.9 + li * 0.3}s`} repeatCount="indefinite">
                    <mpath href={`#${id}`} />
                  </animateMotion>
                </circle>
              ))}
            {lane.hops.map((h, i) => {
              const known = !hookOf(h) || hookKnown(h.key!.hooks);
              return (
                <g key={h.pool} transform={`translate(${xs[i]} ${y})`}>
                  <rect x={-bw / 2} y={-18} width={bw} height={36} rx={9} fill="#101411" stroke="#2c3a33" />
                  <text x={0} y={-3} textAnchor="middle" fill="#e8ece9" fontSize="11.5" fontFamily="var(--font-mono, monospace)">{fit(`${venueOf(h)} · ${feeOf(h)}`, chars)}</text>
                  <text x={0} y={12} textAnchor="middle" fill={known ? "#9fb0a7" : "#8b968f"} fontSize="10.5" fontFamily="var(--font-mono, monospace)">{fit(hookLine(h), chars)}</text>
                  {i < n - 1 && (
                    <text x={gap / 2} y={-12} textAnchor="middle" fill="#cfd8d2" fontSize="11" fontWeight="600" fontFamily="var(--font-mono, monospace)">{sym(h.to)}</text>
                  )}
                  {split && <text x={0} y={li === 0 ? -26 : 34} textAnchor="middle" fill="#9fb0a7" fontSize="11" fontFamily="var(--font-mono, monospace)">{`${Math.round(lane.share * 100)}% → ${fmtOut(lane.out)}`}</text>}
                </g>
              );
            })}
          </g>
        );
      })}
      {(
        [
          [L, fromSym],
          [R, toSym],
        ] as const
      ).map(([x, label], i) => (
        <g key={i} transform={`translate(${x} ${cy})`}>
          <circle r={r} fill="#0c120e" stroke="#6fe7a8" strokeWidth={1.6} />
          <text x={0} y={4} textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="600" fontFamily="var(--font-mono, monospace)">{fit(label, 6)}</text>
        </g>
      ))}
    </svg>
  );
}

/** Phones: top to bottom, plain boxes with a moving line between them. */
function Vertical({ route, sym, fromSym, toSym, fmtOut, lanes }: Props & { lanes: Lane[] }) {
  const split = !!route.parts;
  const chip = (s: string) => <div className="mx-auto w-fit rounded-full border border-leaf/60 bg-[#0c120e] px-3 py-1 font-mono text-[12px] font-semibold text-white">{s}</div>;
  const wire = <div aria-hidden className="rf-wire mx-auto h-5 w-[3px] rounded-full" />;
  const pool = (h: Hop, extra?: string) => (
    <div key={h.pool} className="min-w-0 flex-1 rounded-[9px] border border-[#2c3a33] bg-[#101411] px-3 py-2 text-center font-mono">
      <div className="truncate text-[12px] text-text">{`${venueOf(h)} · ${feeOf(h)}`}</div>
      <div className="truncate text-[11px] text-muted">{hookLine(h)}</div>
      {extra && <div className="mt-0.5 truncate text-[11px] text-text">{extra}</div>}
    </div>
  );
  return (
    <div role="img" aria-label={`From ${fromSym} to ${toSym}${split ? ", split" : ""}`}>
      {chip(fromSym)}
      {wire}
      {split ? (
        <div className="flex gap-2">{lanes.map((l) => pool(l.hops[0]!, `${Math.round(l.share * 100)}% → ${fmtOut(l.out)}`))}</div>
      ) : (
        lanes[0]!.hops.map((h, i, a) => (
          <div key={h.pool}>
            {pool(h)}
            {i < a.length - 1 && (
              <>
                {wire}
                {chip(sym(h.to))}
                {wire}
              </>
            )}
          </div>
        ))
      )}
      {wire}
      {chip(toSym)}
    </div>
  );
}
