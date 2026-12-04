"use client";

/**
 * Credits · your account: the balance, a top-up sent from your own wallet (a USDG transfer to the credits treasury,
 * credited once the chain shows it), model keys with a daily cap each, and every top-up and charge. Credits are spent
 * only, never paid back out: said before anything is sent.
 */
import type { Hex } from "viem";
import { checkRecord, receiptLeaf, recordData, type Step as ProofStep } from "@/lib/proofCheck";
import { ProofSteps } from "@/components/site/ProofSteps";
import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData } from "viem";
import { cx } from "@corbel/ui";
import { AI_ACCESS, INVITE } from "@corbel/config";
import { useSession } from "../app/session";
import { niceError, ready, send, waitReceipt, EXPLORER } from "../app/walletTx";
import { Pick } from "../app/Pick";

type Key = { id: string; label: string; tail: string; cap: number; spentToday: number; created: number };
type Data = {
  open: boolean;
  treasury: string | null;
  markup: number;
  minTopUp: number;
  maxCap: number;
  signedIn: boolean;
  tier?: string | null;
  bonusRate?: number;
  bonusCap?: number;
  balance?: number;
  bonus?: number;
  allowance?: number;
  allowanceLeft?: number;
  bonuses?: { tx: string; usd: number; rate: number; at: number }[];
  deposited?: number;
  spent?: number;
  deposits?: { tx: string; usd: number; block: number; at: number }[];
  spends?: { id?: number; kind: string; ref: string | null; usd: number; at: number }[];
  keys?: Key[];
  invite?: { path: string; invited: number; paying: number; earned: number } | null;
};
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const TRANSFER = [{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }] as const;
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;
const when = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");

