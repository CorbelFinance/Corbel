"use client";

/**
 * Overview instruments drawn in SVG.
 *  - Scanner: the token check as a round instrument. A guilloche of thin rings turns in the middle, an arc runs
 *    the outer ring while the chain is read, and every check sits on the ring as a dot in the colour of its answer.
 *  - LineBar: a bar drawn as a bundle of hairlines in a gradient, drawn in once.
 *  - Ribbon: a flow of hairlines through the stages of a funnel, its width at each stage set by the count there.
 * Compositor-friendly (transform, opacity, stroke-dashoffset on small SVGs); still under reduced motion.
 */
import { useEffect, useId, useRef, useState } from "react";

const MINT = "#6fe7a8", TEAL = "#2fbf9f", STEEL = "#8d9aa6", AMBER = "#e3b341", RED = "#ff5d6c";
export const RESULT_TONE: Record<string, string> = { pass: MINT, warn: AMBER, fail: RED, unknown: "#4a504c", read: TEAL, run: MINT, wait: "#2c312e", idle: "#2c312e" };

/** The round check instrument. `dots` are the checks in order; `centre` is what the middle says. */
export function Scanner({ dots, busy, centre, sub, ratio }: { dots: string[]; busy: boolean; centre: string; sub: string; ratio: number | null }) {
  const id = useId().replace(/:/g, "");
  const C = 130, R = 112;
  const n = Math.max(1, dots.length);
  return (
    <svg viewBox="0 0 260 260" className="h-full w-full" role="img" aria-label={`${centre} ${sub}`}>
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={MINT} />
          <stop offset="0.55" stopColor={TEAL} />
          <stop offset="1" stopColor={STEEL} stopOpacity="0.2" />
        </linearGradient>
        <radialGradient id={`r${id}`}>
          <stop offset="0" stopColor={MINT} stopOpacity="0.18" />
          <stop offset="0.7" stopColor={MINT} stopOpacity="0.03" />
          <stop offset="1" stopColor={MINT} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={C} cy={C} r={124} fill={`url(#r${id})`} />
      {/* scale: a tick every 6 degrees */}
      <g stroke="#2a2f2c">
        {Array.from({ length: 60 }, (_, i) => {
          const a = (i * 6 * Math.PI) / 180, l = i % 5 === 0 ? 7 : 4;
          return <line key={i} x1={C + (R + 6) * Math.cos(a)} y1={C + (R + 6) * Math.sin(a)} x2={C + (R + 6 + l) * Math.cos(a)} y2={C + (R + 6 + l) * Math.sin(a)} strokeWidth={i % 5 === 0 ? 1.4 : 1} />;
        })}
      </g>
      <circle cx={C} cy={C} r={R} fill="none" stroke="#1f2421" strokeWidth={6} />
      {/* the answer: share of checks passed, filled once there is one */}
      {ratio != null && <circle cx={C} cy={C} r={R} fill="none" stroke={`url(#g${id})`} strokeWidth={6} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - ratio} transform={`rotate(-90 ${C} ${C})`} className="sc-fill" />}
      {/* the arc that runs while the chain is read (and idles slowly) */}
      <g className={busy ? "sc-spin-fast" : "sc-spin"} style={{ transformOrigin: `${C}px ${C}px` }}>
        <circle cx={C} cy={C} r={R} fill="none" stroke={`url(#g${id})`} strokeWidth={2} strokeLinecap="round" pathLength={1} strokeDasharray="0.22 0.78" opacity={ratio != null && !busy ? 0.35 : 1} />
      </g>
      {/* guilloche: twelve thin rings turning about the middle */}
      <g className={busy ? "sc-turn-fast" : "sc-turn"} style={{ transformOrigin: `${C}px ${C}px` }} stroke={MINT} strokeOpacity={0.16} fill="none">
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i * 30 * Math.PI) / 180;
          return <circle key={i} cx={C + 34 * Math.cos(a)} cy={C + 34 * Math.sin(a)} r={50} strokeWidth={0.8} />;
        })}
      </g>
      <circle cx={C} cy={C} r={52} fill="#0b0d0c" stroke="#232825" strokeWidth={1} />
      {/* one dot per check on the ring */}
      {dots.map((s, i) => {
        const a = ((i / n) * 360 - 90) * (Math.PI / 180);
        return (
          <g key={i} transform={`translate(${C + R * Math.cos(a)} ${C + R * Math.sin(a)})`}>
            {s === "run" && <circle r={9} fill={MINT} opacity={0.25} className="sc-ping" />}
            <circle r={5.5} fill="#0b0d0c" stroke={RESULT_TONE[s] ?? "#2c312e"} strokeWidth={2} />
            <circle r={2.4} fill={RESULT_TONE[s] ?? "#2c312e"} className="sc-dot" />
          </g>
        );
      })}
      <text x={C} y={C + 2} textAnchor="middle" className="font-mono" fontSize={centre.length > 6 ? 17 : 24} fill="#f2f4f3">
        {centre}
      </text>
      <text x={C} y={C + 21} textAnchor="middle" className="font-mono" fontSize={10} letterSpacing={1.2} fill={STEEL}>
        {sub.toUpperCase()}
      </text>
    </svg>
  );
}

