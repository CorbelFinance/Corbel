"use client";

/**
 * Orders: limit buy, take profit, stop, DCA and TWAP, kept in this browser. While Corbel is open the page reads each
 * token's price once a minute; an order whose price is reached (or whose next slice is due) turns ready, and Fill opens
 * the swap with the amounts filled in for your wallet to sign. Nothing is held for you: orders that fill on their own
 * from escrow come with the Orders contract.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cx } from "@corbel/ui";
import { Instrument } from "./kit";

type Kind = "limit" | "takeprofit" | "stop" | "dca" | "twap" | "event" | "bracket";
type Order = {
  id: string;
  kind: Kind;
  token: string;
  symbol: string;
  /** USD price that triggers a limit, take profit or stop */
  price?: number;
  /** USDG for a buy slice, tokens for a sell slice */
  amount: number;
  side: "buy" | "sell";
  /** DCA / TWAP: slices in all, minutes between them, slices done */
  parts?: number;
  every?: number;
  done: number;
  next?: number;
  created: number;
  state: "waiting" | "ready" | "done" | "cancelled" | "skipped";
  /** Exit on event: what makes it ready, and what did */
  on?: { creator: boolean; pool: boolean };
  why?: string;
  /** a ready buy was checked again before it may fill */
  checked?: boolean;
  /** when the last check was tried; a check that did not answer is tried again a minute later, not in a loop */
  checkTry?: number;
  /** a take profit and a stop placed together: when one fills, the other is cancelled */
  pair?: string;
  /** TWAP price line, USD: sell parts wait while the price is below it, buy parts while it is above */
  line?: number;
};
/** What the market read gives an event order: the creator, its sells, and liquidity moves (lib market). */
type Mk = { dev?: { address: string } | null; reserves?: { token: number; base: number } | null; pool?: { kind: "v2" | "v4" }; trades?: { t: number; side: "buy" | "sell"; who: string; from?: string }[]; lp?: { t: number; kind: "add" | "remove"; base: number | null; from?: string }[] };
/**
 * Stop on an event (roadmap, 2026-12-02): the first reason after the order was placed. The creator selling: a sell from
 * the creator's wallet. Liquidity pulled: one V2 removal of a quarter of the pool's base side or more; a v4 pool shows
 * no amounts, so there only a removal signed by the creator counts.
 */
export function eventWhy(o: Pick<Order, "created" | "on">, m: Mk | undefined): string | null {
  if (!m) return null;
  const since = Math.floor(o.created / 1000), dev = m.dev?.address?.toLowerCase();
  if (o.on?.creator && dev) {
    const s = (m.trades ?? []).find((x) => x.t >= since && x.side === "sell" && (x.from ?? x.who)?.toLowerCase() === dev);
    if (s) return "the creator sold";
  }
  if (o.on?.pool) {
    for (const e of m.lp ?? []) {
      if (e.t < since || e.kind !== "remove") continue;
      if (e.base != null && m.reserves && e.base / (m.reserves.base + e.base) >= 0.25) return "a quarter of the pool was pulled";
      if (e.base == null && dev && e.from?.toLowerCase() === dev) return "the creator pulled liquidity";
    }
  }
  return null;
}

const KEY = "corbel.orders.v1";
const KINDS: { id: Kind; label: string; line: string }[] = [
  { id: "limit", label: "Limit buy", line: "Buy when the price falls to your level" },
  { id: "takeprofit", label: "Take profit", line: "Sell when the price rises to your level" },
  { id: "stop", label: "Stop", line: "Sell when the price falls to your level" },
  { id: "dca", label: "DCA", line: "Buy the same amount on a schedule" },
  { id: "twap", label: "TWAP", line: "Split one big trade into timed parts" },
  { id: "event", label: "Exit on event", line: "Sell when the creator sells or liquidity is pulled" },
  { id: "bracket", label: "Take profit + stop", line: "Sell at your higher price or your lower one, whichever comes first; the other is cancelled" },
];
const load = (): Order[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Order[];
  } catch {
    return [];
  }
};
const save = (o: Order[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    /* private window: orders last until the tab closes */
  }
};
const fmt = (v: number) => (v >= 1 ? v.toLocaleString("en-US", { maximumFractionDigits: 4 }) : v.toPrecision(4));