export function CreditsAccount() {
  const auth = useSession();
  const [d, setD] = useState<Data | null>(null);
  const [amount, setAmount] = useState("10");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  const [label, setLabel] = useState("");
  const [cap, setCap] = useState("5");
  const [fresh, setFresh] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [capEdit, setCapEdit] = useState("");

  const load = useCallback(() => fetch("/api/credits", { cache: "no-store" }).then((r) => r.json()).then((j: Data) => setD(j)).catch(() => null), []);
  useEffect(() => {
    void Promise.resolve().then(load);
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load, auth.address]);

  async function topUp() {
    if (!d?.treasury || !auth.address) return;
    const a = Number(amount);
    if (!(a >= d.minTopUp)) return setMsg({ ok: false, text: `The smallest top-up is ${d.minTopUp} USDG.` });
    setBusy(true);
    setMsg(null);
    try {
      const p = await ready();
      const data = encodeFunctionData({ abi: TRANSFER, functionName: "transfer", args: [d.treasury as `0x${string}`, BigInt(Math.round(a * 1e6))] });
      const tx = await send(p, auth.address, USDG, data, "top-up");
      setMsg({ ok: true, text: "Sent. It shows on your balance once the chain confirms it, usually within a minute.", tx });
      await waitReceipt(p, tx).catch(() => null);
      void load();
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "The top-up did not go through.") });
    } finally {
      setBusy(false);
    }
  }
  async function keyCall(method: "POST" | "PATCH" | "DELETE", body?: object, id?: string) {
    const r = await fetch(`/api/credits${id ? `?id=${id}` : ""}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const j = (await r.json().catch(() => ({}))) as { key?: string; error?: string };
    if (j.key) setFresh(j.key);
    if (j.error) setMsg({ ok: false, text: j.error });
    void load();
  }

  const shell = (body: React.ReactNode) => (
    <section className="rounded-[28px] border border-[#3a2418] bg-[#120b08] p-6 sm:p-8">
      <p className="font-mono text-[12px] text-[#ff9a5c]">Credits · your account</p>
      {body}
    </section>
  );
  if (!d) return shell(<p className="mt-4 text-[14px] text-muted">Reading…</p>);
  if (!d.open) return shell(<p className="mt-4 text-[14px] text-text">Credits open soon.</p>);
  if (!d.signedIn || !auth.address) return shell(<p className="mt-4 text-[14px] text-text">Sign in with your wallet from the top bar to see your balance and top up.</p>);

  return shell(
    <>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        {([["Balance", d.balance ?? 0], ["Topped up", d.deposited ?? 0], d.allowance ? ["Holder credit today", d.allowanceLeft ?? 0] : ["Holder bonus", d.bonus ?? 0], ["Spent", d.spent ?? 0]] as [string, number][]).map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-[#3a2418] bg-[#140d0a]/90 p-4">
            <p className="font-mono text-[12px] text-[#a8907f]">{k}</p>
            <p className="mt-1 font-mono text-2xl tabular-nums text-text">{usd(v)}</p>
          </div>
        ))}
      </div>

      {d.invite && <InviteBox inv={d.invite} />}

      <div className="mt-6 rounded-2xl border border-[#3a2418] bg-[#0d0907] p-4">
        <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-[#ff9a5c]">Top up with USDG</p>
        <p className="mt-2 text-[14px] text-text">Credits are spent only. They are never paid back out, so top up what you will use.</p>
        <p className="mt-1 text-[13px] text-[#d8c2b4]">{`Models and GPUs are charged at the provider's price ${d.markup ? `plus ${+(d.markup * 100).toFixed(1)}%` : "with no markup"}. The transfer goes to ${d.treasury}, from your own wallet; you sign it.`}</p>
        <p className="mt-1 text-[13px] text-[#d8c2b4]">
          {`Holders pay a smaller markup: ${AI_ACCESS.tiers.map((t) => `${t.name} +${+(t.markup * 100).toFixed(1)}%`).join(", ")}. A top-up buys the same Credits for everyone: 1 USDG = $1.`}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {[5, 10, 25, 100].map((v) => (
            <button key={v} type="button" onClick={() => setAmount(String(v))} aria-pressed={amount === String(v)} className={cx("rounded-full border px-3 py-1 font-mono text-[12.5px]", amount === String(v) ? "border-[#ff9a5c] text-text" : "border-[#3a2418] text-[#a8907f]")}>
              {v}
            </button>
          ))}
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" aria-label="USDG to send" className="h-9 w-28 rounded-lg border border-[#3a2418] bg-[#140d0a] px-3 font-mono text-[13px] text-text" />
          <button type="button" disabled={busy} onClick={() => void topUp()} className="h-9 rounded-full bg-[#ff9a5c] px-5 text-[13.5px] font-semibold text-[#1a0d06] hover:bg-[#ffb07e] disabled:opacity-50">
            {busy ? "Sending…" : `Send ${amount || 0} USDG`}
          </button>
        </div>
        {msg && (
          <p className={cx("mt-3 text-[13px]", msg.ok ? "text-leaf" : "text-flesh")}>
            {msg.text}{" "}
            {msg.tx && (
              <a href={EXPLORER + msg.tx} target="_blank" rel="noreferrer" className="underline">
                View the transaction
              </a>
            )}
          </p>
        )}
      </div>

      {d.treasury && <TokenTopUp me={auth.address} treasury={d.treasury} min={d.minTopUp} onDone={() => void load()} />}

      <div className="mt-6 rounded-2xl border border-[#3a2418] bg-[#0d0907] p-4">
        <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-[#ff9a5c]">Model keys</p>
        <p className="mt-2 text-[13px] text-[#d8c2b4]">Call the models from your own code, paid from this balance. Each key stops itself at its daily cap.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name" aria-label="Key name" className="h-9 w-40 rounded-lg border border-[#3a2418] bg-[#140d0a] px-3 text-[13px] text-text" />
          <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" aria-label="Daily cap in USD" className="h-9 w-24 rounded-lg border border-[#3a2418] bg-[#140d0a] px-3 font-mono text-[13px] text-text" />
          <span className="text-[12px] text-[#a8907f]">$ a day</span>
          <button type="button" onClick={() => void keyCall("POST", { label, cap: Number(cap) })} className="h-9 rounded-full border border-[#ff9a5c]/70 px-4 text-[13px] text-[#ff9a5c] hover:bg-[#ff9a5c]/10">
            Make a key
          </button>
        </div>
        {fresh && (
          <div className="mt-3 rounded-xl border border-leaf/40 bg-leaf/5 p-3">
            <p className="text-[13px] text-text">Your key, shown once. Copy it now.</p>
            <code className="mt-1 block break-all font-mono text-[13px] text-leaf">{fresh}</code>
          </div>
        )}
        <ul className="mt-3 divide-y divide-[#3a2418]">
          {(d.keys ?? []).map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-3 py-2 font-mono text-[12.5px]">
              <span className="text-text">{k.label}</span>
              <span className="text-[#a8907f]">{`cm_…${k.tail}`}</span>
              <span className="text-[#a8907f]">{`${usd(k.spentToday)} of ${usd(k.cap)} today`}</span>
              {editing === k.id ? (
                <span className="ml-auto flex items-center gap-2">
                  <input value={capEdit} onChange={(e) => setCapEdit(e.target.value)} inputMode="decimal" aria-label={`Daily cap for ${k.label}, USD`} className="h-7 w-20 rounded-md border border-[#3a2418] bg-[#140d0a] px-2 text-text" />
                  <button type="button" onClick={() => { void keyCall("PATCH", { id: k.id, cap: Number(capEdit) }); setEditing(null); }} className="text-[#ff9a5c] hover:text-text">
                    Save
                  </button>
                </span>
              ) : (
                <button type="button" onClick={() => { setEditing(k.id); setCapEdit(String(k.cap)); }} className="ml-auto text-[#a8907f] hover:text-text">
                  Change cap
                </button>
              )}
              <button type="button" onClick={() => void keyCall("DELETE", undefined, k.id)} className="text-[#a8907f] hover:text-flesh">
                Revoke
              </button>
            </li>
          ))}
        </ul>
        <pre className="mt-3 overflow-x-auto rounded-xl bg-[#140d0a] p-3 font-mono text-[12px] text-[#d8c2b4]">{`curl https://corbel.finance/api/v1/chat/completions \\
  -H "Authorization: Bearer cm_…" -H "content-type: application/json" \\
  -d '{"model":"auto:price","messages":[{"role":"user","content":"Hello"}]}'

# model: any id from /api/v1/models, or auto:price, auto:speed, auto:quality`}</pre>
      </div>

      {((d.deposits?.length ?? 0) > 0 || (d.spends?.length ?? 0) > 0 || (d.bonuses?.length ?? 0) > 0) && (
        <div className="mt-6">
          <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-[#a8907f]">History</p>
          <ul className="mt-2 divide-y divide-[#3a2418] font-mono text-[12.5px]">
            {[...(d.deposits ?? []).map((x) => ({ at: x.at, what: "Top-up", amt: x.usd, plus: true })), ...(d.bonuses ?? []).map((x) => ({ at: x.at, what: `Holder bonus · +${+(x.rate * 100).toFixed(1)}%`, amt: x.usd, plus: true })), ...(d.spends ?? []).map((x) => ({ at: x.at, what: `${x.kind === "gpu" ? "GPU" : "Model"}${x.ref ? ` · ${x.ref}` : ""}`, amt: x.usd, plus: false, id: x.id }))]
              .sort((a, b) => b.at - a.at)
              .slice(0, 40)
              .map((x, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-x-3 py-1.5">
                  <span className="text-[#a8907f]">{when(x.at)}</span>
                  <span className="min-w-0 flex-1 truncate text-text">{x.what}</span>
                  <span className={x.plus ? "text-leaf" : "text-[#d8c2b4]"}>{`${x.plus ? "+" : "−"}${usd(x.amt)}`}</span>
                  {"id" in x && x.id ? <ReceiptCheck id={Number(x.id)} /> : <span aria-hidden className="w-[3.4rem]" />}
                </li>
              ))}
          </ul>
        </div>
      )}
    </>,
  );
}

/** A holder's invite link and what it brought, in Credits. */
function InviteBox({ inv }: { inv: { path: string; invited: number; paying: number; earned: number } }) {
  const [copied, setCopied] = useState(false);
  const link = typeof window === "undefined" ? inv.path : `${window.location.origin}${inv.path}`;
  return (
    <div className="mt-6 rounded-2xl border border-[#3a2418] bg-[#0d0907] p-4">
      <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-[#ff9a5c]">Invite</p>
      <p className="mt-2 text-[14px] text-text">{`Someone without a tier signs in from your link: for ${INVITE.days} days you get ${INVITE.share * 100}% of our markup on what they spend on models, as Credits.`}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-[#140d0a] px-3 py-2 font-mono text-[13px] text-text">{link}</code>
        <button type="button" onClick={() => void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })} className="rounded-lg border border-line px-3 py-2 text-[13px] font-semibold text-text hover:border-ui/60">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-2 font-mono text-[12px] tabular-nums text-[#a8907f]">{`Signed in ${inv.invited} · paid ${inv.paying} · earned ${usd(inv.earned)}`}</p>
    </div>
  );
}

type Step = { to: string; data: `0x${string}`; value: string; label: string };
type Stock = { token: string; symbol: string; price: number; liquidity: number };
/** A token the top-up can take: the wallet's own tokens with a price, then the stock tokens. */
type Source = { token: string; symbol: string; price: number; held: number | null; kind: "held" | "stock" };
type Held = { token: string; symbol: string | null; decimals: number; raw: string; ethSpot: number | null };
const balData = (who: string) => `0x70a08231${who.slice(2).toLowerCase().padStart(64, "0")}`;

/**
 * Top up with a stock token (roadmap "Top up credits with stock tokens", 2026-12-02): the token is swapped to USDG on
 * the best route (/api/swap/plan, run as if signed first), then exactly the USDG the swap paid goes to the treasury in
 * the same flow. The wallet confirms each call itself (an approval if needed, the swap, then the transfer); the credit
 * is the USDG that arrives, as with any top-up.
 */
/**
 * Top up with a token (roadmap "More coins for top-ups", 2 Dec 2026): any Robinhood Chain token the wallet holds that
 * has a price, and every stock token. The swap to USDG and the transfer of exactly what it paid are the same steps as
 * before; only the list grew.
 */
function TokenTopUp({ me, treasury, min, onDone }: { me: string; treasury: string; min: number; onDone: () => void }) {
  const [stocks, setStocks] = useState<Source[]>([]);
  const [token, setToken] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; txs?: string[] } | null>(null);
  useEffect(() => {
    let off = false;
    void (async () => {
      const [sm, pf] = await Promise.all([
        fetch("/api/stockmarket", { cache: "no-store" }).then((r) => r.json() as Promise<{ stocks?: Stock[] }>).catch(() => ({ stocks: [] as Stock[] })),
        fetch(`/api/portfolio?address=${me}`, { cache: "no-store" }).then((r) => r.json() as Promise<{ holdings?: Held[]; usdgPerEth?: number | null }>).catch(() => ({ holdings: [] as Held[], usdgPerEth: null })),
      ]);
      if (off) return;
      const stock = [...(sm.stocks ?? [])].filter((x) => x.price > 0).sort((a, b) => b.liquidity - a.liquidity);
      const priceOf = new Map(stock.map((x) => [x.token.toLowerCase(), x.price]));
      const perEth = pf.usdgPerEth ?? 0;
      // the wallet's own tokens, worth at least a dollar each, biggest first; USDG itself tops up directly above
      const held: Source[] = (pf.holdings ?? [])
        .map((h) => {
          const n = Number(h.raw) / 10 ** h.decimals;
          const t = h.token.toLowerCase();
          const usd = priceOf.has(t) ? n * priceOf.get(t)! : h.ethSpot !== null && perEth > 0 ? h.ethSpot * perEth : 0;
          return { token: t, symbol: h.symbol ?? t.slice(0, 8), price: n > 0 ? usd / n : 0, held: n, kind: "held" as const, usd };
        })
        .filter((h) => h.usd >= 1 && h.token !== USDG.toLowerCase())
        .sort((a, b) => b.usd - a.usd)
        .map((h) => ({ token: h.token, symbol: h.symbol, price: h.price, held: h.held, kind: h.kind }));
      const heldSet = new Set(held.map((h) => h.token));
      setStocks([...held, ...stock.filter((x) => !heldSet.has(x.token.toLowerCase())).map((x) => ({ token: x.token, symbol: x.symbol, price: x.price, held: null, kind: "stock" as const }))]);
    })();
    return () => {
      off = true;
    };
  }, [me]);
  const pick = stocks.find((x) => x.token === token) ?? null;
  const est = pick && Number(amount) > 0 ? Number(amount) * pick.price : 0;

  async function balanceOf(p: Awaited<ReturnType<typeof ready>>, t: string): Promise<bigint> {
    const r = (await p.request({ method: "eth_call", params: [{ to: t, data: balData(me) }, "latest"] })) as string;
    return BigInt(r && r !== "0x" ? r : "0x0");
  }
  async function max() {
    if (!pick) return;
    try {
      const p = await ready();
      const dec = Number(BigInt((await p.request({ method: "eth_call", params: [{ to: pick.token, data: "0x313ce567" }, "latest"] })) as string));
      const b = await balanceOf(p, pick.token);
      setAmount(String(Number(b) / 10 ** dec));
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "Could not read the balance.") });
    }
  }
  async function run() {
    if (!pick || !(Number(amount) > 0)) return;
    setMsg(null);
    const txs: string[] = [];
    try {
      setBusy("Planning the swap…");
      const r = await fetch(`/api/swap/plan?from=${pick.token}&to=${USDG}&amount=${encodeURIComponent(amount)}&slippage=0.01&wallet=${me}`, { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { plan?: { steps: Step[]; simulated?: { ok: boolean; reason: string | null } }; error?: string };
      if (!r.ok || !j.plan?.steps?.length) throw new Error(j.error ?? "No route for this token right now. Nothing was sent.");
      if (j.plan.simulated && !j.plan.simulated.ok) throw new Error(`The swap would fail right now (${j.plan.simulated.reason ?? "refused"}). Nothing was sent.`);
      const p = await ready();
      const before = await balanceOf(p, USDG);
      const n = j.plan.steps.length + 1;
      for (let i = 0; i < j.plan.steps.length; i++) {
        const c = j.plan.steps[i]!;
        setBusy(`Confirm ${i + 1} of ${n} in your wallet: ${c.label}`);
        const h = await send(p, me, c.to, c.data, c.label, BigInt(c.value));
        txs.push(h);
        await waitReceipt(p, h);
      }
      const got = (await balanceOf(p, USDG)) - before;
      if (got <= 0n) throw new Error("The swap went through but no USDG arrived. Nothing more was sent.");
      const gotUsd = Number(got) / 1e6;
      if (gotUsd < min) {
        setMsg({ ok: false, text: `The swap paid ${gotUsd.toFixed(2)} USDG, under the ${min} USDG smallest top-up. It is in your wallet.`, txs });
        return;
      }
      setBusy(`Confirm ${n} of ${n}: send ${gotUsd.toFixed(2)} USDG to Credits`);
      const t = await send(p, me, USDG, encodeFunctionData({ abi: TRANSFER, functionName: "transfer", args: [treasury as `0x${string}`, got] }), "top-up");
      txs.push(t);
      await waitReceipt(p, t).catch(() => null);
      setMsg({ ok: true, text: `Swapped ${amount} ${pick.symbol} for ${gotUsd.toFixed(2)} USDG and sent it to Credits. It shows on your balance within a minute.`, txs });
      setAmount("");
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "The top-up did not go through."), txs });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-6 rounded-2xl border border-[#3a2418] bg-[#0d0907] p-4">
      <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-[#ff9a5c]">Top up with a token</p>
      <p className="mt-2 text-[13px] text-[#d8c2b4]">Pick a token you hold or a stock token. It is swapped to USDG on the best route, checked as if signed first, and exactly the USDG the swap pays goes to Credits. You confirm the swap and then the transfer in your wallet.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Pick label="Token" value={token} onChange={setToken} placeholder={stocks.length ? "Choose a token" : "Reading tokens…"} options={stocks.slice(0, 80).map((x) => ({ value: x.token, label: x.symbol, hint: x.kind === "held" ? `you hold ${x.held! < 1 ? x.held!.toPrecision(3) : Math.round(x.held!).toLocaleString("en-US")}` : `$${x.price.toFixed(2)}` }))} />
        <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="Amount" aria-label="Amount of the token" className="h-9 w-32 rounded-lg border border-[#3a2418] bg-[#140d0a] px-3 font-mono text-[13px] text-text" />
        <button type="button" onClick={() => void max()} disabled={!pick} className="h-9 rounded-full border border-[#3a2418] px-3 font-mono text-[12px] text-[#a8907f] hover:text-text disabled:opacity-40">
          Max
        </button>
        <span className="font-mono text-[12.5px] text-[#a8907f]">{est ? `about $${est.toFixed(2)} before the swap` : ""}</span>
        <button type="button" disabled={!!busy || !pick || !(Number(amount) > 0)} onClick={() => void run()} className="h-9 rounded-full bg-[#ff9a5c] px-5 text-[13.5px] font-semibold text-[#1a0d06] hover:bg-[#ffb07e] disabled:opacity-50">
          {busy ? "Working…" : "Swap and top up"}
        </button>
      </div>
      {busy && <p className="mt-3 text-[13px] text-text">{busy}</p>}
      {msg && (
        <p className={cx("mt-3 text-[13px]", msg.ok ? "text-leaf" : "text-flesh")}>
          {msg.text}{" "}
          {(msg.txs ?? []).map((t, i) => (
            <a key={t} href={EXPLORER + t} target="_blank" rel="noreferrer" className="mr-2 underline">
              {`tx ${i + 1}`}
            </a>
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * A spend's receipt, checked in the browser: the leaf hashed from the spend's own fields, the proof folded to the hour's
 * root, and the root read from the transaction on Robinhood Chain's public node (lib/proofCheck).
 */
function ReceiptCheck({ id }: { id: number }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<ProofStep[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = async () => {
    setOpen(true);
    setBusy(true);
    setSteps(null);
    setNote(null);
    try {
      const r = (await (await fetch(`/api/receipts?id=${id}`)).json()) as {
        pending?: boolean;
        closesAt?: number;
        error?: string;
        spend?: { id: number; wallet: string; kind: string; usd: number; at: number };
        leaf?: Hex;
        proof?: Hex[];
        root?: Hex;
        hour?: number;
        tx?: string | null;
        wallet?: string | null;
      };
      if (r.error || !r.spend) return setNote(r.error ?? "No receipt.");
      if (r.pending) return setNote(`This hour is still open: its receipts close at ${new Date(r.closesAt!).toISOString().slice(11, 16)} UTC.`);
      setSteps(await checkRecord({ leafGiven: r.leaf!, leafMine: receiptLeaf(r.spend), proof: r.proof!, root: r.root!, tx: r.tx ?? null, wallet: r.wallet ?? null, data: recordData("corbel-receipts", Math.floor(r.hour! / 1000), r.root!) }));
    } catch {
      setNote("Could not read the receipt. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" onClick={() => (open ? setOpen(false) : void run())} className="text-[#a8907f] underline-offset-2 hover:text-text hover:underline" title="Check this spend's receipt against the hourly root written on chain">
        {open ? "Close" : "Receipt"}
      </button>
      {open && (
        <div className="basis-full pb-2">
          {note && <p className="font-mono text-[12px] text-[#a8907f]">{note}</p>}
          <ProofSteps steps={steps} busy={busy} />
        </div>
      )}
    </>
  );
}
