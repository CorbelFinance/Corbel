"use client";

/**
 * Ask Corbel: the analyst, open from every block. It knows what is on screen (a token, a wallet, a pool, a mandate,
 * from the address bar) and starts from it. While it works it shows each tool it runs; the answer cites the block or
 * transaction behind each figure, with links to the explorer. Answers can be rated; a rated one becomes a case the
 * analyst is tested against.
 */
import { usePathname } from "next/navigation";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";

type Turn = { role: "user" | "assistant"; content: string; steps?: string[]; id?: string; model?: string; vote?: 1 | -1; error?: boolean; checking?: boolean };
const SCAN = "https://robinhoodchain.blockscout.com/";
const TOOL_LABEL: Record<string, string> = {
  token_verdict: "verdict", review: "second model check", elysium_tokens: "Elysium markets", elysium_token: "Elysium token",
  token_check: "token check", holders: "holders", creator_dossier: "creator", address_profile: "address", approvals: "approvals", wallet_xray: "wallet X-ray",
  wallet_report: "wallet trades", market: "market", quote: "quote", retention: "retention", check_record: "check record", new_pools: "new pools", trending: "trending",
  stock_tokens: "stock tokens", weekend_gap: "weekend gap", pools_earn: "pools", mandate: "mandate", corbel_burns: "burns", chain_call: "contract call",
  chain_logs: "event logs", chain_tx: "transaction", chain_balance: "balance", transfers: "transfers",
};

/** What is open on screen, from the address bar. */
function subject(path: string): { label: string; text: string } | null {
  if (typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search);
  const pool = /^\/app\/pool\/(0x[0-9a-fA-F]{40,64})/.exec(path)?.[1];
  const token = q.get("token") ?? (/^0x[0-9a-fA-F]{40}$/.test(q.get("q") ?? "") ? q.get("q") : null);
  const wallet = q.get("address") ?? q.get("a");
  const m = q.get("m");
  if (pool) return { label: `Pool ${pool.slice(0, 8)}…`, text: `pool ${pool}` };
  const ely = path.startsWith("/app/elysium");
  if (token) return { label: `${ely ? "Elysium token" : "Token"} ${token.slice(0, 8)}…`, text: `${ely ? "Elysium " : ""}token ${token}` };
  if (m) return { label: `Mandate ${m.slice(0, 8)}…`, text: `mandate ${m}` };
  if (wallet) return { label: `Address ${wallet.slice(0, 8)}…`, text: `address ${wallet}` };
  return null;
}

function ideas(path: string, has: boolean): string[] {
  if (/elysium/.test(path)) return has ? ["Check this Elysium token: owner, code levers, pools.", "Who trades it, and is the volume real?"] : ["What are the busiest tokens on Elysium today?", "Which new Elysium tokens look risky?"];
  if (has && /trust|trade|pool/.test(path)) return ["Is this token safe to buy? Check everything.", "Who holds it, and are the creator or insiders selling?", "What did the creator launch before, and how did it end?"];
  if (/wallet|portfolio|address/.test(path)) return ["What does this wallet hold, and what could drain it?", "Who funded this wallet, and who does it trade with?"];
  if (/stocks/.test(path)) return ["Which stock tokens trade above their market price right now?", "How did last weekend's gaps close on Monday?"];
  if (/account|earn/.test(path)) return ["Which pool paid its LPs best after price moves?", "What would a price move cost an LP in the top pool?"];
  if (/agents/.test(path)) return ["Explain the demo mandate's refusals.", "Which new pools would an agent with a score line of 60 have skipped?"];
  return ["What launched in the last hour, and which look risky?", "What are the busiest tokens today, and is their volume real?"];
}

