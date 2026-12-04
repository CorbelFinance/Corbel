"use client";

/**
 * AI & GPUs · model bake-off. One prompt, up to four models, the answers next to
 * each other with the time to the first word, the whole time and what each one cost. Every run is a normal chat
 * message through /api/chat: free models count against the day's messages, paid ones are charged to Credits exactly
 * as in Chat (the cost shown is what /api/chat reports it charged). Models run one after another so a slow one never
 * hides a fast one's time.
 */
import { useEffect, useState } from "react";

type M = { id: string; name: string; maker: string; free?: boolean; pin: number; pout: number };
type Saved = { at: number; prompt: string; res: Res[] };
const STORE = "corbel.bakeoffs";
/** Past runs live in this browser only (the outputs are the visitor's, nothing is sent anywhere); 20 kept. */
const loadSaved = (): Saved[] => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]") as Saved[];
  } catch {
    return [];
  }
};
type Res = { model: string; text: string; first: number | null; ms: number | null; cost: number | null; err: string | null; running: boolean };

/** A price per million tokens, short: $0.11, $5.75, $57.5. */
const usd = (v: number) => `$${v >= 10 ? Number(v.toFixed(1)) : v >= 1 ? Number(v.toFixed(2)) : Number(v.toPrecision(2))}`;

const PRESETS = [
  "In three sentences: what is impermanent loss, and when does a liquidity provider come out ahead anyway?",
  "Write a TypeScript function that returns the median of an array of numbers, with a short test.",
  "A token's creator holds 40% of the supply and the liquidity is not locked. List the three biggest risks for a buyer.",
];

