"use client";

/**
 * Wallet · Approvals (Shield). Which contracts may move this wallet's tokens, how much, and how risky each is; a
 * dangerous approval is revoked here with one transaction the visitor signs in their own wallet: approve(spender, 0).
 * Corbel never holds or moves anything.
 */
import { Reading } from "./wallet/Reading";
import { useCallback, useContext, useMemo, useState } from "react";
import { linesOf, usd, usePortfolio } from "./walletData";
import { encodeFunctionData, formatUnits, type Hex } from "viem";
import { cx } from "@corbel/ui";
import { Bay } from "./Bay";
import { Verdict, short } from "./kit";
import { InDesk, WalletPick } from "./WalletPick";
import { TokenAvatar } from "./TokenAvatar";
import { AddrMark } from "./wallet/AddrMark";
import { useLinked } from "./wallet";
import { ERC20, niceError, ready, send, txLink } from "./walletTx";
import { readNet } from "./useNet";

type A = { token: string; symbol: string; decimals: number; spender: string; spenderName: string | null; spenderIsContract: boolean; allowance: string; unlimited: boolean; balance: string; risk: "danger" | "caution" | "ok"; why: string };
type R = { owner: string; block: string; windows: number; fromBlock: string; approvals: A[]; ms: number; error?: string };
const SCAN = "https://robinhoodchain.blockscout.com";
const TONE = { danger: "text-flesh", caution: "text-amber", ok: "text-leaf" } as const;
const TAG = { danger: "bad", caution: "mid", ok: "good" } as const;
const LABEL = { danger: "Danger", caution: "Check", ok: "Known" } as const;

const amount = (raw: string, dec: number) => {
  const v = Number(formatUnits(BigInt(raw), dec));
  return v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v.toLocaleString("en-US", { maximumFractionDigits: 4 });
};

