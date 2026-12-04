"use client";

/**
 * Row parts for every table in the Stocks workspace, so no row is bare text:
 *  - TokenCell: the token's logo, its name over its ticker, an optional chip;
 *  - Spark: the last seven days of the token's hourly closes from our own candles, drawn when the row scrolls into view
 *    (a few at a time, cached per token), coloured by the week's direction;
 *  - Delta: a move with its arrow;
 *  - Ring: a 0..100 score as a ring with the number inside;
 *  - Segments: one bar split into weighted parts, each its own colour;
 *  - Chip: a short state word on its own tint.
 */
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";
import { TokenAvatar } from "../TokenAvatar";

export function TokenCell({ token, symbol, name, chip, href, size = 32, sub }: { token: string; symbol: string; name?: string | null; chip?: ReactNode; href?: string; size?: number; sub?: ReactNode }) {
  const body = (
    <span className="flex min-w-0 items-center gap-3">
      <TokenAvatar address={token} symbol={symbol} stock size={size} className="ring-1 ring-white/10" />
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[14px] font-medium text-text">{name || symbol}</span>
          {chip}
        </span>
        <span className="block truncate text-[12px] text-(--stx-muted)">{sub ?? symbol}</span>
      </span>
    </span>
  );
  return href ? (
    <Link href={href} className="block min-w-0 hover:[&_span.text-text]:text-white">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Chip({ tone = "dim", children }: { tone?: "up" | "down" | "warn" | "dim" | "acc"; children: ReactNode }) {
  const c = {
    up: "bg-leaf/10 text-leaf ring-transparent",
    down: "bg-flesh/10 text-flesh ring-transparent",
    warn: "bg-amber/10 text-amber ring-transparent",
    dim: "bg-white/[0.05] text-(--stx-muted) ring-transparent",
    acc: "bg-white/[0.05] text-text ring-white/10",
  }[tone];
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-[2px] text-[11px] font-medium ring-1 ring-inset", c)}>
      {tone !== "acc" && <i aria-hidden className="h-[5px] w-[5px] rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Delta({ v, d = 2, className }: { v: number | null | undefined; d?: number; className?: string }) {
  if (v == null) return <span className={cx("text-(--stx-dim)", className)}>—</span>;
  const up = v >= 0;
  return (
    <span className={cx("inline-flex items-center gap-1 tabular-nums", up ? "text-leaf" : "text-flesh", className)}>
      <span aria-hidden className="text-[9px]">{up ? "▲" : "▼"}</span>
      {`${Math.abs(v).toFixed(d)}%`}
    </span>
  );
}

export function Ring({ value, size = 34 }: { value: number; size?: number }) {
  const r = (size - 5) / 2, len = 2 * Math.PI * r;
  const c = value >= 70 ? "var(--stx-up)" : value >= 45 ? "var(--stx-warn)" : "var(--stx-down)";
  return (
    <span className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={`Index ${value} of 100`}>
      <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#1a1d22" strokeWidth={3.5} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={c} strokeWidth={3.5} strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - value / 100)} style={{ transition: "stroke-dashoffset .9s cubic-bezier(.3,.9,.3,1)" }} />
      </svg>
      <span className="relative text-[12px] font-semibold tabular-nums text-text">{value}</span>
    </span>
  );
}

/** One bar split into weighted parts: each part's width is its weight, its fill how much of it the token earns. */
export function Segments({ parts }: { parts: { label: string; weight: number; value: number | null; color: string }[] }) {
  const total = parts.reduce((a, p) => a + p.weight, 0) || 1;
  return (
    <span className="flex h-[8px] w-full gap-[3px]">
      {parts.map((p) => (
        <span key={p.label} title={`${p.label}: ${p.value === null ? "not read" : Math.round(p.value * 100)}`} className="relative h-full overflow-hidden rounded-[3px] bg-[#16191e]" style={{ width: `${(p.weight / total) * 100}%` }}>
          {p.value !== null && <span className="absolute inset-y-0 left-0 rounded-[3px]" style={{ width: `${p.value * 100}%`, background: p.color, boxShadow: `0 0 8px -2px ${p.color}` }} />}
          {p.value === null && <span className="absolute inset-0 bg-[repeating-linear-gradient(135deg,#22262c_0_3px,transparent_3px_6px)]" />}
        </span>
      ))}
    </span>
  );
}

// seven days of hourly closes per token: rows in view ask together, one /api/spark request per batch, cached per token
const sparkCache = new Map<string, number[] | null>();
// tokens whose whole week the server has read: moves are stated only for them
const fullWeek = new Set<string>();
const asked = new Map<string, ((v: number[] | null) => void)[]>();
let timer: ReturnType<typeof setTimeout> | null = null;
function flush() {
  timer = null;
  const keys = [...asked.keys()].slice(0, 40);
  const cbs = keys.map((k) => [k, asked.get(k)!] as const);
  keys.forEach((k) => asked.delete(k));
  if (asked.size) timer = setTimeout(flush, 60);
  void fetch(`/api/spark?tokens=${keys.join(",")}`)
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, number[]>>) : {}))
    .catch(() => ({}) as Record<string, number[]>)
    .then((j) => {
      for (const t of ((j as Record<string, unknown>)._full as string[] | undefined) ?? []) fullWeek.add(t);
      for (const [k, fns] of cbs) {
        const c = (j as Record<string, number[]>)[k];
        const v = c && c.length >= 4 ? c : null;
        sparkCache.set(k, v);
        fns.forEach((fn) => fn(v));
      }
    });
}
function askSpark(key: string, fn: (v: number[] | null) => void) {
  asked.set(key, [...(asked.get(key) ?? []), fn]);
  if (!timer) timer = setTimeout(flush, 60);
}

