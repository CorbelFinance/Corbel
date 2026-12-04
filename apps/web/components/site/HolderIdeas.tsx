"use client";

/**
 * Holder questions board (lib/ideas). A holder asks a question with 2 to 4 answers (or posts a plain idea); everyone
 * sees it, holders vote for an answer, weighted by the $CORBEL they hold. Each answer shows its share by weight and by
 * wallets; a plain idea shows the $CORBEL behind it. The most supported questions are the candidates for an on-chain
 * vote; the team answers each one with a status and a note, and sees a small row of moderation buttons.
 * Layout: inside the site's
 * own width, a heading with one line of figures, then the questions on the left and asking on the right, then the chain.
 */
import { useCallback, useEffect, useState } from "react";
import { cx } from "@corbel/ui";
import { useSession } from "@/components/app/session";
import { BRAND, VOTE_CONTRACT } from "@corbel/config";
import { ANSWER_TONES, Recount } from "./VoteStage";
import { ChainVote } from "./ChainVote";

type Status = "new" | "planned" | "in vote" | "shipped" | "declined";
type Idea = {
  id: number;
  wallet: string;
  title: string;
  body: string;
  at: number;
  status: Status;
  note: string | null;
  options: string[];
  byCoins: number[];
  byWallets: number[];
  backers: number;
  coins: number;
  mine: boolean;
  backed: boolean;
  pick: number | null;
  team: boolean;
};
type Data = { ideas: Idea[]; me: { wallet: string; coins: number | null; can: boolean; team: boolean } | null; rules: { title: readonly [number, number]; body: readonly [number, number]; option: readonly [number, number]; options: readonly [number, number] } };