export function Approvals() {
  const desk = useContext(InDesk);
  const { linked } = useLinked();
  const [addr, setAddr] = useState<string | null>(null);
  const [r, setR] = useState<R | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tx, setTx] = useState<Record<string, { state: "busy" | "done" | "error"; msg?: string; hash?: string }>>({});

  const load = useCallback(async (a: string, fresh = false) => {
    setAddr(a);
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/approvals?address=${a}${fresh ? "&fresh=1" : ""}`, { cache: "no-store" });
      const j = (await res.json()) as R;
      if (!res.ok || j.error) return setErr(j.error ?? "The chain did not answer.");
      setR(j);
    } catch {
      setErr("No answer. Try again.");
    } finally {
      setBusy(false);
    }
  }, []);

  const mine = !!linked && linked.via === "wallet" && !!addr && linked.address.toLowerCase() === addr.toLowerCase();

  async function revoke(a: A) {
    const k = `${a.token}:${a.spender}`;
    setTx((x) => ({ ...x, [k]: { state: "busy" } }));
    try {
      // the revoke goes out on the network the list was read from
      const p = await ready(linked?.rdns, readNet());
      const data = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [a.spender as Hex, 0n] }) as Hex;
      // send() waits for the block and throws when the revoke reverts
      const hash = await send(p, linked!.address, a.token, data, "The revoke");
      setTx((x) => ({ ...x, [k]: { state: "done", hash } }));
      // reward points: the server checks the revoke on chain before counting it
      if (readNet() === "robinhood") void fetch("/api/rewards/revoke", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: hash }) }).catch(() => undefined);
      if (addr) void load(addr, true);
    } catch (e) {
      setTx((x) => ({ ...x, [k]: { state: "error", msg: niceError(e, "The wallet did not sign.") } }));
    }
  }

  // revoke all in one (roadmap): every risky approval in one confirmation where the wallet can batch calls
  // (EIP-5792 wallet_sendCalls); a wallet that cannot is asked once per approval, in the same order
  const [all, setAll] = useState<{ state: "busy" | "done" | "error"; msg: string } | null>(null);
  async function revokeAll() {
    const list = (r?.approvals ?? []).filter((x) => x.risk !== "ok" && x.allowance !== "0");
    if (!list.length || !linked) return;
    setAll({ state: "busy", msg: `Revoking ${list.length} approvals: confirm in your wallet` });
    try {
      const p = await ready(linked.rdns, readNet());
      const calls = list.map((a) => ({ to: a.token, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [a.spender as Hex, 0n] }) as Hex, value: "0x0" }));
      let batched = false;
      try {
        const chainId = (await p.request({ method: "eth_chainId" })) as string;
        const res = (await p.request({ method: "wallet_sendCalls", params: [{ version: "2.0.0", chainId, from: linked.address, atomicRequired: false, calls }] })) as { id?: string } | string;
        const id = typeof res === "string" ? res : res.id;
        batched = true;
        setAll({ state: "busy", msg: `Sent as one batch of ${list.length}: waiting for the block` });
        for (let i = 0; i < 120 && id; i++) {
          const st = (await p.request({ method: "wallet_getCallsStatus", params: [id] })) as { status?: number | string };
          if (st.status === 200 || st.status === "CONFIRMED") break;
          if (typeof st.status === "number" && st.status >= 400) throw new Error("The batch failed on chain.");
          await new Promise((res2) => setTimeout(res2, 1500));
        }
      } catch (e) {
        // a refusal stops here; only a wallet without batching falls back to one approval at a time
        if (batched || (e as { code?: number }).code === 4001) throw e;
        // no batching in this wallet: one confirmation per approval
        for (let i = 0; i < list.length; i++) {
          setAll({ state: "busy", msg: `Your wallet cannot batch: revoke ${i + 1} of ${list.length}, confirm in your wallet` });
          await send(p, linked.address, list[i]!.token, calls[i]!.data, "The revoke");
        }
      }
      setAll({ state: "done", msg: `${list.length} approvals revoked.` });
      if (addr) void load(addr, true);
    } catch (e) {
      setAll({ state: "error", msg: niceError(e, "The wallet did not sign.") });
    }
  }

  // what each approval puts at risk in dollars: the part of the balance it may take, at the pool price the wallet
  // bar reads (the same shared read, no second request)
  const { p: port } = usePortfolio(addr ? `/api/portfolio?address=${addr}` : null);
  const unit = useMemo(() => {
    const m = new Map<string, number>();
    if (port && !port.error) for (const l of linesOf(port).lines) if (l.amount > 0) m.set(l.token.toLowerCase(), l.usd / l.amount);
    return m;
  }, [port]);
  const atRisk = (a: A) => {
    const u = unit.get(a.token.toLowerCase());
    if (u === undefined) return null;
    const bal = BigInt(a.balance), al = BigInt(a.allowance);
    const take = a.unlimited || al >= bal ? bal : al;
    return Number(formatUnits(take, a.decimals)) * u;
  };
  const riskSum = (r?.approvals ?? []).filter((a) => a.risk !== "ok").reduce((s, a) => s + (atRisk(a) ?? 0), 0);
  const allSum = (r?.approvals ?? []).reduce((s, a) => s + (atRisk(a) ?? 0), 0);
  const n = r?.approvals.length ?? 0;
  const danger = r?.approvals.filter((x) => x.risk === "danger").length ?? 0;
  const caution = r?.approvals.filter((x) => x.risk === "caution").length ?? 0;
  return (
    <div className="space-y-4">
      {desk && <WalletPick onPick={(a) => void load(a)} busy={busy} cta="Check approvals" />}
      {desk && busy && !r && addr && (
        <Reading
          addr={addr}
          limit={60}
          parts={[
            { k: "Approvals it signed", line: "Approval events from this wallet in the recent log windows", done: false },
            { k: "Common routers", line: "the routers most wallets approve, read directly", done: false },
          ]}
          note="Both come in one answer from the chain. A wallet that signed many approvals takes longer; nothing is signed meanwhile."
        />
      )}
      {desk && err && <p className="stx-panel px-4 py-3 text-[13px] text-(--stx-down)">{err}</p>}
      {!desk && (
      <Bay
        tone="violet"
        kicker="Shield · read-only until you sign"
        title="Who can move this wallet's tokens"
        busy={busy}
        foot={<span>{r ? `Approvals signed in the last ${r.windows} log windows (from block ${Number(r.fromBlock).toLocaleString("en-US")}), plus the routers most wallets approve. Older ones to other contracts may not show.` : "Reads Robinhood Chain only. Nothing is signed unless you press Revoke on your own wallet."}</span>}
      >
        <div className="py-4">
          <WalletPick onPick={(a) => void load(a)} busy={busy} cta="Check approvals" />
          {err && <p className="mx-5 mt-3 text-[13px] text-flesh">{err}</p>}
        </div>
      </Bay>
      )}

      {!r && (
        <section aria-label="How approvals are judged" className="overflow-hidden rounded-2xl border border-line bg-[#0e0e0e]">
          <header className="border-b border-line px-5 py-3.5">
            <p className="text-[15px] font-semibold text-text">How each approval is judged</p>
            <p className="text-[13px] text-muted">Every live approval of the wallet lands in one of three rows, read from the chain, never guessed.</p>
          </header>
          <div className="grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
            {[
              ["danger", "The spender is a plain wallet, not a contract", "A person can take the tokens whenever they like. Revoke first.", "approve → wallet 0x…"],
              ["caution", "Unlimited to a contract few wallets use", "Unknown code may take all of the token later. Revoke if you no longer use it.", "approve → contract, ∞"],
              ["ok", "A router or contract many wallets approve", "Expected for trading. Kept unless you want a clean slate.", "approve → known router"],
            ].map(([k, rule, act, sig]) => (
              <div key={k} className="space-y-2 px-5 py-4">
                <p className={cx("font-mono text-[13px]", TONE[k as keyof typeof TONE])}>{LABEL[k as keyof typeof LABEL]}</p>
                <p className="text-[14px] text-text">{rule}</p>
                <p className="text-[13.5px] text-muted">{act}</p>
                <p className="font-mono text-[12.5px] text-muted">{sig}</p>
              </div>
            ))}
          </div>
          <p className="border-t border-line px-5 py-3 text-[13.5px] text-muted">
            Revoke sends one transaction from your own wallet: <span className="font-mono text-text">approve(spender, 0)</span>. The page only reads until you press it.
          </p>
        </section>
      )}

      {r && (
        <Verdict
          kicker={danger ? "Act now" : caution ? "Worth a look" : "Nothing risky found"}
          tone={danger ? "bad" : caution ? "caution" : "good"}
          value={danger + caution}
          valueLabel={`risky of ${n} live approvals`}
          source={`chain · from block ${Number(r.fromBlock).toLocaleString("en-US")} to ${Number(r.block).toLocaleString("en-US")}`}
          facts={[
            ["Danger", String(danger)],
            ["Check", String(caution)],
            ["Known contracts", String(n - danger - caution)],
            ["Read in", `${(r.ms / 1000).toFixed(1)} s`],
          ]}
        >
          {danger
            ? "A person, not a contract, can take some of these tokens. Revoke those first."
            : caution
              ? "Some unknown contracts can take all of a token. If you do not use them, revoke."
              : n
                ? "Every approval goes to a contract many wallets use."
                : "This wallet has no live token approvals in the window read."}
        </Verdict>
      )}
      {r && mine && danger + caution > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-flesh/40 bg-flesh/[0.05] px-4 py-3">
          <button type="button" disabled={all?.state === "busy"} onClick={() => void revokeAll()} className="rounded-lg bg-flesh px-4 py-2 text-[13.5px] font-semibold text-[#14060a] transition-[filter] hover:brightness-110 disabled:opacity-60">
            {`Revoke all ${danger + caution} risky`}
          </button>
          <span className={cx("text-[12.5px]", all?.state === "error" ? "text-flesh" : all?.state === "done" ? "text-leaf" : "text-muted")}>
            {all?.msg ?? "One confirmation if your wallet can batch calls; otherwise one per approval. Known contracts stay approved."}
          </span>
        </div>
      )}

      {r && n > 0 && (
        <section className="stx-panel overflow-hidden">
          <header className="stx-head">
            <span className="stx-title">Live approvals</span>
            <span className="stx-note">{`${n} found · risky first`}</span>
            <span className="ml-auto flex items-baseline gap-4 text-[12px]">
              <span className="text-(--stx-muted)">
                In risky approvals <span className={cx("font-mono text-[14px]", riskSum > 0 ? "text-(--stx-down)" : "text-(--stx-text)")}>{port ? usd(riskSum) : "…"}</span>
              </span>
              <span className="text-(--stx-muted)">
                In all <span className="font-mono text-[14px] text-(--stx-text)">{port ? usd(allSum) : "…"}</span>
              </span>
            </span>
          </header>
          <div className="overflow-x-auto px-3 pb-2">
            <table className="wd-rows min-w-[920px]">
              <thead>
                <tr>
                  {["Token", "Who may move it", "May take", "At risk now", "Risk", ""].map((h, i) => (
                    <th key={h || i} scope="col" className={i === 2 || i === 3 ? "text-right" : undefined}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...r.approvals].sort((x, y) => ({ danger: 0, caution: 1, ok: 2 })[x.risk] - ({ danger: 0, caution: 1, ok: 2 })[y.risk]).map((a) => {
                  const k = `${a.token}:${a.spender}`;
                  const t = tx[k];
                  return (
                    <tr key={k} style={a.risk === "danger" ? { boxShadow: "inset 2px 0 0 #ff4560" } : undefined}>
                      <td>
                        <span className="flex items-center gap-2.5">
                          <TokenAvatar address={a.token} symbol={a.symbol} size={30} />
                          <span className="min-w-0">
                            <a href={`/app/trust/check?q=${a.token}`} className="block font-medium text-text hover:underline">{a.symbol}</a>
                            <span className="sub">{`you hold ${amount(a.balance, a.decimals)}`}</span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="flex items-center gap-2.5">
                          {a.spenderIsContract ? (
                            <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[8px] bg-[#12151a] font-mono text-[10px] text-[#8f9bff] shadow-[inset_0_0_0_1px_rgba(143,155,255,0.25)]" aria-hidden>
                              {"</>"}
                            </span>
                          ) : (
                            <AddrMark address={a.spender} size={30} className="rounded-[8px]" />
                          )}
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <a href={`${SCAN}/address/${a.spender}`} target="_blank" rel="noreferrer" className="text-text hover:underline">{`${a.spenderName ?? short(a.spender)} ↗`}</a>
                              <span className="wd-tag" data-tone={a.spenderIsContract ? "info" : "bad"}>{a.spenderIsContract ? "contract" : "plain wallet"}</span>
                            </span>
                            <span className="sub max-w-[24rem]">{a.why}</span>
                          </span>
                        </span>
                      </td>
                      <td className="num">
                        <span className={a.unlimited ? "text-(--stx-warn)" : "text-text"}>{a.unlimited ? "Everything" : amount(a.allowance, a.decimals)}</span>
                        <span className="wd-bar ml-auto mt-1.5 block w-24" title={a.unlimited ? "Can take all of it, now and later" : "Share of what you hold it can take"}>
                          <i style={{ width: `${a.unlimited || BigInt(a.balance) === 0n ? 100 : Math.min(100, Number((BigInt(a.allowance) * 100n) / BigInt(a.balance)))}%`, background: a.risk === "danger" ? "#ff4560" : a.risk === "caution" ? "#e3b341" : "#6fe7a8" }} />
                        </span>
                        <span className="sub">{a.unlimited ? "all of it, now and later" : BigInt(a.balance) === 0n ? "you hold none now" : "of what you hold"}</span>
                      </td>
                      <td className="num">
                        {(() => {
                          const v = atRisk(a);
                          return (
                            <>
                              <span className={v && a.risk !== "ok" ? "text-(--stx-down)" : "text-text"}>{v === null ? (port ? "—" : "…") : usd(v)}</span>
                              <span className="sub">{v === null ? (port ? "no pool price" : "pricing") : "at pool price"}</span>
                            </>
                          );
                        })()}
                      </td>
                      <td>
                        <span className="wd-tag" data-tone={TAG[a.risk]}>{LABEL[a.risk]}</span>
                      </td>
                      <td className="text-right">
                        {mine ? (
                          t?.state === "done" ? (
                            <a href={txLink(t.hash!, readNet())} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-leaf underline underline-offset-4">Revoked ↗</a>
                          ) : (
                            <>
                              <button type="button" disabled={t?.state === "busy"} onClick={() => void revoke(a)} className={cx("h-9 rounded-lg border px-4 text-[13px] font-semibold disabled:opacity-50", a.risk === "ok" ? "border-line text-muted hover:text-text" : "border-flesh/60 text-flesh hover:bg-flesh/10")}>
                                {t?.state === "busy" ? "Confirm in wallet…" : "Revoke"}
                              </button>
                              {t?.state === "error" && <p className="mt-1 text-[12px] text-flesh">{t.msg}</p>}
                            </>
                          )
                        ) : (
                          <span className="text-[12px] text-muted">Connect this wallet to revoke</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="stx-foot">Revoke sends approve(spender, 0) on that token from your wallet. It costs a little gas and moves no tokens.</p>
        </section>
      )}
    </div>
  );
}