/** A bar: a dark track and one fill in a gradient, a lit cap at its end, grown in once. */
export function LineBar({ share, height = 6, delay = 0 }: { share: number; lines?: number; height?: number; delay?: number }) {
  const w = Math.max(0.02, Math.min(1, share)) * 100;
  const h = Math.max(4, Math.min(8, height));
  return (
    <span className="relative block w-full overflow-visible rounded-full bg-[#1a1d1b]" style={{ height: h }}>
      <span className="bar-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${w}%`, background: `linear-gradient(90deg, ${TEAL}55, ${MINT})`, animationDelay: `${delay}ms` }}>
        <span className="absolute right-0 top-1/2 h-[140%] w-[3px] -translate-y-1/2 rounded-full bg-[#d9fbe9]" style={{ boxShadow: `0 0 10px ${MINT}` }} />
      </span>
    </span>
  );
}

/**
 * The launch funnel as a flow of hairlines, drawn at the card's real width. One strand per share of the launches
 * (log scale): the main bundle runs Launched → On curve → Graduating, and at each stage the strands that did not make
 * it peel off outward and fade. The last stage, when `badLast`, is a branch: those strands leave the launches early and
 * bend down in red to their own count. Light pulses run along the strands that stay; still under reduced motion.
 */
export function Ribbon({ stages, height = 210, badLast = true }: { stages: { k: string; v: number }[]; lines?: number; height?: number; badLast?: boolean }) {
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(520);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const main = badLast ? stages.slice(0, -1) : stages;
  const flag = badLast ? stages[stages.length - 1] : undefined;
  const N = 30;
  const top = 58, bottom = height - 14, span = bottom - top;
  const mid = top + span * 0.42;
  const L = Math.log10(Math.max(10, main[0]?.v ?? 10) + 1);
  const count = (v: number) => Math.max(v > 0 ? 1 : 0, Math.round((N * Math.log10(v + 1)) / L));
  const keep = main.map((s) => count(s.v));
  const nFlag = flag ? count(flag.v) : 0;
  const pad = 6;
  const right = W * (flag ? 0.8 : 1);
  const xs = main.map((_, i) => pad + (i * (right - pad * 2)) / Math.max(1, main.length - 1));
  const half = (k: number) => Math.max(2, (k / N) * span * 0.42);
  const curve = (pts: [number, number][]) => {
    let d = `M${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!, cx = (x0 + x1) / 2;
      d += ` C${cx.toFixed(1)} ${y0.toFixed(1)} ${cx.toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    }
    return d;
  };
  // rank 0 is the centre strand, then one above and one below in turn: the centre strands go furthest
  const posAt = (rank: number, i: number) => {
    const k = Math.max(1, keep[i]!);
    if (k <= 1) return mid;
    const side = rank % 2 === 0 ? 1 : -1;
    const slot = Math.min(k - 1, Math.max(0, (k - 1) / 2 + side * Math.ceil(rank / 2)));
    return mid + (slot / (k - 1) - 0.5) * 2 * half(k);
  };
  const strands = Array.from({ length: N }, (_, rank) => {
    let last = 0;
    for (let i = 1; i < main.length; i++) if (rank < keep[i]!) last = i;
    return { rank, last };
  });
  const flagStrands = Array.from({ length: nFlag }, (_, f) => f);

  return (
    <div ref={box} className="w-full">
      <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} className="block" role="img" aria-label={stages.map((s) => `${s.k}: ${s.v}`).join(", ")}>
        <defs>
          <linearGradient id={`m${id}`} x1="0" x2="1">
            <stop offset="0" stopColor={MINT} stopOpacity="0.5" />
            <stop offset="1" stopColor={MINT} />
          </linearGradient>
          <linearGradient id={`d${id}`} x1="0" x2="1">
            <stop offset="0" stopColor={STEEL} stopOpacity="0.55" />
            <stop offset="1" stopColor={STEEL} stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`r${id}`} x1="0" x2="1">
            <stop offset="0" stopColor={MINT} stopOpacity="0.35" />
            <stop offset="0.5" stopColor={RED} stopOpacity="0.8" />
            <stop offset="1" stopColor={RED} />
          </linearGradient>
          <linearGradient id={`c${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.2" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* stage columns, label and count above each */}
        {main.map((s, i) => (
          <g key={s.k}>
            <line x1={xs[i]} y1={top - 10} x2={xs[i]} y2={bottom} stroke={`url(#c${id})`} />
            <text x={xs[i]} y={14} textAnchor={i === 0 ? "start" : "middle"} fontSize={11} fill={STEEL}>
              {s.k}
            </text>
            <text x={xs[i]} y={36} textAnchor={i === 0 ? "start" : "middle"} className="font-mono" fontSize={17} fill="#f2f4f3">
              {s.v.toLocaleString("en")}
            </text>
          </g>
        ))}
        {flag && (
          <g>
            <text x={W - 2} y={bottom - 26} textAnchor="end" fontSize={11} fill={STEEL}>
              {flag.k}
            </text>
            <text x={W - 2} y={bottom - 4} textAnchor="end" className="font-mono" fontSize={17} fill={RED}>
              {flag.v.toLocaleString("en")}
            </text>
          </g>
        )}

        {/* strands: each runs to the last stage it reached, then peels outward and fades */}
        {strands.map(({ rank, last }) => {
          const pts: [number, number][] = [];
          for (let i = 0; i <= last; i++) pts.push([xs[i]!, posAt(rank, i)]);
          const kept = pts.length > 1 ? curve(pts) : "";
          const [lx, ly] = pts[pts.length - 1]!;
          const out = last < main.length - 1;
          const nx = out ? xs[last + 1]! : right;
          const dir = ly <= mid ? -1 : 1;
          const peel = out ? `M${lx.toFixed(1)} ${ly.toFixed(1)} C${(lx + (nx - lx) * 0.4).toFixed(1)} ${ly.toFixed(1)} ${(lx + (nx - lx) * 0.5).toFixed(1)} ${(ly + dir * 24).toFixed(1)} ${(lx + (nx - lx) * 0.78).toFixed(1)} ${(ly + dir * 32).toFixed(1)}` : "";
          const strong = 0.35 + 0.65 * (last / Math.max(1, main.length - 1));
          return (
            <g key={rank}>
              {kept && <path d={kept} fill="none" stroke={`url(#m${id})`} strokeWidth={0.9} opacity={strong} pathLength={1} className="rb-draw" style={{ animationDelay: `${rank * 25}ms` }} />}
              {peel && <path d={peel} fill="none" stroke={`url(#d${id})`} strokeWidth={0.8} />}
              {kept && (
                <path d={kept} fill="none" stroke={MINT} strokeWidth={1.6} strokeLinecap="round" pathLength={100} strokeDasharray="2.5 97.5" className="rb-pulse" style={{ animationDuration: `${2.6 + (rank % 5) * 0.45}s`, animationDelay: `${(rank * 0.37) % 2.6}s` }} />
              )}
            </g>
          );
        })}

        {/* the flagged branch: leaves the launches early and bends down in red to its count */}
        {flagStrands.map((f) => {
          // from the lower edge of the launches, always below the main bundle, to the flagged count at the bottom right
          const y0 = mid + half(keep[0]!) * (1 - f * 0.05);
          const x1 = W - 58, y1 = bottom - 4 - f * 1.6;
          const d = `M${xs[0]!.toFixed(1)} ${y0.toFixed(1)} C${(W * 0.32).toFixed(1)} ${(y0 + 6).toFixed(1)} ${(W * 0.5).toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
          return (
            <g key={`f${f}`}>
              <path d={d} fill="none" stroke={`url(#r${id})`} strokeWidth={0.9} opacity={0.8} pathLength={1} className="rb-draw" style={{ animationDelay: `${300 + f * 30}ms` }} />
              <path d={d} fill="none" stroke={RED} strokeWidth={1.6} strokeLinecap="round" pathLength={100} strokeDasharray="2.5 97.5" className="rb-pulse" style={{ animationDuration: `${3.2 + (f % 4) * 0.5}s`, animationDelay: `${(f * 0.53) % 3}s` }} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * The launch day as a system map, in the house ASCII style with depth: the chain on the left, every launchpad as a
 * node with its count, one meeting point, and what became of the launches on the right. The flows are streams of
 * glyphs (· : + * #) on a canvas: each strand has a depth, so near glyphs are larger and brighter, far ones small and
 * dim, with a fading trail; a dotted floor in perspective drifts the way the launches flow, and the pointer turns the
 * whole stream a little. Glyph count per link is on a log scale. Numbers sit on crisp SVG nodes above the canvas.
 * At most 30 frames a second, only on screen, DPR capped; one still frame under reduced motion.
 */
export function LaunchMap({
  day,
  hour,
  pads,
  onCurve,
  near,
  drained,
  flagKinds,
}: {
  day: number;
  hour: number;
  pads: { name: string; day: number; hour: number }[];
  onCurve: number;
  near: { symbol: string | null; pad: string; sold: number }[];
  drained: number;
  flagKinds: { k: string; n: number }[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [W, setW] = useState(1100);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(560, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const P = pads.slice(0, 7);
  const flagged = flagKinds.reduce((a, f) => a + f.n, 0);
  const outs = [
    { k: "On a launch curve", v: onCurve, tone: MINT, sub: "still selling on the curve" },
    { k: "About to graduate", v: near.length, tone: TEAL, sub: near[0] ? `${near[0].symbol ?? "?"} ${Math.round(near[0].sold * (near[0].sold <= 1 ? 100 : 1))}% sold` : "none close" },
    { k: "Drained", v: drained, tone: RED, sub: "liquidity pulled" },
    { k: "Flagged", v: flagged, tone: AMBER, sub: flagKinds.map((f) => `${f.k} ${f.n}`).join(" · ") || "none" },
  ];
  const rowH = 40;
  const H = Math.max(outs.length, P.length) * rowH + 56;
  const srcW = Math.min(210, W * 0.2);
  const xPad = W * 0.3, padW = Math.min(230, W * 0.22);
  const xOut = W * 0.66, outW = W - xOut;
  const xHub = xPad + padW + (xOut - xPad - padW) * 0.38;
  const yPad = (i: number) => 34 + i * ((H - 50) / Math.max(1, P.length)) + rowH / 2 - 4;
  const yOut = (i: number) => 34 + i * ((H - 50) / outs.length) + rowH / 2 - 4;
  const ySrc = H / 2;
  const L = Math.log10(Math.max(10, day) + 1);
  const lanes = (v: number, max = 9) => (v <= 0 ? 0 : Math.max(1, Math.round((max * Math.log10(v + 1)) / L)));

  // the links as cubic curves, each with a number of lanes and a colour
  const links: { a: [number, number]; b: [number, number]; n: number; tone: string }[] = [
    ...P.map((p, i) => ({ a: [srcW, ySrc] as [number, number], b: [xPad, yPad(i)] as [number, number], n: lanes(p.day), tone: MINT })),
    ...P.map((p, i) => ({ a: [xPad + padW, yPad(i)] as [number, number], b: [xHub, ySrc] as [number, number], n: Math.max(1, Math.round(lanes(p.day) * 0.6)), tone: MINT })),
    ...outs.filter((o) => o.v > 0).map((o) => ({ a: [xHub, ySrc] as [number, number], b: [xOut, yOut(outs.indexOf(o))] as [number, number], n: lanes(o.v), tone: o.tone })),
  ];
  const key = JSON.stringify([W, H, links.map((l) => [l.a, l.b, l.n, l.tone])]);

  useEffect(() => {
    const c = cv.current, el = box.current;
    if (!c || !el) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const phone = window.innerWidth < 760;
    const dpr = Math.min(window.devicePixelRatio || 1, phone ? 1 : 1.5);
    c.width = W * dpr;
    c.height = H * dpr;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const GLYPH = [".", ":", "+", "*", "#"];
    const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)] as const;
    // a lane: which link, its offset, its depth (-1 far .. 1 near) and the glyphs travelling on it
    const lanesArr = links.flatMap((l, li) =>
      Array.from({ length: l.n }, (_, s) => {
        const z = l.n === 1 ? 0 : (s / (l.n - 1)) * 2 - 1;
        const off = (s - (l.n - 1) / 2) * 3.2;
        const count = 4 + ((li + s) % 3);
        return { l, z, off, col: rgb(l.tone), speed: 0.07 + 0.05 * ((s * 7 + li) % 5) / 5, ts: Array.from({ length: count }, (_, k) => (k / count + ((li * 13 + s * 7) % 10) / 10) % 1) };
      }),
    );
    const bez = (l: (typeof links)[number], t: number, off: number) => {
      const [xa, ya] = l.a, [xb, yb] = l.b, cx = (xa + xb) / 2;
      const u = 1 - t;
      const x = u * u * u * xa + 3 * u * u * t * cx + 3 * u * t * t * cx + t * t * t * xb;
      const y = u * u * u * ya + 3 * u * u * t * ya + 3 * u * t * t * yb + t * t * t * yb;
      // the lane offset narrows at both ends so lanes meet the nodes
      return [x, y + off * Math.sin(Math.PI * t) * 1.4 + off * 0.25] as const;
    };
    let tiltX = 0, tiltY = 0, aimX = 0, aimY = 0;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      aimX = ((e.clientX - r.left) / r.width - 0.5) * 2;
      aimY = ((e.clientY - r.top) / r.height - 0.5) * 2;
    };
    el.addEventListener("pointermove", move);
    let raf = 0, last = 0, t0 = 0, on = true;
    const io = new IntersectionObserver(([e]) => {
      on = !!e?.isIntersecting;
      if (on && !still) raf = requestAnimationFrame(frame);
    });
    io.observe(el);
    function draw(now: number) {
      const dt = t0 ? Math.min(0.1, (now - t0) / 1000) : 0;
      t0 = now;
      tiltX += (aimX - tiltX) * 0.06;
      tiltY += (aimY - tiltY) * 0.06;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.clearRect(0, 0, W, H);
      ctx!.textBaseline = "middle";
      ctx!.textAlign = "center";
      // the floor: dotted rows in perspective, drifting with the flow
      const drift = (now / 1000) * 18;
      for (let r = 0; r < 9; r++) {
        const depth = r / 8;
        const y = H * 0.55 + depth * depth * H * 0.45;
        const gap = 10 + depth * 18;
        ctx!.font = `${Math.round(7 + depth * 5)}px ui-monospace, monospace`;
        ctx!.fillStyle = `rgba(111,231,168,${0.035 + depth * 0.06})`;
        for (let x = -gap + ((drift * (0.4 + depth)) % gap); x < W; x += gap) ctx!.fillText("·", x + tiltX * depth * 8, y);
      }
      // the streams: far lanes first, so near glyphs sit on top
      const order = [...lanesArr].sort((a, b) => a.z - b.z);
      for (const ln of order) {
        const near = (ln.z + 1) / 2;
        const size = 7 + near * 7;
        const par = ln.z * 5;
        ctx!.font = `${Math.round(size)}px ui-monospace, monospace`;
        for (let k = 0; k < ln.ts.length; k++) {
          if (!still) ln.ts[k] = (ln.ts[k]! + ln.speed * dt) % 1;
          const t = ln.ts[k]!;
          for (let tr = 4; tr >= 0; tr--) {
            const tt = t - tr * 0.012;
            if (tt < 0) continue;
            const [x, y] = bez(ln.l, tt, ln.off);
            const a = (0.18 + near * 0.62) * (1 - tr / 5) * Math.sin(Math.PI * Math.min(1, tt * 1.05));
            ctx!.fillStyle = `rgba(${ln.col[0]},${ln.col[1]},${ln.col[2]},${a.toFixed(3)})`;
            ctx!.fillText(tr === 0 ? GLYPH[Math.min(4, 2 + Math.round(near * 2))]! : GLYPH[Math.max(0, 2 - Math.ceil(tr / 2))]!, x + tiltX * par, y + tiltY * par * 0.6);
          }
        }
        // the lane itself as a faint dotted guide
        ctx!.fillStyle = `rgba(${ln.col[0]},${ln.col[1]},${ln.col[2]},${(0.12 + near * 0.16).toFixed(3)})`;
        ctx!.font = "8px ui-monospace, monospace";
        for (let t = 0.02; t < 1; t += 0.022) {
          const [x, y] = bez(ln.l, t, ln.off);
          ctx!.fillText("·", x + tiltX * par, y + tiltY * par * 0.6);
        }
      }
      // the meeting point: a small ring of glyphs that turns
      const ang = now / 900;
      ctx!.font = "11px ui-monospace, monospace";
      for (let g = 0; g < 8; g++) {
        const a = ang + (g / 8) * Math.PI * 2;
        ctx!.fillStyle = `rgba(111,231,168,${0.35 + 0.4 * ((g % 2) as number)})`;
        ctx!.fillText(g % 2 ? "+" : "·", xHub + Math.cos(a) * 11, ySrc + Math.sin(a) * 11);
      }
      ctx!.fillStyle = "rgba(111,231,168,0.95)";
      ctx!.fillText("#", xHub, ySrc);
    }
    function frame(now: number) {
      if (!on) return;
      raf = requestAnimationFrame(frame);
      if (now - last < (phone ? 50 : 33)) return;
      last = now;
      draw(now);
    }
    requestAnimationFrame(draw);
    if (!still) raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      el.removeEventListener("pointermove", move);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key holds the geometry
  }, [key]);

  return (
    <div ref={box} className="relative w-full" style={{ height: H }}>
      <canvas ref={cv} aria-hidden className="absolute inset-0" style={{ width: W, height: H }} />
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="relative block" role="img" aria-label={`${day} launches in 24 hours across ${pads.length} launchpads; ${onCurve} on a curve, ${near.length} close to graduating, ${drained} drained, ${flagged} flagged`}>
        {[
          [0, "Source"],
          [xPad, "Launchpad · 24h · last hour"],
          [xOut, "What became of them"],
        ].map(([x, t]) => (
          <text key={String(t)} x={Number(x)} y={12} fontSize={10.5} fill={STEEL} className="font-mono" letterSpacing="0.08em">
            {String(t).toUpperCase()}
          </text>
        ))}
        <g>
          <rect x={0} y={ySrc - 44} width={srcW} height={88} rx={10} fill="#0b0d0c" fillOpacity={0.92} stroke="#2a2f2c" />
          <text x={14} y={ySrc - 22} fontSize={11} fill={STEEL}>
            Robinhood Chain · 24h
          </text>
          <text x={14} y={ySrc + 8} fontSize={28} className="font-mono" fill={MINT}>
            {day.toLocaleString("en")}
          </text>
          <text x={14} y={ySrc + 31} fontSize={11} fill={STEEL} className="font-mono">
            {`launches · ${hour.toLocaleString("en")} this hour`}
          </text>
        </g>
        {P.map((p, i) => (
          <g key={p.name}>
            <rect x={xPad} y={yPad(i) - 14} width={padW} height={28} rx={7} fill="#0b0d0c" fillOpacity={0.94} stroke="#262b28" />
            <rect x={xPad} y={yPad(i) + 12} width={Math.max(3, (p.day / (P[0]?.day || 1)) * padW)} height={2} fill={MINT} opacity={0.7} />
            <text x={xPad + 10} y={yPad(i) + 4} fontSize={12} fill="#d6d9d7">
              {p.name.length > 22 ? `${p.name.slice(0, 21)}…` : p.name}
            </text>
            <text x={xPad + padW - 10} y={yPad(i) + 4} fontSize={12} textAnchor="end" className="font-mono" fill="#f2f4f3">
              {p.day.toLocaleString("en")}
              <tspan fill={p.hour > 0 ? MINT : STEEL} dx={8}>{`+${p.hour}`}</tspan>
            </text>
          </g>
        ))}
        {outs.map((o, j) => (
          <g key={o.k}>
            <rect x={xOut} y={yOut(j) - 16} width={outW} height={32} rx={8} fill="#0b0d0c" fillOpacity={0.94} stroke={o.tone} strokeOpacity={0.35} />
            <rect x={xOut} y={yOut(j) - 16} width={3} height={32} fill={o.tone} />
            <text x={xOut + 14} y={yOut(j) + 4} fontSize={12.5} fill="#e6e9e7">
              {o.k}
            </text>
            <text x={xOut + Math.min(170, outW * 0.42)} y={yOut(j) + 5} fontSize={16} className="font-mono" fill={o.tone}>
              {o.v.toLocaleString("en")}
            </text>
            <text x={W - 12} y={yOut(j) + 4} fontSize={11} textAnchor="end" className="font-mono" fill={STEEL}>
              {o.sub.length > 40 ? `${o.sub.slice(0, 39)}…` : o.sub}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