const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const L = (i: number) => String.fromCharCode(65 + i);
const ago = (t: number) => {
  const m = Math.max(1, Math.round((Date.now() - t) / 60_000));
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const LABEL: Record<Status, string> = { new: "open", planned: "planned", "in vote": "on chain", shipped: "done", declined: "declined" };
const STATUSES: Status[] = ["new", "planned", "in vote", "shipped", "declined"];

export function HolderIdeas() {
  const auth = useSession();
  const [d, setD] = useState<Data | null>(null);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [answers, setAnswers] = useState<string[]>(["", ""]);
  const [kind, setKind] = useState<"question" | "idea">("question");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(() => {
    void fetch(`/api/ideas?sort=${sort}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<Data>)
      .then(setD)
      .catch(() => undefined);
  }, [sort]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load, auth.address]);

  const call = async (method: "POST" | "PATCH", payload: unknown) => {
    const r = await fetch("/api/ideas", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new Error(j.error ?? "That did not go through.");
    return j;
  };
  async function submit() {
    setBusy(true);
    setMsg(null);
    try {
      await call("POST", { title, body, options: kind === "question" ? answers.map((a) => a.trim()).filter(Boolean) : [] });
      setTitle("");
      setBody("");
      setAnswers(["", ""]);
      setMsg({ ok: true, text: kind === "question" ? "Posted. Holders can vote on it now." : "Posted. Holders can back it now." });
      setSort("new");
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  const act = async (payload: unknown) => {
    try {
      await call("POST", payload);
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  async function answer(id: number, change: { status?: Status; hidden?: boolean; note?: string }) {
    try {
      await call("PATCH", { id, ...change });
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }

  const list = d?.ideas ?? [];
  const live = list.filter((x) => x.status !== "shipped" && x.status !== "declined").length;
  const tMax = d?.rules.title[1] ?? 120, bMax = d?.rules.body[1] ?? 700, oMax = d?.rules.option[1] ?? 60, nMax = d?.rules.options[1] ?? 4;
  const canVote = !!auth.address && !!d?.me?.can;
  const filled = answers.map((a) => a.trim()).filter(Boolean).length;
  const ready = title.trim().length >= (d?.rules.title[0] ?? 8) && (kind === "idea" || filled >= 2);
  const canPost = !!auth.address && (!d?.me || d.me.can);

  const votes = list.reduce((a, q) => a + q.backers, 0);
  const ink = "#4fe0ae";
  const pad = "px-4 sm:px-6 lg:px-10 xl:px-14";

  return (
    <div id="ideas" className="mx-auto max-w-page scroll-mt-24 pb-24 pt-28 text-white sm:pt-32">
      {/* head: what this is, in one line of figures */}
      <header className={cx(pad, "pb-10")}>
        <h1 className="font-display text-[48px] leading-[0.95] tracking-[-0.035em] sm:text-[72px] xl:text-[96px]">
          Holders ask. <span style={{ color: ink }}>Holders decide.</span>
        </h1>
        <p className="mt-5 max-w-2xl text-[16px] leading-relaxed text-white/60">Any $CORBEL holder puts a question with its answers to everyone. The results are open to all; only holders vote, weighted by the $CORBEL they hold. The most backed question goes to the vote contract on chain.</p>
        <p className="mt-6 font-mono text-[12.5px] uppercase tracking-[0.1em] text-white/50">
          {d ? `${live} open question${live === 1 ? "" : "s"} · ${n0(votes)} vote${votes === 1 ? "" : "s"} cast · ` : "Reading the board · "}
          <a href={`https://robinhoodchain.blockscout.com/address/${VOTE_CONTRACT}`} target="_blank" rel="noreferrer noopener" className="text-white/70 underline decoration-white/25 underline-offset-4 hover:text-white">
            {`contract ${short(VOTE_CONTRACT)}`}
          </a>
        </p>
      </header>

      {/* work area: the questions on the left, asking on the right */}
      <div className="grid border-y border-white/12 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <section aria-label="Questions" className="min-w-0">
          <div className={cx(pad, "flex flex-wrap items-baseline justify-between gap-4 border-b border-white/12 py-5")}>
            <h2 className="font-display text-[28px] leading-none tracking-[-0.02em]">Questions</h2>
            <div className="flex gap-5 font-mono text-[12px] uppercase tracking-[0.1em]">
              {(["top", "new"] as const).map((k) => (
                <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} className={cx("whitespace-nowrap border-b pb-1", sort === k ? "border-white text-white" : "border-transparent text-white/45 hover:text-white")}>
                  {k === "top" ? "Most support" : "Newest"}
                </button>
              ))}
            </div>
          </div>
          {!d ? (
            <div className="h-48" />
          ) : list.length === 0 ? (
            <div className={cx(pad, "py-10")}>
              <p className="font-mono text-[12px] uppercase tracking-[0.1em] text-white/35">#1 · open · your question</p>
              <p className="mt-2 font-display text-[28px] leading-tight tracking-tight text-white/30">Your question goes here.</p>
              <div className="mt-5 space-y-px">
                {ANSWER_TONES.slice(0, 3).map((c, k) => (
                  <div key={c} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 bg-white/[0.03] px-3 py-3">
                    <span className="font-mono text-[14px]" style={{ color: c }}>{L(k)}</span>
                    <span className="text-[15px] text-white/25">{`Answer ${L(k)}`}</span>
                    <span className="font-mono text-[18px] text-white/20">0%</span>
                  </div>
                ))}
              </div>
              <p className="mt-5 text-[15px] text-white/55">No questions yet. Post the first one in New question: it shows here, ranked by support, and holders vote on its answers.</p>
            </div>
          ) : (
            <div role="table" aria-label="Questions">
              {/* one line per question; a row opens to its answers and the vote. Columns thin out on small screens. */}
              <div role="row" className={cx(pad, "grid grid-cols-[2.5rem_minmax(0,1fr)_4.5rem] items-center gap-4 border-b border-white/12 py-3 font-mono text-[11.5px] uppercase tracking-[0.1em] text-white/40 lg:grid-cols-[3rem_minmax(0,1fr)_15rem_5.5rem_7.5rem_6rem_5.5rem]")}>
                <span role="columnheader">#</span>
                <span role="columnheader">Question</span>
                <span role="columnheader" className="hidden lg:block">Leading answer</span>
                <span role="columnheader" className="text-right">Holders</span>
                <span role="columnheader" className="hidden text-right lg:block">$CORBEL</span>
                <span role="columnheader" className="hidden lg:block">Status</span>
                <span role="columnheader" className="hidden text-right lg:block">Asked</span>
              </div>
              {list.map((x, i) => {
                const done = x.status === "shipped" || x.status === "declined";
                const expanded = open === null ? list[0]?.id === x.id : open === x.id;
                const total = x.byCoins.reduce((a, b) => a + b, 0), wallets = x.byWallets.reduce((a, b) => a + b, 0);
                const lead = total > 0 ? x.byCoins.indexOf(Math.max(...x.byCoins)) : wallets > 0 ? x.byWallets.indexOf(Math.max(...x.byWallets)) : -1;
                const leadShare = lead < 0 ? 0 : total > 0 ? (x.byCoins[lead]! / total) * 100 : (x.byWallets[lead]! / wallets) * 100;
                const leadTone = ANSWER_TONES[Math.max(0, lead) % 4];
                return (
                  <div key={x.id} id={`q${x.id}`} role="rowgroup" className={cx("scroll-mt-28 border-b border-white/12", done && "opacity-60", expanded && "bg-white/[0.025]")}>
                    <button
                      type="button"
                      role="row"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? -1 : x.id)}
                      className={cx(pad, "grid w-full grid-cols-[2.5rem_minmax(0,1fr)_4.5rem] items-center gap-4 py-4 text-left transition-colors hover:bg-white/[0.04] lg:grid-cols-[3rem_minmax(0,1fr)_15rem_5.5rem_7.5rem_6rem_5.5rem]")}
                    >
                      <span role="cell" className="font-mono text-[14px] tabular-nums" style={{ color: i === 0 && sort === "top" && !done ? ink : "rgba(255,255,255,0.45)" }}>{i + 1}</span>
                      <span role="cell" className="min-w-0">
                        <span className="block truncate text-[16px] text-white">{x.title}</span>
                        <span className="mt-0.5 block truncate font-mono text-[12px] text-white/40 lg:hidden">{lead >= 0 ? `${L(lead)} ${x.options[lead] ?? ""} · ${leadShare.toFixed(0)}%` : x.options.length ? "no votes yet" : "idea"}</span>
                      </span>
                      <span role="cell" className="hidden min-w-0 lg:block">
                        {x.options.length ? (
                          lead >= 0 ? (
                            <>
                              <span className="flex items-baseline gap-2 text-[13.5px]">
                                <span className="font-mono" style={{ color: leadTone }}>{L(lead)}</span>
                                <span className="min-w-0 flex-1 truncate text-white/80">{x.options[lead]}</span>
                                <span className="font-mono tabular-nums text-white">{`${leadShare.toFixed(0)}%`}</span>
                              </span>
                              <span className="mt-1.5 block h-[3px] bg-white/[0.07]">
                                <span className="block h-full" style={{ width: `${leadShare}%`, background: leadTone }} />
                              </span>
                            </>
                          ) : (
                            <span className="font-mono text-[12px] text-white/35">no votes yet</span>
                          )
                        ) : (
                          <span className="font-mono text-[12px] text-white/35">idea to back</span>
                        )}
                      </span>
                      <span role="cell" className="text-right font-mono text-[14px] tabular-nums text-white">{x.backers}</span>
                      <span role="cell" className="hidden text-right font-mono text-[13.5px] tabular-nums text-white/70 lg:block">{n0(x.coins)}</span>
                      <span role="cell" className="hidden font-mono text-[12px] uppercase tracking-[0.08em] lg:block" style={{ color: x.status === "new" ? "rgba(255,255,255,0.45)" : x.status === "declined" ? "#ff6b6b" : ink }}>{LABEL[x.status]}</span>
                      <span role="cell" className="hidden text-right font-mono text-[12px] text-white/45 lg:block">{ago(x.at).replace(" ago", "")}</span>
                    </button>

                    {expanded && (
                      <div className={cx(pad, "pb-7 lg:pl-[calc(3rem+1rem)]")}>
                        <p className="font-mono text-[12px] text-white/40">{`${x.team ? "Corbel team" : short(x.wallet)}${x.mine ? " · you" : ""} · ${ago(x.at)}`}</p>
                        {x.body && <p className="mt-2 max-w-3xl whitespace-pre-line text-[15px] leading-relaxed text-white/60">{x.body}</p>}
                        {x.options.length > 0 ? (
                          <ul className="mt-4 max-w-4xl space-y-px">
                            {x.options.map((o, k) => {
                              const share = total > 0 ? (x.byCoins[k]! / total) * 100 : wallets > 0 ? (x.byWallets[k]! / wallets) * 100 : 0;
                              const mineK = x.pick === k;
                              const tone = ANSWER_TONES[k % 4];
                              return (
                                <li key={k}>
                                  <button
                                    type="button"
                                    disabled={!canVote || done}
                                    onClick={() => void act({ pick: x.id, option: k })}
                                    title={!auth.address ? "Sign in to vote" : mineK ? "Take your vote back" : "Vote for this answer"}
                                    className="relative grid w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 bg-white/[0.04] px-3 py-3 text-left transition-colors hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:hover:bg-white/[0.04]"
                                  >
                                    <span aria-hidden className="absolute inset-y-0 left-0 transition-[width] duration-700" style={{ width: `${share}%`, background: `${tone}${lead === k ? "3d" : "1f"}` }} />
                                    <span className="relative font-mono text-[14px]" style={{ color: tone }}>{mineK ? "●" : L(k)}</span>
                                    <span className="relative min-w-0 text-[15px] text-white">{o}</span>
                                    <span className="relative font-mono text-[16px] tabular-nums text-white">
                                      {`${share.toFixed(0)}%`}
                                      <span className="ml-2 hidden text-[12px] text-white/45 sm:inline">{`${x.byWallets[k]} wallet${x.byWallets[k] === 1 ? "" : "s"}`}</span>
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        ) : (
                          <button type="button" disabled={!canVote || done} aria-pressed={x.backed} onClick={() => void act({ back: x.id })} className={cx("mt-4 h-11 px-5 font-mono text-[12.5px] uppercase tracking-[0.1em] disabled:cursor-not-allowed", x.backed ? "bg-[#4fe0ae] text-black" : "bg-white/[0.06] text-white hover:bg-white/[0.1]")}>
                            {x.backed ? `Backed · ${x.backers}` : `Back it · ${x.backers}`}
                          </button>
                        )}
                        {!canVote && !done && <p className="mt-3 font-mono text-[12px] text-white/40">{!auth.address ? "Results are open to everyone. Sign in to vote if you hold $CORBEL." : "Only $CORBEL holders vote. You can follow the results."}</p>}
                        {x.note && (
                          <p className="mt-4 max-w-3xl border-l-2 pl-4 text-[15px] text-white" style={{ borderColor: ink }}>
                            <span className="font-mono text-[12px] uppercase tracking-[0.1em]" style={{ color: ink }}>{"Corbel · "}</span>
                            {x.note}
                          </p>
                        )}
                        {d.me?.team && (
                          <div className="mt-4 flex flex-wrap gap-4 font-mono text-[11.5px] uppercase tracking-[0.08em]">
                            {STATUSES.map((s) => (
                              <button key={s} type="button" onClick={() => void answer(x.id, { status: s })} className={x.status === s ? "text-[#4fe0ae]" : "text-white/40 hover:text-white"}>
                                {LABEL[s]}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => {
                                const note = window.prompt("Answer shown under it (280 characters)", x.note ?? "");
                                if (note !== null) void answer(x.id, { note });
                              }}
                              className="text-white/40 hover:text-white"
                            >
                              note
                            </button>
                            <button type="button" onClick={() => void answer(x.id, { hidden: true })} className="text-flesh/80 hover:text-flesh">
                              hide
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* ask */}
        <aside className="border-t border-white/12 px-4 py-6 sm:px-6 lg:border-l lg:border-t-0 lg:px-8">
          <div className="lg:sticky lg:top-28">
            <h2 className="font-display text-[28px] leading-none tracking-[-0.02em]">New question</h2>
            <div className="mt-5 flex gap-5 font-mono text-[12px] uppercase tracking-[0.1em]">
              {(["question", "idea"] as const).map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cx("border-b pb-1", kind === k ? "border-white text-white" : "border-transparent text-white/45 hover:text-white")}>
                  {k === "question" ? "Question" : "Idea"}
                </button>
              ))}
            </div>
            <fieldset disabled={!canPost} className="mt-5 space-y-3 disabled:opacity-50">
              <input
                aria-label={kind === "question" ? "Question" : "Idea"}
                value={title}
                maxLength={tMax}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={kind === "question" ? "Which tool should Corbel build next?" : "What should Corbel do?"}
                className="w-full border-b border-white/30 bg-transparent pb-2 text-[19px] text-white outline-none placeholder:text-white/30 focus:border-white"
              />
              {kind === "question" &&
                answers.map((a, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <span className="w-4 font-mono text-[13px]" style={{ color: ANSWER_TONES[i % 4] }}>{L(i)}</span>
                    <input value={a} maxLength={oMax} onChange={(e) => setAnswers((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Answer ${L(i)}`} aria-label={`Answer ${L(i)}`} className="min-w-0 flex-1 border-b border-white/15 bg-transparent pb-1.5 text-[15px] text-white outline-none placeholder:text-white/30 focus:border-white/60" />
                    {answers.length > 2 && (
                      <button type="button" onClick={() => setAnswers((xs) => xs.filter((_, j) => j !== i))} aria-label={`Remove answer ${L(i)}`} className="font-mono text-white/40 hover:text-white">
                        ×
                      </button>
                    )}
                  </div>
                ))}
              <textarea aria-label="Why it matters" value={body} maxLength={bMax} rows={2} onChange={(e) => setBody(e.target.value)} placeholder="Why it matters (optional)" className="w-full resize-y border-b border-white/15 bg-transparent py-1.5 text-[14px] text-white outline-none placeholder:text-white/30 focus:border-white/60" />
              <div className="flex items-center justify-between pt-2">
                {kind === "question" && answers.length < nMax ? (
                  <button type="button" onClick={() => setAnswers((xs) => [...xs, ""])} className="font-mono text-[12px] uppercase tracking-[0.1em] text-white/50 hover:text-white">
                    + Answer
                  </button>
                ) : (
                  <span />
                )}
                <button type="button" disabled={busy || !ready || !canPost} onClick={() => void submit()} className="h-11 bg-white px-6 font-mono text-[13px] uppercase tracking-[0.12em] text-black transition-colors hover:bg-[#4fe0ae] disabled:bg-white/15 disabled:text-white/40">
                  {busy ? "Posting…" : "Ask →"}
                </button>
              </div>
            </fieldset>
            <p className="mt-4 font-mono text-[12px] leading-relaxed text-white/45">
              {!auth.address ? "Sign in at the top right to ask and vote. One message, no gas." : d?.me && !d.me.can ? "Only $CORBEL holders ask and vote. You can follow the results." : "One a day per wallet · three open at a time"}
            </p>
            {msg && <p className={cx("mt-2 text-[13px]", msg.ok ? "text-[#4fe0ae]" : "text-flesh")}>{msg.text}</p>}
          </div>
        </aside>
      </div>

      {/* on chain and the recount */}
      <div className={cx(pad, "grid gap-10 pt-12 lg:grid-cols-[minmax(0,1fr)_25rem]")}>
        <ChainVote bare />
        <Recount github={BRAND.social.github ?? "https://github.com"} contract={VOTE_CONTRACT} />
      </div>
    </div>
  );
}
