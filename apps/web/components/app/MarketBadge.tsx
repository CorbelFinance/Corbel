"use client";

/**
 * Whether the real US market is open, next to a stock price (roadmap: "Market open or closed"). Green when the regular
 * session runs, amber in pre-market and after-hours, grey when closed, with the time to the next open. Ticks once a
 * minute; the server renders nothing so the first paint never disagrees with the clock.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { marketState, untilText, type MarketState } from "@/lib/marketHours";

export function MarketBadge({ compact = false, className }: { compact?: boolean; className?: string }) {
  const [s, setS] = useState<MarketState | null>(null);
  useEffect(() => {
    const tick = () => setS(marketState());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);
  if (!s) return null;
  const tone = s.id === "open" ? "#6fe7a8" : s.id === "extended" ? "#e3b341" : "#8d9aa6";
  return (
    <span title={s.note} className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11.5px]", className)} style={{ color: tone, borderColor: `${tone}55`, background: `${tone}12` }}>
      <i className={cx("h-1.5 w-1.5 rounded-full", s.id === "open" && "animate-pulse")} style={{ background: tone }} />
      {s.label}
      {!compact && s.next && <span className="text-muted">{`· opens ${untilText(s.next)}`}</span>}
    </span>
  );
}