export function BakeOff() {
  const [models, setModels] = useState<M[]>([]);
  const [pick, setPick] = useState<string[]>([]);
  const [prompt, setPrompt] = useState(PRESETS[0]!);
  const [res, setRes] = useState<Res[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => setSaved(loadSaved()), []);

  useEffect(() => {
    void fetch("/api/chat", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ models?: M[] }>)
      .then((j) => {
        const ms = j.models ?? [];
        setModels(ms);
        setPick(ms.filter((m) => m.free).slice(0, 2).map((m) => m.id));
      })
      .catch(() => undefined);
  }, []);

  const toggle = (id: string) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 4 ? p : [...p, id]));

  async function runOne(model: string, i: number) {
    const t0 = performance.now();
    const set = (u: Partial<Res>) => setRes((rs) => rs.map((r, k) => (k === i ? { ...r, ...u } : r)));
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }] }) });
      if (!r.ok || !r.body) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        return set({ err: j.error ?? `The model did not answer (${r.status}).`, running: false, ms: Math.round(performance.now() - t0) });
      }
      const rd = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "", text = "", first: number | null = null;
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let k;
        while ((k = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, k).replace(/^data: /, "");
          buf = buf.slice(k + 2);
          let o: { t?: string; done?: boolean; charged?: number; error?: string };
          try {
            o = JSON.parse(line);
          } catch {
            continue;
          }
          if (o.t) {
            if (first === null) first = Math.round(performance.now() - t0);
            text += o.t;
            set({ text, first });
          }
          if (o.error) set({ err: o.error });
          if (o.done) set({ cost: o.charged ?? 0 });
        }
      }
      set({ running: false, ms: Math.round(performance.now() - t0) });
    } catch (e) {
      set({ err: (e as Error).message, running: false });
    }
  }

  async function run() {
    if (!pick.length || !prompt.trim() || busy) return;
    setBusy(true);
    setRes(pick.map((model) => ({ model, text: "", first: null, ms: null, cost: null, err: null, running: true })));
    for (let i = 0; i < pick.length; i++) await runOne(pick[i]!, i);
    setBusy(false);
    // keep the finished run (the latest state of every answer) for later
    setRes((rs) => {
      const next = [{ at: Date.now(), prompt, res: rs }, ...loadSaved()].slice(0, 20);
      try {
        localStorage.setItem(STORE, JSON.stringify(next));
      } catch {
        // a full or blocked store only loses the history
      }
      setSaved(next);
      return rs;
    });
  }

  const name = (id: string) => models.find((m) => m.id === id)?.name ?? id;
  return (
    <section className="mt-8 border-t border-line pt-6" aria-label="Model bake-off">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div>
          <p className="font-mono text-[12px] uppercase tracking-[0.14em] text-[#ff9a5c]">Bake-off</p>
          <h2 className="mt-2 text-[clamp(1.6rem,2.4vw,2.2rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-text">One prompt. Up to four models. Side by side.</h2>
          <p className="mt-3 text-[13px] leading-relaxed text-muted">Each answer shows the time to its first word, the whole time and what it cost. Paid models are charged to Credits as in Chat; free ones count as one of today&apos;s messages.</p>
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={models.length ? `Find among ${models.length} models` : "Reading the models…"} aria-label="Find a model" className="mt-4 h-10 w-full border border-line bg-transparent px-3 text-[13px] text-text outline-none focus:border-[#ff9a5c]" />
          {(() => {
            const q = find.trim().toLowerCase();
            const hits = models.filter((m) => !q || m.name.toLowerCase().includes(q) || (m.maker ?? "").toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
            // picked ones first, so a choice never drops out of sight
            const list = [...hits.filter((m) => pick.includes(m.id)), ...hits.filter((m) => !pick.includes(m.id))];
            const shown = all || q ? list.slice(0, 60) : list.slice(0, 10);
            return (
              <div role="group" aria-label="Models, up to four" className="mt-2 border-y border-line py-1">
                {shown.map((m) => {
                  const on = pick.includes(m.id);
                  return (
                    <button key={m.id} type="button" aria-pressed={on} disabled={busy || (!on && pick.length >= 4)} onClick={() => toggle(m.id)} className="flex w-full items-baseline gap-3 py-1.5 text-left text-[13px] disabled:opacity-40">
                      <span aria-hidden className={`inline-block h-3 w-3 shrink-0 border ${on ? "border-[#ff9a5c] bg-[#ff9a5c]" : "border-line"}`} />
                      <span className="min-w-0 flex-1 truncate text-text">{m.name}</span>
                      <span className="font-mono text-[12px] text-muted">{m.free ? "free for holders" : `${usd(m.pin)} in · ${usd(m.pout)} out`}</span>
                    </button>
                  );
                })}
                {!shown.length && <p className="py-2 font-mono text-[12px] text-muted">{models.length ? "No model by that name." : "Reading the models…"}</p>}
                {!q && list.length > 10 && (
                  <button type="button" onClick={() => setAll(!all)} className="py-1.5 text-[12.5px] text-[#ff9a5c] hover:underline">
                    {all ? "Show fewer" : `Show more (${list.length} in all; type to find one)`}
                  </button>
                )}
              </div>
            );
          })()}
          <p className="mt-1 font-mono text-[11.5px] text-muted">{`${pick.length} of 4 picked · prices per 1M tokens`}</p>
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
            {PRESETS.map((p, i) => (
              <button key={i} type="button" onClick={() => setPrompt(p)} className="text-muted underline-offset-4 hover:text-text hover:underline">
                {["Explain", "Code", "Judge a risk"][i]}
              </button>
            ))}
          </div>
          <textarea aria-label="Prompt" value={prompt} onChange={(e) => setPrompt(e.target.value.slice(0, 2000))} rows={3} className="mt-2 w-full resize-y border border-line bg-transparent p-3 text-[14px] text-text outline-none focus:border-[#ff9a5c]" />
          <button type="button" onClick={() => void run()} disabled={busy || !pick.length} className="mt-3 bg-[#ff9a5c] px-5 py-2 text-[14px] font-semibold text-[#1a0d06] disabled:opacity-40">
            {busy ? "Running…" : `Run ${pick.length || ""} model${pick.length === 1 ? "" : "s"}`}
          </button>
          {res.length > 0 && (
            <div className="mt-5 grid gap-px bg-line" style={{ gridTemplateColumns: `repeat(${Math.min(res.length, 2)}, minmax(0, 1fr))` }}>
              {res.map((r) => (
                <article key={r.model} className="min-w-0 bg-bg p-4">
                  <header className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="truncate text-[14px] font-semibold text-text">{name(r.model)}</h3>
                    <span className="font-mono text-[12px] text-muted">
                      {[r.first !== null ? `first word ${(r.first / 1000).toFixed(1)} s` : null, r.ms !== null ? `done ${(r.ms / 1000).toFixed(1)} s` : r.running ? "running…" : null, r.cost !== null ? (r.cost > 0 ? `$${r.cost.toFixed(4)}` : "$0") : null].filter(Boolean).join(" · ")}
                    </span>
                  </header>
                  {r.err && <p className="mt-2 text-[13px] text-[#ff5a6a]">{r.err}</p>}
                  <p className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-[13px] leading-relaxed text-[#e6e9ee]">{r.text || (r.running ? "…" : "")}</p>
                </article>
              ))}
            </div>
          )}
          {saved.length > 0 && (
            <details className="mt-5 border-t border-line pt-3">
              <summary className="cursor-pointer font-mono text-[12px] uppercase tracking-[0.12em] text-muted hover:text-text">{`Past runs in this browser (${saved.length})`}</summary>
              <ul className="mt-2 divide-y divide-line">
                {saved.map((x) => (
                  <li key={x.at}>
                    <button type="button" onClick={() => (setPrompt(x.prompt), setRes(x.res))} className="flex w-full items-baseline gap-3 py-2 text-left text-[13px] hover:text-text">
                      <span className="font-mono text-[12px] text-muted">{new Date(x.at).toISOString().slice(5, 16).replace("T", " ")}</span>
                      <span className="min-w-0 flex-1 truncate text-[#d8dde4]">{x.prompt}</span>
                      <span className="font-mono text-[12px] text-muted">{`${x.res.length} models`}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}
