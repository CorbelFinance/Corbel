"use client";

/**
 * Stocks · the weekend gap. Each issuer stock token's pool price on Robinhood Chain against the stock's
 * last close. When the stock market is shut the token still trades; this is how far it has drifted.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { fmtPx } from "./Candles";
import { TokenAvatar } from "./TokenAvatar";
import { Idle } from "./kit";
import { Panel } from "./stocks/Workspace";

type Row = { token: string; symbol: string; name: string; chain: number; mult?: number; liquidity: number | null; deep?: boolean | null; pool?: "v2" | "v4"; base: string; close: number | null; closeAt: number | null; last: number | null; gap: number | null };
/** Below this a pool's price is a signal, not a size you can trade. */
const THIN = 1000;
/** A gap past this on a pool whose depth is not read is the pool being off, not the stock drifting. */
const WILD = 0.25;
/** The gap means something only where the pool can carry a trade. */
const real = (r: Row) => r.gap !== null && r.close !== null && (r.deep != null ? r.deep : r.liquidity !== null ? r.liquidity >= THIN : Math.abs(r.gap) <= WILD);
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toFixed(v < 10 ? 2 : 0)}`);

/** US regular session in UTC (Mon–Fri, 14:30–21:00 in winter, 13:30–20:00 in summer). Holidays are not modelled. */
function session(d: Date) {
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return "Weekend: the stock market is shut, tokens still trade";
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const summer = d.getUTCMonth() > 2 && d.getUTCMonth() < 10;
  const open = summer ? 13 * 60 + 30 : 14 * 60 + 30;
  return m >= open && m < open + 390 ? "Market open" : "Market closed: tokens still trade";
}

export function WeekendGap() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [state, setState] = useState<"loading" | "warming" | "ok" | "error">("loading");
  const [src, setSrc] = useState("");
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    let off = false;
    let timer: ReturnType<typeof setTimeout>;
    void Promise.resolve().then(() => setNow(new Date()));
    const load = () =>
      fetch("/api/gap")
        .then(async (r) => ({ code: r.status, j: (await r.json()) as { rows?: Row[]; source?: string; error?: string } }))
        .then(({ code, j }) => {
          if (off) return;
          if (code === 202) return (setState("warming"), (timer = setTimeout(load, 15_000)));
          if (!j.rows) return setState("error");
          setRows(j.rows);
          setSrc(j.source ?? "");
          setState("ok");
        })
        .catch(() => !off && setState("error"));
    void load();
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, []);

  const deep = rows?.filter((r) => r.liquidity !== null && r.liquidity >= THIN && r.gap !== null) ?? [];
  const shown = rows?.filter(real) ?? [];
  const off = rows?.filter((r) => !real(r)) ?? [];
  const widest = [...deep].sort((a, b) => Math.abs(b.gap!) - Math.abs(a.gap!))[0];

  const maxGap = Math.max(...shown.map((r) => Math.abs(r.gap ?? 0)), 0.001);
  return (
    <Panel
      title="Weekend gap"
      note={now ? session(now) : "…"}
      flush
      foot={
        <span className="flex flex-wrap justify-between gap-2">
          <span>Chain = the pool&apos;s mid price per share (the token&apos;s dividend multiplier taken out, from 3 Dec 2026) · Close = last regular session, {src || "public chart data"}</span>
          <span>Holidays not modelled</span>
        </span>
      }
    >
      {state === "error" && <p className="mx-4 mb-3 rounded-lg bg-flesh/10 px-3 py-2 text-[13px] text-text">The gap could not be read right now.</p>}
      {!rows && state !== "error" && <Idle className="min-h-48">{state === "warming" ? "Reading pool prices and last closes. The first read takes a minute." : "Reading…"}</Idle>}
      {rows && (
        <>
          {rows.every((r) => r.close === null) && <p className="mx-4 mb-3 rounded-lg bg-flesh/10 px-3 py-2 text-[13px] text-text">Last closes could not be read right now. Chain prices are live; the gap returns with the next read.</p>}
          {widest && (
            <p className="px-4 pb-3 text-[12.5px] text-muted">
              Widest gap with real depth: <b className="font-mono font-medium text-text">{widest.symbol}</b> trades{" "}
              <b className={cx("font-mono font-medium", widest.gap! >= 0 ? "text-leaf" : "text-flesh")}>
                {widest.gap! >= 0 ? "+" : ""}
                {(widest.gap! * 100).toFixed(2)}%
              </b>{" "}
              from its last close, in a pool of {usd(widest.liquidity ?? 0)}.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="stx-table min-w-[720px]">
              <caption className="sr-only">Issuer stock tokens: chain price against the last close</caption>
              <thead>
                <tr>
                  <th scope="col">Token</th>
                  <th scope="col" className="num">Last close</th>
                  <th scope="col" className="num">On chain now</th>
                  <th scope="col">Gap</th>
                  <th scope="col" className="num">Pool</th>
                  <th scope="col">
                    <span className="sr-only">Chart</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const thin = r.liquidity !== null && r.liquidity < THIN;
                  return (
                    <tr key={r.token}>
                      <th scope="row">
                        <span className="flex items-center gap-2.5">
                          <TokenAvatar address={r.token} symbol={r.symbol} stock size={24} />
                          <span className="min-w-0">
                            <span className="block font-mono text-[12.5px] font-semibold text-text">{r.symbol}</span>
                            <span className="block truncate text-[11.5px] text-(--stx-dim)">{r.name}</span>
                          </span>
                        </span>
                      </th>
                      <td className="num text-muted">
                        {r.close !== null ? `$${fmtPx(r.close)}` : "—"}
                        {r.closeAt && <span className="block text-[11px] text-(--stx-dim)">{new Date(r.closeAt * 1000).toUTCString().slice(0, 11)}</span>}
                      </td>
                      <td className="num text-text">${fmtPx(r.chain)}</td>
                      <td>
                        {r.gap === null ? (
                          <span className="text-(--stx-dim)">—</span>
                        ) : (
                          <span className="flex items-center gap-3">
                            <span className="relative h-[5px] w-24 shrink-0 rounded-full bg-[#15181d]">
                              <span aria-hidden className="absolute top-[-3px] left-1/2 h-[11px] w-px bg-white/20" />
                              <span className={cx("absolute top-0 h-full rounded-full", thin ? "bg-[#3a4049]" : r.gap >= 0 ? "left-1/2 bg-leaf" : "right-1/2 bg-flesh", r.gap >= 0 ? "left-1/2" : "right-1/2")} style={{ width: `${(Math.abs(r.gap) / maxGap) * 50}%` }} />
                            </span>
                            <span className={cx("font-mono text-[12.5px] tabular-nums", thin ? "text-muted" : r.gap >= 0 ? "text-leaf" : "text-flesh")}>{`${r.gap >= 0 ? "+" : ""}${(r.gap * 100).toFixed(2)}%`}</span>
                          </span>
                        )}
                      </td>
                      <td className="num">
                        {r.liquidity === null ? <span className="text-(--stx-dim)">{r.deep ? "v4 · takes $1K" : "v4 · depth not read"}</span> : <span className={thin ? "text-flesh" : "text-text"}>{usd(r.liquidity)}</span>}
                        {thin && <span className="block text-[11px] text-(--stx-dim)">thin: a signal, not a size</span>}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <Link href={`/app/trade/terminal?token=${r.token}`} className="text-[12px] text-muted hover:text-text">
                          Chart →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {off.length > 0 && (
            <p className="border-t border-(--stx-line) px-4 py-3 text-[12px] text-muted">
              <span className="text-text">{off.length} more</span> trade in pools too thin to price against the close:{" "}
              {off.map((r, i) => (
                <span key={r.token}>
                  {i > 0 && ", "}
                  <Link href={`/app/trade/terminal?token=${r.token}`} className="font-mono text-text hover:underline">
                    {r.symbol}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
