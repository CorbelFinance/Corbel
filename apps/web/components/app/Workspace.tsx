"use client";

/**
 * A tool as a workspace: up to four zones (a list on the left, the instrument in the centre, the action on the right,
 * a feed underneath). The bar on top hides or shows each panel and swaps the side columns; the layout is kept per tool
 * in this browser, so a tool opens the way it was left. Phones stack the zones in order: centre, right, left, bottom.
 */
import { useEffect, useState, type ReactNode } from "react";
import { cx } from "@corbel/ui";

export type Pane = { id: string; title: string; zone: "left" | "center" | "right" | "bottom"; node: ReactNode };
type Layout = { hidden: string[]; swap: boolean };
const EMPTY: Layout = { hidden: [], swap: false };

function load(key: string): Layout {
  try {
    const j = JSON.parse(localStorage.getItem(`corbel.ws.${key}`) ?? "null") as Layout | null;
    return j && Array.isArray(j.hidden) ? { hidden: j.hidden.filter((x) => typeof x === "string"), swap: !!j.swap } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function Workspace({ id, panes }: { id: string; panes: Pane[] }) {
  const [lay, setLay] = useState<Layout>(EMPTY);
  useEffect(() => {
    const l = load(id);
    void Promise.resolve().then(() => setLay(l));
  }, [id]);
  const keep = (l: Layout) => {
    setLay(l);
    try {
      localStorage.setItem(`corbel.ws.${id}`, JSON.stringify(l));
    } catch {
      /* private window: the layout lasts this visit only */
    }
  };
  // a link to #pane-<id> (the menu on a network page) shows that panel if it was hidden, scrolls to it and marks it
  const [hit, setHit] = useState<string | null>(null);
  useEffect(() => {
    const go = () => {
      const m = location.hash.match(/^#pane-([a-z0-9-]+)$/);
      const p = m && panes.find((x) => x.id === m[1]);
      if (!p) return;
      setLay((l) => (l.hidden.includes(p.id) ? { ...l, hidden: l.hidden.filter((x) => x !== p.id) } : l));
      setHit(p.id);
      requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`pane-${p.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })));
      setTimeout(() => setHit((h) => (h === p.id ? null : h)), 1600);
    };
    const t = setTimeout(go, 400);
    window.addEventListener("hashchange", go);
    return () => {
      clearTimeout(t);
      window.removeEventListener("hashchange", go);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pane ids are fixed per tool
  }, [id]);
  const box = (p: Pane) => (
    <div key={p.id} id={`pane-${p.id}`} className={cx("scroll-mt-20 rounded-2xl transition-shadow duration-500", hit === p.id && "shadow-[0_0_0_2px_var(--pane-hit,#6fe7a8)]")}>
      {p.node}
    </div>
  );
  const shown = (p: Pane) => p.zone === "center" || !lay.hidden.includes(p.id);
  const zone = (z: Pane["zone"]) => panes.filter((p) => p.zone === z && shown(p));
  const left = zone(lay.swap ? "right" : "left"), right = zone(lay.swap ? "left" : "right"), center = zone("center"), bottom = zone("bottom");
  const cols = [left.length ? "260px" : null, "minmax(0,1fr)", right.length ? "330px" : null].filter(Boolean).join("_");
  const optional = panes.filter((p) => p.zone !== "center");

  return (
    <div className="space-y-3">
      <div role="toolbar" aria-label="Workspace layout" className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">Panels</span>
        {optional.map((p) => {
          const on = !lay.hidden.includes(p.id);
          return (
            <button key={p.id} type="button" aria-pressed={on} onClick={() => keep({ ...lay, hidden: on ? [...lay.hidden, p.id] : lay.hidden.filter((x) => x !== p.id) })} className={cx("rounded-md border px-2.5 py-1 text-[12.5px]", on ? "border-leaf/60 text-text" : "border-line text-muted hover:text-text")}>
              {p.title}
            </button>
          );
        })}
        <button type="button" onClick={() => keep({ ...lay, swap: !lay.swap })} className="rounded-md border border-line px-2.5 py-1 text-[12.5px] text-muted hover:text-text" title="Swap the left and right columns">
          ⇄ Swap sides
        </button>
        {(lay.hidden.length > 0 || lay.swap) && (
          <button type="button" onClick={() => keep(EMPTY)} className="rounded-md px-2 py-1 text-[12.5px] text-muted underline-offset-2 hover:text-text hover:underline">
            Reset
          </button>
        )}
      </div>
      <div className="grid gap-3 xl:[grid-template-columns:var(--ws-cols)]" style={{ ["--ws-cols" as string]: cols.replaceAll("_", " ") }}>
        {left.length > 0 && <div className="order-3 grid content-start gap-3 xl:order-1">{left.map(box)}</div>}
        <div className="order-1 grid min-w-0 content-start gap-3 xl:order-2">
          {center.map(box)}
          {bottom.map(box)}
        </div>
        {right.length > 0 && <div className="order-2 grid content-start gap-3 xl:order-3">{right.map(box)}</div>}
      </div>
    </div>
  );
}
