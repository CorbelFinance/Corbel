"use client";

/**
 * The wait for a wallet read. A first read of a busy wallet can take up to two minutes (every token it ever touched
 * is read from its first block), so the wait says what is being read, ticks each part when its own request answers,
 * and counts the seconds against those two minutes. Nothing here is estimated: a part is ticked only when it is in.
 */
import { useEffect, useState, type CSSProperties } from "react";
import { cx } from "@corbel/ui";

/** Seconds since `on` turned true; 0 while off. */
export function useSince(on: boolean) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t0 = Date.now();
    void Promise.resolve().then(() => setS(0));
    const t = setInterval(() => setS(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, [on]);
  return s;
}

/** A shimmer block sized inline, so the size holds against the skeleton's own default size. */
export function Skel({ w = "100%", h = "1em", round = 4, className }: { w?: CSSProperties["width"]; h?: CSSProperties["height"]; round?: number | string; className?: string }) {
  return <i className={cx("stx-skel", className)} style={{ display: "block", width: w, height: h, borderRadius: round }} aria-hidden />;
}

export type Part = { k: string; line: string; done: boolean };

export function Reading({ addr, parts, note, bare, limit = 120 }: { addr: string; parts: Part[]; note?: string; bare?: boolean; limit?: number }) {
  const s = useSince(true);
  const done = parts.filter((p) => p.done).length;
  const over = s > limit;
  const body = (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-4">
        <p className="text-[14px] text-(--stx-text)">{over ? `Still reading ${addr.slice(0, 6)}…${addr.slice(-4)}: this wallet is large` : `Reading ${addr.slice(0, 6)}…${addr.slice(-4)} from the chain`}</p>
        <span className="font-mono text-[12px] tabular-nums text-(--stx-muted)">{`${done} of ${parts.length} in · ${s}s`}</span>
      </div>
      {/* time against the usual first read; past it the bar stops pretending to fill and sweeps instead */}
      <div className="wd-bar mx-5 mt-3" title="Seconds so far">
        {over ? <i className="wd-sweep" style={{ width: "30%", background: "var(--stx-acc)" }} /> : <i style={{ width: `${Math.min(96, (s / limit) * 100)}%`, background: "var(--stx-acc)", transition: "width 1s linear" }} />}
      </div>
      <ul className="grid gap-x-6 px-5 py-4 sm:grid-cols-2">
        {parts.map((p) => (
          <li key={p.k} className="flex items-start gap-2.5 py-1.5">
            <span
              className={cx("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px]", p.done ? "text-(--stx-up)" : "text-(--stx-acc)")}
              style={{ background: p.done ? "rgba(111,231,168,0.1)" : "rgba(255,122,168,0.08)", boxShadow: `inset 0 0 0 1px ${p.done ? "rgba(111,231,168,0.35)" : "rgba(255,122,168,0.3)"}` }}
              aria-label={p.done ? "read" : "reading"}
            >
              {p.done ? "✓" : <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
            </span>
            <span className="min-w-0">
              <span className={cx("block text-[13px]", p.done ? "text-(--stx-text)" : "text-(--stx-muted)")}>{p.k}</span>
              <span className="block text-[12px] text-(--stx-dim)">{p.line}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="stx-foot">
        {note ??
          (over
            ? "Every token it holds is priced in its own pools, one by one, and a wallet with many tokens takes several minutes the first time. Leave the page open or move between the tabs; the read carries on."
            : "A first read of a busy wallet takes a while: every token it ever touched is read from its first block, then priced in its pools. You can move between the tabs meanwhile; the read carries on.")}
      </p>
    </>
  );
  return bare ? (
    <div aria-busy>{body}</div>
  ) : (
    <section className="stx-panel overflow-hidden" aria-busy>
      {body}
    </section>
  );
}
