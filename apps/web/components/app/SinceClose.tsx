"use client";

/**
 * Weekend summary (roadmap): while New York is closed, what each stock token did against the price recorded at the
 * last regular close. From /api/stockmarket's `sinceClose` (lib/closeMark): our own five-minute reads, so the range is
 * what those reads saw. Hidden while the session is open.
 */
import Link from "next/link";
import { cx } from "@corbel/ui";
import { TokenAvatar } from "./TokenAvatar";

export type Since = { closeAt: number; at: number; up: number; down: number; all: number; rows: { token: string; symbol: string; close: number; last: number; hi: number; lo: number; change: number }[] };

const px = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 2 : 4 })}`;
const pc = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(2)}%`;
const when = (t: number) => new Date(t).toUTCString().slice(0, 22).replace(",", "") + " UTC";

export function SinceClose({ s }: { s: Since | null | undefined }) {
  if (!s || !s.rows.length) return null;
  const top = s.rows.slice(0, 10);
  const max = Math.max(...top.map((r) => Math.abs(r.change)), 0.001);
  return (
    <section aria-label="Since the close" className="stx-panel">
      <header className="stx-head">
        <p className="stx-title">While the market was closed</p>
        <span className="stx-note font-mono">{`since the close ${when(s.closeAt)} · ${s.up} up · ${s.down} down · ${s.all - s.up - s.down} flat`}</span>
      </header>
      <ul className="px-2 pb-2">
        {top.map((r) => (
          <li key={r.token}>
            <Link href={`/app/trade/terminal?token=${r.token}`} className="grid w-full grid-cols-[6rem_1fr_minmax(0,7rem)] items-center gap-3 rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-white/[0.03] sm:grid-cols-[6rem_1fr_minmax(0,10rem)_minmax(0,12rem)_5rem]">
              <span className="flex min-w-0 items-center gap-2"><TokenAvatar address={r.token} symbol={r.symbol} stock size={20} className="ring-1 ring-white/10" /><span className="truncate font-mono text-text">{r.symbol}</span></span>
              <span className="relative h-[5px] rounded-full bg-[#15181d]">
                <span className={cx("absolute top-0 h-full rounded-full", r.change >= 0 ? "left-1/2 bg-leaf" : "right-1/2 bg-flesh")} style={{ width: `${(Math.abs(r.change) / max) * 50}%` }} />
              </span>
              <span className="hidden font-mono text-muted sm:block">{`${px(r.close)} → ${px(r.last)}`}</span>
                            <span className={cx("text-right font-mono tabular-nums", r.change > 0 ? "text-leaf" : r.change < 0 ? "text-flesh" : "text-muted")}>{pc(r.change)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="stx-foot">{`Against the price we recorded at the last regular close; range from our reads every five minutes, last ${when(s.at)}. Facts, not a forecast of the open.`}</p>
    </section>
  );
}