export function OrdersDesk() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  const [mk, setMk] = useState<Record<string, Mk>>({});
  const [onCreator, setOnCreator] = useState(true);
  const [onPool, setOnPool] = useState(true);
  const [now, setNow] = useState(0);
  const [kind, setKind] = useState<Kind>("limit");
  const [token, setToken] = useState("");
  const [price, setPrice] = useState("");
  const [stopPrice, setStopPrice] = useState("");
  const [amount, setAmount] = useState("");
  const [parts, setParts] = useState("5");
  const [every, setEvery] = useState("60");
  const [line, setLine] = useState("");
  const [twapSide, setTwapSide] = useState<"buy" | "sell">("sell");
  // opened from the terminal's Limit tab (the token comes with the link) or from Sell in parts (a whole TWAP: token,
  // total amount, parts and minutes apart; the amount here is per part)
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    const t = u.get("token");
    if (!t || !/^0x[0-9a-fA-F]{40}$/.test(t)) return;
    void Promise.resolve().then(() => {
      setToken((v) => v || t);
      if (u.get("kind") !== "twap") return;
      const n = Math.round(Number(u.get("parts"))), total = Number(u.get("amount")), m = Math.round(Number(u.get("every")));
      setKind("twap");
      setTwapSide(u.get("side") === "buy" ? "buy" : "sell");
      if (n >= 2 && n <= 100) setParts(String(n));
      if (m >= 5) setEvery(String(m));
      if (total > 0 && n >= 2) setAmount(String(Number((total / n).toPrecision(8))));
    });
  }, []);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setOrders(load());
      setNow(Date.now());
    });
  }, []);
  const update = useCallback((f: (o: Order[]) => Order[]) => setOrders((cur) => {
    const next = f(cur);
    save(next);
    return next;
  }), []);

  // prices for the tokens with open orders, once a minute
  const open = useMemo(() => orders.filter((o) => o.state === "waiting" || o.state === "ready"), [orders]);
  const tokens = useMemo(() => [...new Set(open.map((o) => o.token))], [open]);
  useEffect(() => {
    let off = false;
    const read = async () => {
      setNow(Date.now());
      for (const t of tokens) {
        const j = (await fetch(`/api/market?token=${t}&auto=1`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as ({ price: number | null; base: { usd: number } } & Mk) | null;
        if (!off) setPrices((p) => ({ ...p, [t]: j?.price != null ? j.price * (j.base?.usd || 1) : (p[t] ?? null) }));
        if (!off && j) setMk((m) => ({ ...m, [t]: { dev: j.dev, reserves: j.reserves, pool: j.pool, trades: j.trades, lp: j.lp } }));
      }
    };
    void read();
    const id = setInterval(read, 60_000);
    return () => {
      off = true;
      clearInterval(id);
    };
  }, [tokens]);

  // an order turns ready when its price is reached or its next slice is due
  useEffect(() => {
    if (!now) return;
    const due = (o: Order) => {
      const p = prices[o.token];
      // a price line for parts (roadmap, 2026-12-02): a TWAP part waits while the market is past the line
      if (o.kind === "twap" && o.line && (p == null || (o.side === "sell" ? p < o.line : p > o.line))) return false;
      if (o.kind === "dca" || o.kind === "twap") return (o.next ?? 0) <= now;
      if (o.kind === "event") return eventWhy(o, mk[o.token]) !== null;
      if (p == null || o.price == null) return false;
      return o.kind === "limit" || o.kind === "stop" ? p <= o.price : p >= o.price;
    };
    const changed = orders.some((o) => o.state === "waiting" && due(o));
    if (changed) void Promise.resolve().then(() => update((cur) => cur.map((o) => (o.state === "waiting" && due(o) ? { ...o, state: "ready", why: o.kind === "event" ? (eventWhy(o, mk[o.token]) ?? undefined) : undefined } : o))));
  }, [prices, mk, now, orders, update]);

  // No fill on a failed check (roadmap, 2026-12-02): a buy that turns ready is checked again first; a token that now
  // fails any check is skipped with the reason instead of being offered for a fill
  const checking = useMemo(() => orders.filter((o) => o.state === "ready" && o.side === "buy" && !o.checked && (!o.checkTry || now - o.checkTry >= 60_000)), [orders, now]);
  useEffect(() => {
    if (!checking.length) return;
    let off = false;
    void (async () => {
      for (const o of checking) {
        const j = (await fetch(`/api/token?q=${o.token}&auto=1`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { checks?: { name: string; result: string }[] } | null;
        if (off) return;
        const bad = (j?.checks ?? []).find((c) => c.result === "fail");
        update((cur) => cur.map((x) => (x.id !== o.id ? x : bad ? { ...x, state: "skipped", checked: true, why: `the token now fails ${bad.name}` } : { ...x, checked: !!j?.checks, checkTry: Date.now() })));
      }
    })();
    return () => {
      off = true;
    };
  }, [checking, update]);

  async function add() {
    setErr(null);
    const t = token.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(t)) return setErr("Paste the token's contract address (0x…).");
    const a = Number(amount);
    if (!(a > 0)) return setErr("Enter an amount above zero.");
    const p = Number(price);
    const timed = kind === "dca" || kind === "twap";
    const ev = kind === "event";
    if (ev && !onCreator && !onPool) return setErr("Pick at least one event.");
    if (!timed && !ev && !(p > 0)) return setErr("Enter the trigger price in USD.");
    const n = Math.round(Number(parts)), m = Math.round(Number(every));
    if (timed && (!(n >= 2 && n <= 100) || !(m >= 5 && m <= 10_080))) return setErr("Use 2 to 100 parts, 5 minutes to 7 days apart.");
    const j = (await fetch(`/api/market?token=${t}&auto=1`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { token?: { symbol: string } } | null;
    if (!j?.token) return setErr("No pool found for that token.");
    const side: "buy" | "sell" = kind === "limit" || kind === "dca" ? "buy" : kind === "twap" ? twapSide : "sell";
    if (kind === "bracket") {
      // Take profit and stop on one amount (roadmap, 2026-12-02): two linked sells, the first to fill cancels the other
      const sp = Number(stopPrice);
      if (!(sp > 0) || !(sp < p)) return setErr("The stop price must be above zero and below the take profit price.");
      const pair = Math.random().toString(36).slice(2), at = Date.now();
      const leg = (k: "takeprofit" | "stop", pr: number): Order => ({ id: Math.random().toString(36).slice(2), kind: k, token: t, symbol: j.token!.symbol, price: pr, amount: a, side: "sell", done: 0, created: at, state: "waiting", pair });
      update((cur) => [leg("takeprofit", p), leg("stop", sp), ...cur]);
      setStopPrice("");
    } else {
      const o: Order = { id: Math.random().toString(36).slice(2), kind, token: t, symbol: j.token.symbol, price: timed || ev ? undefined : p, amount: a, side, parts: timed ? n : undefined, every: timed ? m : undefined, done: 0, next: timed ? Date.now() : undefined, created: Date.now(), state: "waiting", on: ev ? { creator: onCreator, pool: onPool } : undefined, line: kind === "twap" && Number(line) > 0 ? Number(line) : undefined };
      update((cur) => [o, ...cur]);
    }
    setToken("");
    setPrice("");
    setAmount("");
    setLine("");
  }

  const fillLink = (o: Order) => (o.side === "buy" ? `/app/trade/quote?from=USDG&to=${o.token}&amount=${o.amount}` : `/app/trade/quote?from=${o.token}&to=USDG&amount=${o.amount}`);
  const filled = (o: Order) =>
    update((cur) =>
      cur.map((x): Order => {
        if (x.id !== o.id) return x;
        if (x.kind === "dca" || x.kind === "twap") {
          const done = x.done + 1;
          return done >= (x.parts ?? 1) ? { ...x, done, state: "done" } : { ...x, done, next: Date.now() + (x.every ?? 60) * 60_000, state: "waiting" };
        }
        return { ...x, done: 1, state: "done" };
      }).map((x): Order => (o.pair && x.pair === o.pair && x.id !== o.id && (x.state === "waiting" || x.state === "ready") ? { ...x, state: "cancelled", why: "the other side filled" } : x)),
    );
  // cancelling one side of a take profit + stop cancels both: the amount is one
  const cancel = (o: Order) => update((cur) => cur.map((x) => (x.id === o.id || (o.pair && x.pair === o.pair && (x.state === "waiting" || x.state === "ready")) ? { ...x, state: "cancelled" } : x)));
  const timed = kind === "dca" || kind === "twap";
  const unit = kind === "limit" || kind === "dca" || (kind === "twap" && twapSide === "buy") ? "USDG" : "tokens";

  return (
    <Instrument code="T-20" title="Orders in this browser · any token, only while Corbel is open" foot={<span>Orders wait in this browser and are checked while Corbel is open. Fill opens the swap with the amounts set; your wallet signs it. Nothing is held for you.</span>}>
      <div className="border-b border-line px-4 py-4">
        <div role="group" aria-label="Order type" className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)} title={k.line} className={cx("rounded-full border px-3 py-1 font-mono text-[12px]", kind === k.id ? "border-leaf/60 text-text" : "border-line text-muted hover:text-text")}>
              {k.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[13px] text-muted">{KINDS.find((k) => k.id === kind)!.line}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]">
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Token address 0x…" aria-label="Token address" spellCheck={false} className="h-10 rounded-lg border border-line bg-[#111] px-3 font-mono text-[13px] text-text placeholder:text-muted" />
          {kind === "event" && (
            <div role="group" aria-label="Events" className="flex gap-1">
              {([["creator", "Creator sells", onCreator, setOnCreator], ["pool", "Liquidity pulled", onPool, setOnPool]] as const).map(([id, label, v, set]) => (
                <button key={id} type="button" aria-pressed={v} onClick={() => set(!v)} className={cx("h-10 flex-1 rounded-lg border px-2 font-mono text-[12px]", v ? "border-flesh/60 text-text" : "border-line text-muted")}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {!timed && kind !== "event" && <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder={kind === "bracket" ? "Take profit, USD" : "Price, USD"} aria-label="Trigger price in USD" className="h-10 rounded-lg border border-line bg-[#111] px-3 font-mono text-[13px] text-text placeholder:text-muted" />}
          {kind === "bracket" && <input value={stopPrice} onChange={(e) => setStopPrice(e.target.value)} inputMode="decimal" placeholder="Stop, USD" aria-label="Stop price in USD" className="h-10 rounded-lg border border-line bg-[#111] px-3 font-mono text-[13px] text-text outline-none" />}
          {timed && kind === "twap" && (
            <div role="group" aria-label="Side" className="flex rounded-lg border border-line">
              {(["buy", "sell"] as const).map((s) => (
                <button key={s} type="button" aria-pressed={twapSide === s} onClick={() => setTwapSide(s)} className={cx("flex-1 font-mono text-[12.5px]", twapSide === s ? (s === "buy" ? "text-leaf" : "text-flesh") : "text-muted")}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder={`${timed ? "Each part" : "Amount"}, ${unit}`} aria-label={`Amount in ${unit}`} className="h-10 rounded-lg border border-line bg-[#111] px-3 font-mono text-[13px] text-text placeholder:text-muted" />
          {timed && (
            <>
              <input value={parts} onChange={(e) => setParts(e.target.value)} inputMode="numeric" aria-label="Parts" placeholder="Parts" className="h-10 rounded-lg border border-line bg-[#111] px-3 font-mono text-[13px] text-text" />
              <input value={every} onChange={(e) => setEvery(e.target.value)} inputMode="numeric" aria-label="Minutes between parts" placeholder="Every, min" className="h-10 rounded-lg border border-line bg-[#111] px-3 font-mono text-[13px] text-text" />
              {kind === "twap" && <input value={line} onChange={(e) => setLine(e.target.value)} inputMode="decimal" aria-label="Price line in USD, optional" placeholder={twapSide === "sell" ? "Stop below, USD" : "Stop above, USD"} className="h-10 rounded-lg border border-line bg-[#111] px-3 font-mono text-[13px] text-text outline-none" />}
            </>
          )}
          <button type="button" onClick={() => void add()} className="h-10 rounded-lg bg-leaf px-4 text-[13.5px] font-semibold text-[#06110b] hover:opacity-90">
            Place
          </button>
        </div>
        {err && <p className="mt-2 text-[13px] text-flesh">{err}</p>}
      </div>
      {orders.length === 0 ? (
        <p className="px-4 py-6 text-[13px] text-muted">No orders yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {orders.map((o) => {
            const p = prices[o.token];
            return (
              <li key={o.id} className={cx("grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center", (o.state === "done" || o.state === "cancelled" || o.state === "skipped") && "opacity-50")}>
                <p>
                  <span className={cx("font-mono text-[13px]", o.side === "buy" ? "text-leaf" : "text-flesh")}>{KINDS.find((k) => k.id === o.kind)!.label}</span>{" "}
                  <Link href={`/app/trade/terminal?token=${o.token}`} className="text-[14px] text-text hover:underline">
                    {o.symbol}
                  </Link>
                  <span className="block font-mono text-[12px] text-muted">
                    {o.kind === "dca" || o.kind === "twap" ? `${fmt(o.amount)} ${o.side === "buy" ? "USDG" : o.symbol} × ${o.parts}, every ${o.every} min · ${o.done} done` : o.kind === "event" ? `${fmt(o.amount)} ${o.symbol} when ${[o.on?.creator && "the creator sells", o.on?.pool && "liquidity is pulled"].filter(Boolean).join(" or ")}` : `${fmt(o.amount)} ${o.side === "buy" ? "USDG" : o.symbol} at $${fmt(o.price!)}`}
                  </span>
                </p>
                <p className="font-mono text-[12.5px] text-muted">{p != null ? `now $${fmt(p)}` : "reading the price…"}</p>
                <p className={cx("font-mono text-[12.5px]", o.state === "ready" ? "text-leaf" : "text-muted")}>
                  {o.state === "waiting" && o.kind === "twap" && o.line && prices[o.token] != null && (o.side === "sell" ? prices[o.token]! < o.line : prices[o.token]! > o.line) ? `paused: price ${o.side === "sell" ? "below" : "above"} $${fmt(o.line)}` : o.state === "skipped" ? `skipped: ${o.why ?? "the check failed"}` : o.state === "ready" ? (o.side === "buy" && !o.checked ? "checking the token…" : o.why ? `ready: ${o.why}` : "ready to fill") : o.state === "waiting" ? (o.next && o.next > now ? `next part in ${Math.ceil((o.next - now) / 60_000)} min` : "waiting") : o.state}
                </p>
                <span className="flex gap-2">
                  {o.state === "ready" && (o.side !== "buy" || o.checked) && (
                    <>
                      <Link href={fillLink(o)} className="rounded-full border border-leaf/60 px-3 py-1 text-[12.5px] text-text hover:bg-leaf/10">
                        Fill
                      </Link>
                      <button type="button" onClick={() => filled(o)} className="rounded-full border border-line px-3 py-1 text-[12.5px] text-muted hover:text-text">
                        Mark filled
                      </button>
                    </>
                  )}
                  {(o.state === "waiting" || o.state === "ready") && (
                    <button type="button" onClick={() => cancel(o)} className="rounded-full border border-line px-3 py-1 text-[12.5px] text-muted hover:text-text">
                      Cancel
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Instrument>
  );
}
