"use client";

/**
 * Holder votes on chain (CorbelVote), drawn as an instrument: a facts strip (status, time left, snapshot, contract),
 * the options as cards with what each one does to a prize (paid now / locked, days), the live share by weight and by
 * wallets, a quorum meter, "my weight" at the snapshot, the text hash checked against the chain, and every vote cast
 * with its transaction. Voting: a signed message our relayer sends (no gas), or a plain transaction from the wallet
 * when the relayer is off. A draft is drawn the same way, with the vote buttons off until it opens.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { encodeFunctionData, keccak256, toBytes, type Hex } from "viem";
import { cx } from "@corbel/ui";
import { BRAND, VOTE_CONTRACT } from "@corbel/config";
import { EXPLORER, niceError, ready, send } from "../app/walletTx";

type Payout = { now: number; locked: number; days: number };
type Text = { question: string; options: string[]; details: string[]; payout?: Payout[]; withdrawn?: string };
type Vote = {
  id: number;
  text: Text | null;
  textMatches: boolean;
  options: number;
  snapshotL1: number;
  snapshotBlock: number;
  endsAt: number;
  open: boolean;
  byWeight: number[];
  byWallets: number[];
  weight: number;
  quorum: { needed: number; reached: boolean };
  votes: { voter: string; option: number; weight: number; tx: string; excluded: boolean }[];
};
type Draft = Text & { id: number; text: string };
type Data = { contract: string; gasless: boolean; quorum: number; excluded: { address: string; why: string }[]; votes: Vote[]; drafts: Draft[]; error?: string };

const L = (i: number) => String.fromCharCode(65 + i);
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);
const ABI = [{ type: "function", name: "vote", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint8" }], outputs: [] }] as const;
const SCAN = "https://robinhoodchain.blockscout.com";
const left = (t: number) => {
  const s = Math.max(0, t - Date.now() / 1000);
  if (s <= 0) return "Ended";
  return s > 86_400 ? `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};
const when = (t: number) => new Date(t * 1000).toUTCString().slice(5, 22) + " UTC";

/** One fact in the strip: a small label over a mono value. */
function Fact({ k, v, tone }: { k: string; v: React.ReactNode; tone?: "leaf" | "flesh" }) {
  return (
    <div className="min-w-0 px-4 py-3 sm:px-5">
      <p className="text-[11.5px] uppercase tracking-[0.08em] text-muted">{k}</p>
      <p className={cx("mt-1 truncate font-mono text-[14px]", tone === "leaf" ? "text-leaf" : tone === "flesh" ? "text-flesh" : "text-text")}>{v}</p>
    </div>
  );
}

/** What the option does to a prize: the part paid at once and the part locked, as one bar. */
function PayoutBar({ p }: { p: Payout }) {
  return (
    <div>
      <div className="flex h-7 overflow-hidden rounded-md border border-line">
        <span className="flex items-center bg-leaf/85 pl-2 font-mono text-[11.5px] text-[#06140c]" style={{ width: `${p.now}%` }}>
          {p.now >= 20 ? `${p.now}% now` : ""}
        </span>
        {p.locked > 0 && (
          <span className="flex items-center bg-[repeating-linear-gradient(135deg,#1e2a24_0_6px,#141a17_6px_12px)] pl-2 font-mono text-[11.5px] text-text" style={{ width: `${p.locked}%` }}>
            {`${p.locked}% · ${p.days} d lock`}
          </span>
        )}
      </div>
      <p className="mt-1.5 font-mono text-[11.5px] text-muted">{p.locked > 0 ? `Locked on HoodLock, claimable after ${p.days} days` : "Paid to the wallet in one transfer"}</p>
    </div>
  );
}

