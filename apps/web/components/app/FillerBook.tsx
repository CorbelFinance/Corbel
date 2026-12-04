"use client";

/**
 * Trade · Filler desk, the live part: CorbelOrders' public book on Robinhood Chain (/api/orders/book). Which orders
 * wait, which slice may be filled right now and what the pool pays against its floor, the tip a filler takes for it;
 * then the fills that happened and who made them. Anyone can fill: the call is fill(id, path, deadline) and the tip
 * comes out of the slice. Refreshes every 20 seconds; when Orders are not open on the site it says so and the
 * interface below stays as the spec.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { Instrument, Led, short } from "./kit";

type Open = { id: number; owner: string; tokenIn: string; tokenOut: string; fillsLeft: number; perFill: string; floor: string; interval: number; nextAt: number; expiry: number; due: boolean; quote: string | null; tip: string; tipBps: number };
type Fill = { id: number; filler: string; tokenIn: string; tokenOut: string; amountIn: string; amountOut: string; tip: string; block: number; tx: string };
type Book = { mode: "live" | "off"; contract?: string; head?: number; now?: number; orders?: number; open?: Open[]; fills?: Fill[]; fillers?: { filler: string; fills: number; tips: Record<string, number>; last: number }[]; fillsRead?: { to: number; complete: boolean }; error?: string };

const EXPLORER = "https://robinhoodchain.blockscout.com";
const num = (v: string | number) => {
  const n = Number(v);
  return n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 6 : n < 100 ? 4 : 2 });
};
const wait = (s: number) => (s <= 0 ? "now" : s < 3600 ? `${Math.ceil(s / 60)} min` : s < 86_400 ? `${(s / 3600).toFixed(1)} h` : `${(s / 86_400).toFixed(1)} d`);

export function FillerBook() {
  const [b, setB] = useState<Book | null>(null);
  useEffect(() => {
    let off = false;
    const load = () =>
      fetch("/api/orders/book")
        .then(async (r) => {
          // 202: the first read after a start is still running; ask again in 3 s
          if (r.status === 202) return void (!off && setTimeout(load, 3_000));
          const j = (await r.json()) as Book;
          if (!off) setB(j);
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 20_000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);

  if (b && b.mode !== "live")
    return (
      <Instrument code="T-30" title="Order book" status={<Led tone="off" label="Not open on the site" />}>
        <p className="px-5 py-5 text-[14px] text-muted">{b.error ?? "Orders are not open on the site yet."} The calls a filler makes and the keeper loop are below.</p>
      </Instrument>
    );

  const open = b?.open ?? [];
  const due = open.filter((o) => o.due);
  const fills = b?.fills ?? [];
  // the chain's time at the last read; the next read (every 20 s) moves it on
  const now = b?.now ?? 0;
  return (
    <div className="space-y-6">
      <Instrument
        code="T-20"
        title="Order book"
        busy={!b}
        status={<Led tone={b ? "on" : "off"} live={!!b} label={b ? `block ${b.head?.toLocaleString("en-US")}` : "Reading the contract"} />}
        foot={
          <span>
            {`CorbelOrders ${b?.contract ? short(b.contract) : ""} on Robinhood Chain. A slice is due when its time has come and the pool pays at least its floor; anyone may fill it with fill(id, path, deadline) and keep the tip. Read every 20 seconds; the same book is at `}
            <a href="/api/orders/book" className="underline underline-offset-4">/api/orders/book</a>.
          </span>
        }
      >
        <div className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
          {(
            [
              ["Orders placed", b?.orders ?? null],
              ["Waiting", b ? open.length : null],
              ["Due now", b ? due.length : null],
              ["Fills", b ? fills.length : null],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="bg-bg px-5 py-3">
              <p className="text-[12.5px] text-muted">{k}</p>
              <p className={cx("font-mono text-[22px]", k === "Due now" && v ? "text-leaf" : "text-text")}>{v === null ? "—" : v}</p>
            </div>
          ))}
        </div>
        {b && !open.length ? (
          <p className="px-5 py-5 text-[14px] text-muted">No order is waiting right now. New orders appear here the block they are placed.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[12px] text-muted">
                  {["#", "Slice", "Floor", "Pool pays now", "Next slice", "Left", "Tip"].map((h, i) => (
                    <th key={h} scope="col" className={cx("px-4 py-2 font-normal", i > 0 && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono">
                {open.map((o) => {
                  const ratio = o.quote ? Number(o.quote) / Number(o.floor) : null;
                  return (
                    <tr key={o.id} className={cx("border-b border-line/60", o.due && "bg-leaf/[0.05]")}>
                      <td className="px-4 py-2.5 text-muted">{o.id}</td>
                      <td className="px-4 py-2.5 text-right text-text">{`${num(o.perFill)} ${o.tokenIn} → ${o.tokenOut}`}</td>
                      <td className="px-4 py-2.5 text-right text-text">{`${num(o.floor)} ${o.tokenOut}`}</td>
                      <td className="px-4 py-2.5 text-right">
                        {o.quote === null ? (
                          <span className="text-muted">not due</span>
                        ) : (
                          <span className={cx("inline-flex items-center gap-2", o.due ? "text-leaf" : "text-amber")}>
                            {num(o.quote)}
                            {ratio !== null && <span className="text-[11.5px] text-muted">{`${ratio >= 1 ? "+" : "−"}${Math.abs((ratio - 1) * 100).toFixed(2)}%`}</span>}
                          </span>
                        )}
                      </td>
                      <td className={cx("px-4 py-2.5 text-right", o.due ? "text-leaf" : "text-muted")}>{o.due ? "due now" : wait(o.nextAt - now)}</td>
                      <td className="px-4 py-2.5 text-right text-text">{o.fillsLeft}</td>
                      <td className="px-4 py-2.5 text-right text-text">{`${num(o.tip)} ${o.tokenIn}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Instrument>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Instrument code="T-31" title="Latest fills" busy={!b} foot={b?.fillsRead && !b.fillsRead.complete ? <span>{`Fills read up to block ${b.fillsRead.to.toLocaleString("en-US")}; the rest comes in with the next reads.`}</span> : undefined}>
          {b && !fills.length ? (
            <p className="px-5 py-5 text-[14px] text-muted">No fills yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {fills.slice(0, 12).map((f) => (
                <li key={f.tx + f.id} className="grid grid-cols-[6.5rem_2.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-2.5 font-mono text-[12.5px] sm:grid-cols-[6.5rem_2.5rem_minmax(0,1fr)_auto]">
                  <span className="text-muted">{`#${f.block.toLocaleString("en-US")}`}</span>
                  <span className="text-muted">{`#${f.id}`}</span>
                  <span className="col-span-3 row-start-2 truncate text-text sm:col-span-1 sm:row-start-auto">{`${num(f.amountIn)} ${f.tokenIn} → ${num(f.amountOut)} ${f.tokenOut} · tip ${num(f.tip)}`}</span>
                  <a href={`${EXPLORER}/tx/${f.tx}`} target="_blank" rel="noreferrer" className="justify-self-end text-muted hover:text-text">
                    {`${short(f.filler)} ↗`}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Instrument>
        <Instrument code="T-32" title="Fillers" busy={!b} foot={<span>Every address that filled a slice, with what it earned in tips.</span>}>
          {b && !(b.fillers ?? []).length ? (
            <p className="px-5 py-5 text-[14px] text-muted">Nobody has filled yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {(b?.fillers ?? []).slice(0, 10).map((x, i) => (
                <li key={x.filler} className="grid grid-cols-[1.5rem_minmax(0,1fr)_4rem] items-center gap-x-3 gap-y-1 px-4 py-2.5 font-mono text-[12.5px] sm:grid-cols-[1.5rem_minmax(0,1fr)_4rem_minmax(0,9rem)]">
                  <span className="text-muted">{i + 1}</span>
                  <a href={`${EXPLORER}/address/${x.filler}`} target="_blank" rel="noreferrer" className="truncate text-text hover:underline">
                    {short(x.filler)}
                  </a>
                  <span className="text-right text-text">{`${x.fills} fill${x.fills === 1 ? "" : "s"}`}</span>
                  <span className="col-span-2 col-start-2 truncate text-muted sm:col-span-1 sm:col-start-auto sm:text-right">
                    {Object.entries(x.tips)
                      .map(([k, v]) => `${num(v)} ${k}`)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Instrument>
      </div>
    </div>
  );
}
