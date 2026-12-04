"use client";

/**
 * The roadmap by stage: three cards switch between what runs today, what is being built and what comes after; chips
 * narrow a stage to one block. Live items carry the day they went live (from the changelog) and a link named by the
 * page it opens. The chosen stage and block live in the URL (?s=, ?b=) so a link can open the page on them.
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import type { RoadItem, RoadStage } from "@corbel/config";
import { cx } from "@corbel/ui";
import { NAV_GROUPS } from "@/components/app/AppNav";
import { RoadIcon } from "./RoadIcon";

export type StageItem = RoadItem & { on: string | null };
type Block = { id: string; label: string; tone: string };

const TONE: Record<RoadStage, string> = { live: "#4fe0ae", next: "#9b86e4", later: "#8a948f" };
const STAGES: { id: RoadStage; label: string; head: string; pitch: string }[] = [
  { id: "live", label: "Live now", head: "Working today", pitch: "Everything you can open right now, newest first, dated by the day it shipped." },
  { id: "next", label: "Building", head: "In the works", pitch: "Landing next week: the Agent Run results board, Paper hands, three live launch columns, position watch, public receipts for agents, one-transaction revoke and alerts in Telegram." },
  { id: "later", label: "Planned", head: "The queue", pitch: "Then, in order: paying for AI in $CORBEL, a weekly buyback, your own model on your own GPU and every venue indexed. Each starts once the one before it is in use." },
];

const PAGES = new Map(NAV_GROUPS.flatMap((g) => g.items.map((i) => [i.href, i.title] as const)));
const FIXED: [RegExp, string][] = [
  [/^\/docs/, "Read the docs"],
  [/^\/skill\.md/, "Read the skill"],
  [/^\/(#token|token)/, "See $CORBEL"],
  [/^\/burn/, "See the burns"],
  [/^\/rewards/, "Open Rewards"],
  [/^\/accuracy/, "See the accuracy"],
  [/^\/roadmap/, "See the roadmap"],
];
function verb(href: string) {
  for (const [re, t] of FIXED) if (re.test(href)) return t;
  const page = PAGES.get(href.split(/[?#]/)[0] ?? href);
  return page ? `Open ${page}` : "Open it";
}
const listen = (f: () => void) => {
  window.addEventListener("popstate", f);
  return () => window.removeEventListener("popstate", f);
};
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function RoadStages({ items, blocks }: { items: StageItem[]; blocks: Block[] }) {
  // the URL's choice (?s=, ?b=) until the visitor picks; empty on the server, so the first paint is the default
  const search = useSyncExternalStore(listen, () => window.location.search, () => "");
  const [picked, setPicked] = useState<{ s: RoadStage; b: string } | null>(null);
  const u = new URLSearchParams(search);
  const us = u.get("s");
  const ub = u.get("b");
  const stage: RoadStage = picked?.s ?? (us === "live" || us === "next" || us === "later" ? us : "next");
  const block = picked?.b ?? (ub && blocks.some((x) => x.id === ub) ? ub : "all");

  const pick = (s: RoadStage, b = "all") => {
    setPicked({ s, b });
    const u = new URL(window.location.href);
    u.searchParams.set("s", s);
    if (b === "all") u.searchParams.delete("b");
    else u.searchParams.set("b", b);
    window.history.replaceState(null, "", u);
  };

  const tone = new Map(blocks.map((b) => [b.id, b.tone]));
  const label = new Map(blocks.map((b) => [b.id, b.label]));
  const inStage = useMemo(() => {
    const list = items.filter((i) => i.stage === stage);
    const order = new Map(blocks.map((b, k) => [b.id, k]));
    return stage === "live"
      ? [...list].sort((a, b) => (b.on ?? "").localeCompare(a.on ?? "") || (order.get(a.block) ?? 0) - (order.get(b.block) ?? 0))
      : [...list].sort((a, b) => (order.get(a.block) ?? 0) - (order.get(b.block) ?? 0));
  }, [items, stage, blocks]);
  const shown = block === "all" ? inStage : inStage.filter((i) => i.block === block);
  const used = blocks.filter((b) => inStage.some((i) => i.block === b.id));
  const cur = STAGES.find((s) => s.id === stage)!;

  return (
    <section id="stages" aria-labelledby="h-stage" className="mt-20 scroll-mt-28">
      <div role="tablist" aria-label="Stage" className="grid grid-cols-3 gap-2 sm:gap-3">
        {STAGES.map((s) => {
          const n = items.filter((i) => i.stage === s.id).length;
          const on = s.id === stage;
          return (
            <button
              key={s.id}
              role="tab"
              aria-selected={on}
              aria-controls="stage-panel"
              onClick={() => pick(s.id)}
              style={{ ["--t" as string]: TONE[s.id] }}
              className={cx(
                "rs-tab group relative overflow-hidden rounded-2xl border p-3 text-left transition-[border-color,transform,background-color] duration-200 sm:p-5",
                on ? "border-[var(--t)] bg-[#131313]" : "border-[#242424] bg-[#0e0e0e] hover:-translate-y-0.5 hover:border-[color-mix(in_srgb,var(--t)_55%,transparent)] hover:bg-[#121212]",
              )}
            >
              <span className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.14em] text-muted sm:text-[12px]">
                <span className="flex items-center gap-2">
                  <i className={cx("h-1.5 w-1.5 rounded-full bg-[var(--t)]", s.id === "next" && "animate-pulse")} />
                  {s.label}
                </span>
                <span className={cx("hidden transition-opacity sm:inline", on ? "opacity-0" : "opacity-0 group-hover:opacity-100")} style={{ color: TONE[s.id] }}>
                  View →
                </span>
              </span>
              <span className="mt-3 block font-display text-4xl leading-none tabular-nums sm:text-6xl" style={{ color: on ? TONE[s.id] : undefined }}>
                {n}
              </span>
              <span className="mt-2 block text-[12px] text-muted sm:text-[13px]">features</span>
              <span aria-hidden className={cx("absolute inset-x-0 bottom-0 h-[2px] origin-left bg-[var(--t)] transition-transform duration-300", on ? "scale-x-100" : "scale-x-0 group-hover:scale-x-50")} />
            </button>
          );
        })}
      </div>

      <div id="stage-panel" role="tabpanel" className="mt-12">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div className="max-w-2xl">
            <h2 id="h-stage" className="font-display text-4xl tracking-tight sm:text-5xl">{cur.head}</h2>
            <p className="mt-3 text-[15px] leading-relaxed text-muted">{cur.pitch}</p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Block">
          {[{ id: "all", label: "All", tone: TONE[stage] }, ...used].map((b) => {
            const n = b.id === "all" ? inStage.length : inStage.filter((i) => i.block === b.id).length;
            const on = block === b.id;
            return (
              <button
                key={b.id}
                onClick={() => pick(stage, b.id)}
                aria-pressed={on}
                style={{ ["--t" as string]: b.tone }}
                className={cx("inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] transition-colors", on ? "border-[var(--t)] bg-[color-mix(in_srgb,var(--t)_12%,transparent)] text-text" : "border-[#2a2a2a] text-muted hover:border-[color-mix(in_srgb,var(--t)_60%,transparent)] hover:text-text")}
              >
                {b.id !== "all" && <i className="h-1.5 w-1.5 rounded-full bg-[var(--t)]" />}
                {b.label}
                <span className="font-mono text-[11.5px] tabular-nums opacity-70">{n}</span>
              </button>
            );
          })}
        </div>

        <ul className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((it) => {
            const t = tone.get(it.block) ?? TONE[stage];
            const body = (
              <>
                <span className="flex items-start justify-between gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border" style={{ color: t, borderColor: `${t}40`, background: `${t}12` }}>
                    <RoadIcon id={it.icon} className="h-5 w-5" />
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-[11.5px] text-muted">{label.get(it.block)}</span>
                    <span className="rounded-full border px-2 py-0.5 font-mono text-[11.5px]" style={{ color: TONE[it.stage], borderColor: `${TONE[it.stage]}55`, background: `${TONE[it.stage]}14` }}>
                      {it.stage === "live" ? "Live" : it.stage === "next" ? "Building" : "Planned"}
                    </span>
                  </span>
                </span>
                <span className="mt-4 block text-[16.5px] font-semibold tracking-tight text-text">{it.title}</span>
                <span className="mt-1.5 block flex-1 text-[13.5px] leading-relaxed text-muted">{it.line}</span>
                {it.stage === "live" ? (
                  <span className="mt-5 flex items-center justify-between gap-3 text-[13px]">
                    <span className="font-medium transition-transform group-hover:translate-x-0.5" style={{ color: t }}>
                      {it.href ? `${verb(it.href)} →` : ""}
                    </span>
                    <span className="font-mono text-[12px] tabular-nums text-muted">{it.on ? day(it.on) : "Day one"}</span>
                  </span>
                ) : it.stage === "next" ? (
                  <span className="mt-5 block h-1 overflow-hidden rounded-full bg-[#202020]">
                    {it.done !== undefined ? <span className="block h-full rounded-full" style={{ width: `${it.done}%`, background: "linear-gradient(90deg,#7f6bd6,#9b86e4)" }} /> : <span className="road-run block h-full w-1/3 rounded-full bg-[#9b86e4]/70" />}
                  </span>
                ) : null}
              </>
            );
            const cls = cx(
              "group flex h-full flex-col rounded-2xl border p-4 transition-[border-color,transform] duration-200",
              it.stage === "live" ? "border-[#242424] bg-[#121212] hover:-translate-y-0.5 hover:border-[var(--tone)]" : it.stage === "next" ? "border-[#2a2440] bg-[linear-gradient(160deg,#15121e,#0f0f0f)]" : "border-dashed border-[#2b2b2b]",
            );
            return (
              <li key={`${it.block}-${it.title}`} style={{ ["--tone" as string]: t }}>
                {it.href && it.stage === "live" ? (
                  <a href={it.href} className={cls}>
                    {body}
                  </a>
                ) : (
                  <div className={cls}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