export function Spark({ token, w = 112, h = 34, stretch = false }: { token: string; w?: number; h?: number; stretch?: boolean }) {
  const key = token.toLowerCase();
  const [pts, setPts] = useState<number[] | null | undefined>(() => sparkCache.get(key));
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (pts !== undefined || !el.current) return;
    let off = false;
    // only rows that scroll into view ask
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        io.disconnect();
        askSpark(key, (v) => !off && setPts(v));
      },
      { rootMargin: "120px" },
    );
    io.observe(el.current);
    return () => {
      off = true;
      io.disconnect();
    };
  }, [key, pts]);
  if (!pts) return <span ref={el} className="block" style={{ width: stretch ? "100%" : w, height: h }} aria-hidden>{pts === null && <span className="mt-[16px] block h-px w-full bg-white/10" />}</span>;
  const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * w, h - 3 - ((v - lo) / span) * (h - 6)] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const up = pts[pts.length - 1]! >= pts[0]!;
  const c = up ? "#6fe7a8" : "#ff4560";
  const id = `sp-${key.slice(2, 10)}`;
  return (
    <span ref={el} className="block" title={`7 days: ${up ? "+" : ""}${(((pts[pts.length - 1]! - pts[0]!) / pts[0]!) * 100).toFixed(2)}%`}>
      <svg width={stretch ? "100%" : w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio={stretch ? "none" : undefined} className="block overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={c} stopOpacity="0.28" />
            <stop offset="1" stopColor={c} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line}L${w},${h}L0,${h}Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke={c} strokeWidth={1.4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {!stretch && <circle cx={xy[xy.length - 1]![0]} cy={xy[xy.length - 1]![1]} r={2.2} fill={c} />}
      </svg>
    </span>
  );
}

/**
 * The move over the last hour, day and week, from the same hourly closes as the week line (the last close is the
 * current hour). A span the stored history does not reach shows a dash, never a guess.
 */
export function Moves({ token }: { token: string }) {
  const key = token.toLowerCase();
  const [pts, setPts] = useState<number[] | null | undefined>(() => sparkCache.get(key));
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (pts !== undefined || !el.current) return;
    let off = false;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        io.disconnect();
        askSpark(key, (v) => !off && setPts(v));
      },
      { rootMargin: "120px" },
    );
    io.observe(el.current);
    return () => {
      off = true;
      io.disconnect();
    };
  }, [key, pts]);
  const full = fullWeek.has(key);
  const at = (back: number) => (full && pts && pts.length > back ? (pts[pts.length - 1]! / pts[pts.length - 1 - back]! - 1) * 100 : null);
  const cells = [
    { k: "1h", v: at(1) },
    { k: "1d", v: at(24) },
    { k: "1w", v: pts && pts.length >= 160 ? at(pts.length - 1) : null },
  ];
  const why = full ? "" : "the server is still reading this token's week from the chain";
  return (
    <span ref={el} className="grid grid-cols-3 gap-2 text-right font-mono text-[11.5px] tabular-nums">
      {cells.map((c) => (
        <span key={c.k} title={why || `${c.k} change, from the swaps on chain`}>
          <span className="block text-[9.5px] text-(--stx-dim)">{c.k}</span>
          {c.v == null ? <span className="text-(--stx-dim)">—</span> : <span className={c.v > 0.005 ? "text-leaf" : c.v < -0.005 ? "text-flesh" : "text-(--stx-muted)"}>{`${c.v > 0 ? "+" : ""}${c.v.toFixed(Math.abs(c.v) >= 10 ? 1 : 2)}%`}</span>}
        </span>
      ))}
    </span>
  );
}

/** Logos stacked with a small overlap: a basket's parts or a pool's pair, the first on top. */
export function AvatarStack({ items, size = 22, max = 5 }: { items: { token: string; symbol: string }[]; size?: number; max?: number }) {
  const shown = items.slice(0, max);
  return (
    <span className="flex items-center" style={{ paddingLeft: size * 0.3 }}>
      {shown.map((x, i) => (
        <span key={x.token} className="rounded-full ring-2 ring-(--stx-panel)" style={{ marginLeft: -size * 0.3, zIndex: shown.length - i }}>
          <TokenAvatar address={x.token} symbol={x.symbol} stock size={size} className="!rounded-full" />
        </span>
      ))}
      {items.length > max && <span className="ml-1.5 text-[11px] text-(--stx-muted)">{`+${items.length - max}`}</span>}
    </span>
  );
}