/** Bold, code, explorer links for transaction hashes and addresses: built as elements, never as raw HTML. */
function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|0x[0-9a-fA-F]{64}|0x[0-9a-fA-F]{40})/g;
  let last = 0, k = 0;
  for (const m of s.matchAll(re)) {
    if (m.index! > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**")) out.push(<strong key={k++} className="font-semibold text-text">{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={k++} className="rounded bg-white/[0.06] px-1 font-mono text-[12px]">{t.slice(1, -1)}</code>);
    else out.push(<a key={k++} href={`${SCAN}${t.length === 66 ? "tx" : "address"}/${t}`} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-leaf underline-offset-2 hover:underline">{`${t.slice(0, 8)}…${t.slice(-4)}`}</a>);
    last = m.index! + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function Answer({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.trimEnd();
    if (!l.trim()) continue;
    if (/^\s*\|/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i]!)) {
        const cells = lines[i]!.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
        i++;
      }
      i--;
      blocks.push(
        <div key={i} className="overflow-x-auto">
          <table className="w-full border-collapse text-[12.5px]">
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className={cx("border-b border-line", ri === 0 && "text-muted")}>
                  {r.map((c, ci) => <td key={ci} className="px-2 py-1.5 align-top">{inline(c)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (/^#{1,4}\s/.test(l)) blocks.push(<p key={i} className="pt-1 text-[13.5px] font-semibold text-text">{inline(l.replace(/^#+\s/, ""))}</p>);
    else if (/^\s*([-*•]|\d+\.)\s/.test(l)) blocks.push(<p key={i} className="flex gap-2 pl-1"><span aria-hidden className="text-muted">•</span><span>{inline(l.replace(/^\s*([-*•]|\d+\.)\s/, ""))}</span></p>);
    else blocks.push(<p key={i}>{inline(l)}</p>);
  }
  return <div className="space-y-1.5 text-[13.5px] leading-relaxed text-[#d6d6d6]">{blocks}</div>;
}

/** A fuse: an error inside the panel closes the panel, never the page around it. */
class Fuse extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError() {
    return { broke: true };
  }
  componentDidCatch(e: unknown) {
    console.error("[analyst panel]", e);
    try {
      sessionStorage.removeItem("corbel.analyst");
    } catch {
      /* nothing kept */
    }
  }
  render() {
    if (!this.state.broke) return this.props.children;
    return (
      <button type="button" onClick={() => this.setState({ broke: false })} className="fixed bottom-14 right-4 z-[60] rounded-xl border border-line bg-[#101010] px-4 py-2 text-[13px] text-muted hover:text-text">
        The analyst hit an error. Open it again
      </button>
    );
  }
}

export function AnalystPanel() {
  return (
    <Fuse>
      <Panel />
    </Fuse>
  );
}

function Panel() {
  const path = usePathname() ?? "";
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  // the conversation survives a reload of the page (a new version of the site, a dropped connection) in this tab
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem("corbel.analyst") ?? "null") as { turns?: Turn[]; open?: boolean } | null;
      if (saved?.turns?.length) void Promise.resolve().then(() => setTurns(saved.turns!));
      if (saved?.open) void Promise.resolve().then(() => setOpen(true));
    } catch {
      /* nothing saved */
    }
  }, []);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string[] | null>(null);
  const [meta, setMeta] = useState<{ open: boolean; left: number; signedIn: boolean } | null>(null);
  const [subj, setSubj] = useState<{ label: string; text: string } | null>(null);
  const [useSubj, setUseSubj] = useState(true);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    void Promise.resolve().then(() => setSubj(subject(path)));
    fetch("/api/analyst", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ open: boolean; left: number; signedIn: boolean }>)
      .then(setMeta)
      .catch(() => undefined);
  }, [open, path]);
  // braces matter: scrollIntoView returns a promise in current browsers, and an effect must return nothing or a cleanup
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns, busy]);
  useEffect(() => {
    try {
      sessionStorage.setItem("corbel.analyst", JSON.stringify({ turns: turns.slice(-20), open }));
    } catch {
      /* private window: the conversation lasts this page only */
    }
  }, [turns, open]);
  // the status bar's button opens it (wide screens); phones have the floating one
  // a page can also hand over a question to ask at once: dispatch CustomEvent("corbel:ask", { detail: { q } })
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const q = (e as CustomEvent<{ q?: string }>).detail?.q;
      if (q) {
        setOpen(true);
        setAsked(q);
      } else setOpen((o) => !o);
    };
    window.addEventListener("corbel:ask", on);
    return () => window.removeEventListener("corbel:ask", on);
  }, []);
  useEffect(() => {
    if (!asked || busy) return;
    const q = asked;
    void Promise.resolve().then(() => {
      setAsked(null);
      void send(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- send is a plain function of this render
  }, [asked, busy]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const history = turns.filter((t) => !t.error).map((t) => ({ role: t.role, content: t.content }));
    setTurns((t) => [...t, { role: "user", content: question }]);
    setQ("");
    setBusy([]);
    const steps: string[] = [];
    let gotAnswer = false;
    try {
      const r = await fetch("/api/analyst", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, history, context: useSubj && subj ? subj.text : null }) });
      if (!r.ok || !r.body) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setTurns((t) => [...t, { role: "assistant", content: j.error ?? "No answer. Try again.", error: true }]);
        return;
      }
      const rd = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, cut).replace(/^data: /, "");
          buf = buf.slice(cut + 2);
          const ev = JSON.parse(line) as { step?: { tool: string; ok: boolean }; draft?: string; answer?: string; id?: string; model?: string; left?: number; error?: string };
          if (ev.step) {
            steps.push(TOOL_LABEL[ev.step.tool] ?? ev.step.tool);
            setBusy([...steps]);
          } else if (ev.draft !== undefined) {
            // the first model's answer, shown at once while the second model checks it
            gotAnswer = true;
            setBusy(null);
            setTurns((t) => [...t, { role: "assistant", content: ev.draft!, steps: [...steps], model: ev.model, checking: true }]);
          } else if (ev.answer !== undefined) {
            gotAnswer = true;
            setTurns((t) => {
              const done = { role: "assistant" as const, content: ev.answer!, steps: [...steps], id: ev.id, model: ev.model };
              const last = t[t.length - 1];
              return last?.checking ? [...t.slice(0, -1), done] : [...t, done];
            });
            setMeta((m) => (m ? { ...m, left: ev.left ?? m.left } : m));
          } else if (ev.error) {
            gotAnswer = true;
            setTurns((t) => [...t, { role: "assistant", content: ev.error!, error: true }]);
          }
        }
      }
      if (!gotAnswer) setTurns((t) => [...t, { role: "assistant", content: "The connection dropped before the answer came. The question was not counted: ask it again.", error: true }]);
    } catch {
      setTurns((t) => [...t, { role: "assistant", content: "The connection dropped before the answer came. The question was not counted: ask it again.", error: true }]);
    } finally {
      setBusy(null);
    }
  }

  async function vote(i: number, v: 1 | -1) {
    const t = turns[i];
    if (!t?.id || t.vote) return;
    setTurns((all) => all.map((x, j) => (j === i ? { ...x, vote: v } : x)));
    await fetch("/api/analyst/rate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: t.id, vote: v }) }).catch(() => undefined);
  }

  return (
    <>
      {!open && (
        // phones: a round icon beside Support's, so it never covers the figures and buttons of the page under it
        <button type="button" onClick={() => setOpen(true)} aria-label="Ask Corbel" className="fixed bottom-20 right-[4.25rem] z-[60] grid h-11 w-11 place-items-center rounded-full border border-leaf/50 bg-[#0c120e] shadow-[0_10px_30px_-10px_rgba(0,0,0,0.9)] hover:border-leaf md:hidden">
          {/* eslint-disable-next-line @next/next/no-img-element -- the small red mark, static */}
          <img src="/brand/corbel-mark-red-64.png" alt="" width={20} height={20} className="h-5 w-5" />
        </button>
      )}
      {open && (
        <section aria-label="Corbel analyst" className="fixed bottom-14 right-4 z-[60] flex h-[min(76vh,760px)] w-[min(460px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[#2a2a2a] bg-[#101010] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)]">
          <header className="flex items-center gap-2 border-b border-line px-4 py-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- the small red mark, static */}
            <img src="/brand/corbel-mark-red-128.png" alt="" width={30} height={30} className="h-[30px] w-[30px]" />
            <span className="text-[15.5px] font-semibold text-text">Corbel analyst</span>
            <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">reads the chain</span>
            <span className="ml-auto flex items-center gap-1">
              {turns.length > 0 && <button type="button" onClick={() => setTurns([])} className="rounded-md px-2 py-1 text-[12px] text-muted hover:text-text">New</button>}
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="rounded-md px-2 py-1 text-[15px] text-muted hover:text-text">✕</button>
            </span>
          </header>
          {subj && (
            <div className="flex items-center gap-2 border-b border-line px-4 py-2">
              <button type="button" aria-pressed={useSubj} onClick={() => setUseSubj((u) => !u)} className={cx("rounded-md border px-2 py-0.5 font-mono text-[12px]", useSubj ? "border-leaf/60 text-text" : "border-line text-muted line-through")}>
                {subj.label}
              </button>
              <span className="text-[12px] text-muted">{useSubj ? "the analyst starts from what is open" : "not included"}</span>
            </div>
          )}
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {turns.length === 0 && (
              <div className="space-y-2">
                <p className="text-[13px] text-muted">Ask about any token, wallet, pool or transaction on Robinhood Chain. It reads the chain and Corbel&apos;s checks, then answers with the proof.</p>
                {ideas(path, !!subj).map((s) => (
                  <button key={s} type="button" onClick={() => void send(s)} className="block w-full rounded-xl border border-line px-3 py-2 text-left text-[13px] text-text hover:border-leaf/60">
                    {s}
                  </button>
                ))}
              </div>
            )}
            {turns.map((t, i) =>
              t.role === "user" ? (
                <p key={i} className="ml-8 rounded-xl bg-white/[0.05] px-3 py-2 text-[13.5px] text-text">{t.content}</p>
              ) : (
                <div key={i} className="space-y-2">
                  {t.steps && t.steps.length > 0 && <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-muted">{`Read: ${[...new Set(t.steps)].join(" · ")}`}</p>}
                  {t.error ? <p className="text-[13.5px] text-flesh">{t.content}</p> : <Answer text={t.content} />}
                  {t.checking && <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-muted"><span aria-hidden className="led mr-2 inline-block" data-tone="on" data-live="true" />A second model is checking this answer</p>}
                  {t.id && (
                    <div className="flex items-center gap-2 text-[12px] text-muted">
                      <button type="button" aria-label="Good answer" aria-pressed={t.vote === 1} disabled={!!t.vote} onClick={() => void vote(i, 1)} className={cx("rounded px-1.5 py-0.5", t.vote === 1 ? "text-leaf" : "hover:text-text")}>▲</button>
                      <button type="button" aria-label="Wrong answer" aria-pressed={t.vote === -1} disabled={!!t.vote} onClick={() => void vote(i, -1)} className={cx("rounded px-1.5 py-0.5", t.vote === -1 ? "text-flesh" : "hover:text-text")}>▼</button>
                      <span>{t.vote ? "Thanks, kept to test the analyst." : t.model ? `${t.model.includes(" + ") ? "checked by a second model" : t.model} · not advice` : "not advice"}</span>
                    </div>
                  )}
                </div>
              ),
            )}
            {busy && (
              <p className="font-mono text-[12px] text-muted">
                <span aria-hidden className="led mr-2 inline-block" data-tone="on" data-live="true" />
                {busy.length ? `Reading: ${busy.join(" · ")}` : "Thinking about what to read…"}
              </p>
            )}
            <div ref={end} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(q);
            }}
            className="border-t border-line p-3"
          >
            <div className="flex items-end gap-2 rounded-xl border border-line bg-bg px-3 py-2 focus-within:border-leaf/60">
              <label htmlFor="an-q" className="sr-only">Ask the analyst</label>
              <textarea
                id="an-q"
                value={q}
                rows={1}
                maxLength={1500}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(q);
                  }
                }}
                placeholder="Ask about a token, wallet or transaction…"
                className="analyst-input max-h-32 min-h-6 flex-1 resize-none border-0 bg-transparent text-[13.5px] text-text shadow-none outline-none ring-0 placeholder:text-muted focus:outline-none focus:ring-0 focus-visible:outline-none"
              />
              <button type="submit" disabled={!!busy || !q.trim() || meta?.open === false} className="h-8 rounded-lg bg-leaf px-3 text-[13px] font-semibold text-[#0b0b0b] disabled:opacity-40">Ask</button>
            </div>
            <p className="mt-1.5 text-[11.5px] text-muted">{meta ? (meta.open ? `${meta.left} left today${meta.signedIn ? "" : " · sign in for more"} · reads the chain, not advice` : "The analyst is not open right now.") : "Reads the chain, not advice."}</p>
          </form>
        </section>
      )}
    </>
  );
}