/** `bare`: drawn inside the /vote scene, without its own frame. */
export function ChainVote({ bare = false }: { bare?: boolean } = {}) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<{ wallet: string; weight: number } | null>(null);
  const [, tick] = useState(0);
  const load = useCallback(() => {
    void fetch("/api/proposals", { cache: "no-store" })
      .then((r) => r.json() as Promise<Data>)
      .then(setD)
      .catch(() => setD({ contract: "", gasless: false, quorum: 0, excluded: [], votes: [], drafts: [], error: "The chain did not answer. Try again in a minute." }));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000), c = setInterval(() => tick((x) => x + 1), 60_000);
    return () => (clearInterval(t), clearInterval(c));
  }, [load]);

  async function myWeight(v: Vote) {
    setMsg(null);
    try {
      const p = await ready();
      const [me] = (await p.request({ method: "eth_requestAccounts" })) as string[];
      if (!me) throw new Error("Connect a wallet first.");
      const w = (await fetch(`/api/proposals?id=${v.id}&voter=${me}`, { cache: "no-store" }).then((r) => r.json())) as { weight: number };
      setMine({ wallet: me, weight: w.weight ?? 0 });
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "Could not read the wallet.") });
    }
  }

  async function vote(v: Vote, option: number) {
    setBusy(true);
    setMsg(null);
    try {
      const p = await ready();
      const [me] = (await p.request({ method: "eth_requestAccounts" })) as string[];
      if (!me) throw new Error("Connect a wallet first.");
      const w = (await fetch(`/api/proposals?id=${v.id}&voter=${me}`, { cache: "no-store" }).then((r) => r.json())) as { weight: number; nonce: number };
      setMine({ wallet: me, weight: w.weight ?? 0 });
      if (!(w.weight > 0)) throw new Error("This wallet held no $CORBEL at the snapshot block, so its vote would weigh nothing.");
      if (d?.gasless) {
        const deadline = Math.floor(Date.now() / 1000) + 600;
        const typed = {
          domain: { name: "Corbel holder vote", version: "1", chainId: 4663, verifyingContract: d.contract },
          types: {
            EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
            Vote: [{ name: "id", type: "uint256" }, { name: "option", type: "uint8" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }],
          },
          primaryType: "Vote",
          message: { id: String(v.id), option, nonce: String(w.nonce), deadline: String(deadline) },
        };
        const signature = (await p.request({ method: "eth_signTypedData_v4", params: [me, JSON.stringify(typed)] })) as Hex;
        const r = (await fetch("/api/proposals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: v.id, option, voter: me, deadline, signature }) }).then((x) => x.json())) as { ok?: boolean; tx?: string; error?: string };
        if (!r.ok) throw new Error(r.error ?? "The vote did not go through.");
        setMsg({ ok: true, text: `Voted ${L(option)} with ${n0(w.weight)} $CORBEL. Our relayer paid the gas.`, tx: r.tx });
      } else {
        const tx = await send(p, me, d!.contract, encodeFunctionData({ abi: ABI, functionName: "vote", args: [BigInt(v.id), option] }), "Voting");
        setMsg({ ok: true, text: `Voted ${L(option)} with ${n0(w.weight)} $CORBEL.`, tx });
      }
      setTimeout(load, 4000);
    } catch (e) {
      setMsg({ ok: false, text: niceError(e, "The vote did not go through.") });
    } finally {
      setBusy(false);
    }
  }

  // a draft is drawn like an open vote with nothing counted yet, so the page looks the same before and after it opens
  const shown = useMemo(() => {
    if (!d) return [];
    const drafts = d.drafts.map((x) => ({ draft: true as const, hash: keccak256(toBytes(x.text)), fullText: x.text, v: { id: x.id, text: { question: x.question, options: x.options, details: x.details, payout: x.payout }, textMatches: true, options: x.options.length, snapshotL1: 0, snapshotBlock: 0, endsAt: 0, open: false, byWeight: x.options.map(() => 0), byWallets: x.options.map(() => 0), weight: 0, quorum: { needed: 0, reached: false }, votes: [] } as Vote }));
    const live = d.votes.filter((v) => !v.text?.withdrawn).map((v) => {
      const full = v.text ? [v.text.question, ...v.text.options.map((o, i) => `${L(i)}. ${o}`), ...v.text.details].join("\n") : "";
      return { draft: false as const, hash: full ? keccak256(toBytes(full)) : null, fullText: full, v };
    });
    return [...live, ...drafts];
  }, [d]);

  // while the contract is read (or if it does not answer) the strip still shows what is fixed: never a blank grey box
  if (!d || d.error)
    return (
      <section aria-label="On-chain votes" className={cx("px-5 py-6 sm:px-9", !bare && "rounded-3xl border border-[#174a3e] bg-[#030b09]")}>
        <p className="font-mono text-[12px] uppercase tracking-[0.14em] text-[#4fe0ae]">On chain</p>
        <p className="mt-2 font-display text-[30px] leading-none tracking-tight text-white">{d?.error ? "The contract is slow to answer" : "Reading the vote contract…"}</p>
        <p className="mt-3 text-[14px] text-[#9fc4b8]">
          {d?.error ? "Votes are safe on chain; this page will show them in a minute. " : ""}
          <a className="text-[#6cc0d0] underline decoration-[#6cc0d0]/40 underline-offset-4" href={`${SCAN}/address/${VOTE_CONTRACT}`} target="_blank" rel="noreferrer noopener">
            Open the contract on the explorer
          </a>
        </p>
      </section>
    );
  const withdrawn = d.votes.filter((v) => v.text?.withdrawn);
  // nothing open on the contract: one strip with the contract, the recount and the record, not a page of empty cards
  if (shown.length === 0)
    return (
      <section aria-label="On-chain votes" className={cx("overflow-hidden", !bare && "rounded-3xl border border-[#174a3e] bg-[#030b09]")}>
        <div className={cx("grid gap-6", !bare && "px-5 py-6 sm:px-9")}>
          <div>
            <p className="font-display text-[30px] leading-[1.05] tracking-[-0.02em] text-white sm:text-[40px]">No vote is open on the contract.</p>
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-white/60">The most backed question opens here next, with a snapshot of balances, voting without gas and a live count.</p>
          </div>
          <dl className="grid border-t border-white/15 sm:grid-cols-2 xl:grid-cols-3">
            {[
              ["Contract", <a key="c" className="underline decoration-white/30 underline-offset-4 hover:text-[#4fe0ae]" href={`${SCAN}/address/${d.contract}`} target="_blank" rel="noreferrer noopener">{short(d.contract)}</a>],
              ["Gas for voters", d.gasless ? "Paid by us" : "Own wallet"],
              ["Weight", "$CORBEL at the snapshot"],
              ["Quorum", `${Math.round(d.quorum * 100)}% of the supply`],
              [
                "Don't vote",
                <details key="x" className="group">
                  <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                    Team, pools, lockers, burn <span className="text-white/40 group-open:hidden">↓</span>
                  </summary>
                  <ul className="mt-2 space-y-1 text-[12px] text-white/55">
                    {d.excluded.map((x) => (
                      <li key={x.address}>
                        <a className="hover:text-white" href={`${SCAN}/address/${x.address}`} target="_blank" rel="noreferrer noopener">{`${short(x.address)} · ${x.why}`}</a>
                      </li>
                    ))}
                    <li>the pool manager and the team&apos;s own wallets</li>
                  </ul>
                </details>,
              ],
            ].map(([k, v]) => (
              <div key={k as string} className="border-b border-white/15 py-3.5 pr-6">
                <dt className="font-mono text-[11.5px] uppercase tracking-[0.1em] text-white/45">{k}</dt>
                <dd className="mt-1 text-[15px] text-white">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        {withdrawn.length > 0 && (
          <p className={cx("mt-4 font-mono text-[12px] text-white/40", !bare && "px-6 pb-4 sm:px-8")}>
            {withdrawn.map((v) => `Vote #${v.id} · ${v.text?.withdrawn ?? ""}`).join("  ·  ")}
          </p>
        )}
      </section>
    );
  return (
    <div className="space-y-10">
      {shown.length === 0 && (
        <div className="rounded-2xl border border-line bg-[#0e0e0e] px-6 py-8">
          <p className="text-[17px] text-text">No on-chain vote is open right now.</p>
          <p className="mt-1.5 text-[14px] text-muted">The next ones are made from the holders&apos; questions below: ask one, or vote on the others.</p>
          <a href="#ideas" className="mt-4 inline-flex h-10 items-center rounded-lg border border-leaf/60 px-4 text-[13.5px] text-text hover:bg-leaf/10">
            Go to the questions
          </a>
        </div>
      )}
      {shown.map(({ draft, hash, fullText, v }) => {
        const total = v.byWeight.reduce((a, b) => a + b, 0), wallets = v.byWallets.reduce((a, b) => a + b, 0);
        const lead = total > 0 ? v.byWeight.indexOf(Math.max(...v.byWeight)) : -1;
        const qPct = v.quorum.needed > 0 ? Math.min(100, pct(v.weight, v.quorum.needed)) : 0;
        return (
          <section key={`${draft ? "d" : "v"}${v.id}`} className="overflow-hidden rounded-2xl border border-line bg-[#0e0e0e]">
            {/* facts strip */}
            <div className="grid grid-cols-2 divide-x divide-y divide-line border-b border-line sm:grid-cols-4 sm:divide-y-0">
              <Fact k={`Vote #${v.id}`} v={draft ? "Draft · not open" : v.open ? "Open" : "Ended"} tone={draft ? undefined : v.open ? "leaf" : undefined} />
              <Fact k={draft ? "Opens" : v.open ? "Time left" : "Ended"} v={draft ? "Soon" : v.open ? left(v.endsAt) : when(v.endsAt)} />
              <Fact k="Snapshot block" v={draft ? "Set when it opens" : n0(v.snapshotBlock)} />
              <Fact
                k="Contract"
                v={
                  <a className="underline decoration-line underline-offset-4 hover:text-leaf" href={`${SCAN}/address/${d.contract}`} target="_blank" rel="noreferrer noopener">
                    {short(d.contract)}
                  </a>
                }
              />
            </div>

            <div className="px-5 pb-2 pt-7 sm:px-8">
              <h2 className="max-w-4xl font-display text-[28px] leading-[1.1] tracking-tight text-text sm:text-[40px]">{v.text?.question ?? "Text not published here"}</h2>
              {!draft && <p className="mt-2 text-[13.5px] text-muted">{v.open ? `Ends ${when(v.endsAt)}. Your last vote counts; you can change it until then.` : `Ended ${when(v.endsAt)}.`}</p>}
            </div>

            {/* the options */}
            <div className="grid gap-px bg-line px-0 sm:grid-cols-3">
              {Array.from({ length: v.options }, (_, i) => {
                const share = pct(v.byWeight[i] ?? 0, total);
                const pay = v.text?.payout?.[i];
                return (
                  <div key={i} className={cx("flex flex-col gap-4 bg-[#0e0e0e] p-5 sm:p-6", lead === i && "bg-[#0f1612]")}>
                    <div className="flex items-start gap-3">
                      <span className={cx("grid size-9 shrink-0 place-items-center rounded-lg border font-mono text-[15px]", lead === i ? "border-leaf text-leaf" : "border-line text-text")}>{L(i)}</span>
                      <p className="pt-1.5 text-[15.5px] leading-snug text-text">{v.text?.options[i] ?? `Option ${L(i)}`}</p>
                    </div>
                    {pay && <PayoutBar p={pay} />}
                    <div className="mt-auto">
                      <div className="flex items-baseline justify-between">
                        <span className="font-display text-[34px] leading-none text-text">{draft ? "—" : `${share.toFixed(1)}%`}</span>
                        <span className="font-mono text-[12px] text-muted">{draft ? "not counted yet" : `${v.byWallets[i] ?? 0} wallet${v.byWallets[i] === 1 ? "" : "s"} · ${Math.round(pct(v.byWallets[i] ?? 0, wallets))}%`}</span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#1c1c1c]">
                        <span className="block h-full rounded-full bg-leaf transition-[width] duration-700" style={{ width: `${share}%` }} />
                      </div>
                      <p className="mt-2 font-mono text-[12px] text-muted">{draft ? " " : `${n0(v.byWeight[i] ?? 0)} $CORBEL`}</p>
                      <button
                        type="button"
                        disabled={busy || !v.open}
                        onClick={() => void vote(v, i)}
                        className={cx("mt-3 h-10 w-full rounded-lg border text-[13.5px] transition-colors", v.open ? "border-leaf/60 text-text hover:bg-leaf/10" : "cursor-not-allowed border-line text-muted")}
                      >
                        {busy ? "Waiting for the wallet…" : v.open ? `Vote ${L(i)}` : draft ? "Opens soon" : "Closed"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* quorum and my weight */}
            <div className="grid divide-y divide-line border-t border-line lg:grid-cols-[minmax(0,1fr)_22rem] lg:divide-x lg:divide-y-0">
              <div className="px-5 py-5 sm:px-8">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-[14px] text-text">Quorum: 2% of the circulating supply</p>
                  <p className="font-mono text-[12.5px] text-muted">{draft ? "Set from the supply when it opens" : `${n0(v.weight)} of ${n0(v.quorum.needed)} $CORBEL · ${v.quorum.reached ? "reached" : "not yet"}`}</p>
                </div>
                <div className="relative mt-3 h-2.5 overflow-hidden rounded-full bg-[#1c1c1c]">
                  <span className={cx("block h-full rounded-full", v.quorum.reached ? "bg-leaf" : "bg-leaf/50")} style={{ width: `${qPct}%` }} />
                </div>
                <p className="mt-2 text-[12.5px] text-muted">The option with the most weight wins once the quorum is reached. Below it, prizes stay as they are. The count by wallets is shown, the count by weight decides.</p>
              </div>
              <div className="px-5 py-5 sm:px-6">
                <p className="text-[14px] text-text">My weight</p>
                {mine ? (
                  <p className="mt-2 font-mono text-[13px] text-muted">
                    <span className="text-[20px] text-text">{n0(mine.weight)}</span>
                    {` $CORBEL at the snapshot · ${short(mine.wallet)}`}
                  </p>
                ) : (
                  <p className="mt-2 text-[12.5px] text-muted">{draft ? "Your weight is your balance at the snapshot block, taken when the vote opens." : "Your $CORBEL at the snapshot block. Buying after it changes nothing."}</p>
                )}
                {!draft && (
                  <button type="button" onClick={() => void myWeight(v)} className="mt-3 h-9 rounded-lg border border-line px-4 text-[13px] text-text hover:border-leaf/60">
                    {mine ? "Check another wallet" : "Check my weight"}
                  </button>
                )}
              </div>
            </div>

            {msg && (
              <p className={cx("border-t border-line px-5 py-3 text-[13.5px] sm:px-8", msg.ok ? "text-leaf" : "text-flesh")}>
                {msg.text}{" "}
                {msg.tx && (
                  <a href={EXPLORER + msg.tx} target="_blank" rel="noreferrer noopener" className="text-muted underline">
                    transaction
                  </a>
                )}
              </p>
            )}

            {/* the text and its hash */}
            <div className="border-t border-line px-5 py-5 sm:px-8">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-[14px] text-text">The exact text</p>
                <span className={cx("rounded-full border px-2.5 py-0.5 font-mono text-[11.5px]", draft ? "border-line text-muted" : v.textMatches ? "border-leaf/50 text-leaf" : "border-flesh/60 text-flesh")}>
                  {draft ? "goes on chain as this hash when it opens" : v.textMatches ? "matches the hash on chain" : "does not match the hash on chain"}
                </span>
              </div>
              {hash && <p className="mt-2 break-all font-mono text-[12px] text-muted">{`keccak256 ${hash}`}</p>}
              <ul className="mt-3 grid gap-x-8 gap-y-1.5 text-[13px] text-muted lg:grid-cols-2">
                {(v.text?.details ?? []).map((x) => (
                  <li key={x} className="border-l border-line pl-3">
                    {x}
                  </li>
                ))}
              </ul>
              {fullText && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-[13px] text-text">Show the text as hashed</summary>
                  <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-[#141414] p-3 font-mono text-[12px] leading-relaxed text-muted">{fullText}</pre>
                </details>
              )}
            </div>

            {v.votes.length > 0 && (
              <div className="border-t border-line px-5 py-5 sm:px-8">
                <p className="text-[14px] text-text">{`Every vote (${v.votes.length})`}</p>
                <div className="mt-3 max-h-80 overflow-y-auto">
                  <table className="w-full font-mono text-[12.5px]">
                    <thead className="text-left text-muted">
                      <tr>
                        <th className="py-1.5 pr-3 font-normal">Wallet</th>
                        <th className="py-1.5 pr-3 font-normal">Option</th>
                        <th className="py-1.5 pr-3 text-right font-normal">$CORBEL</th>
                        <th className="py-1.5 text-right font-normal">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/60">
                      {v.votes.map((x) => (
                        <tr key={x.voter} className={cx(x.excluded && "text-muted line-through")}>
                          <td className="py-1.5 pr-3 text-text">{short(x.voter)}</td>
                          <td className="py-1.5 pr-3">{L(x.option)}</td>
                          <td className="py-1.5 pr-3 text-right">{x.excluded ? "not counted" : n0(x.weight)}</td>
                          <td className="py-1.5 text-right">
                            <a href={EXPLORER + x.tx} target="_blank" rel="noreferrer noopener" className="text-muted underline hover:text-leaf">
                              {short(x.tx)}
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        );
      })}

      {withdrawn.length > 0 && (
        <ul className="space-y-1 font-mono text-[12px] text-muted">
          {withdrawn.map((v) => (
            <li key={v.id}>
              {`Vote #${v.id} (${v.text?.question ?? ""}) · ${v.text?.withdrawn ?? ""} `}
              <a className="underline hover:text-leaf" href={`${SCAN}/address/${d.contract}`} target="_blank" rel="noreferrer noopener">
                contract
              </a>
            </li>
          ))}
        </ul>
      )}
      {/* how to check it */}
      <section className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["01", "Fixed once open", "Nobody can change a vote's text, its end or anyone's vote after it opens. Only the text's hash is on chain, and this page checks it."],
          ["02", "Weight at the snapshot", "Your $CORBEL at the snapshot block, summed from the token's own transfers. Buying after the snapshot changes nothing."],
          ["03", "Last vote counts", d.gasless ? "Sign a message and our relayer pays the gas, or send it yourself. Change your mind until the end." : "One small transaction from your wallet. Change your mind until the end."],
          ["04", "Recount it yourself", null],
        ].map(([n, k, t]) => (
          <div key={n} className="bg-[#0e0e0e] p-5">
            <p className="font-mono text-[12px] text-leaf">{n}</p>
            <p className="mt-2 text-[14.5px] text-text">{k}</p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              {t ?? (
                <>
                  {"Run "}
                  <a className="underline hover:text-leaf" href={`${BRAND.social.github}/blob/main/scripts/vote-count.mjs`} target="_blank" rel="noreferrer noopener">
                    scripts/vote-count.mjs
                  </a>
                  {" from our code against the chain: it needs no key and no archive node."}
                </>
              )}
            </p>
          </div>
        ))}
      </section>
      <details className="rounded-2xl border border-line px-5 py-4 text-[13px] text-muted">
        <summary className="cursor-pointer text-text">{`Not counted: ${d.excluded.length} addresses, plus the team's wallets and the pool manager`}</summary>
        <ul className="mt-3 space-y-1 font-mono text-[12px]">
          {d.excluded.map((x) => (
            <li key={x.address} className="break-all">{`${x.address} · ${x.why}`}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
