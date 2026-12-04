"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * "What can go wrong (3)" in the trust line of every tool. It replaces the risk block that used to sit under each tool
 *: a small pill that opens the full list in a side panel; Escape or a click outside closes it.
 */
export function Risks({ items, small }: { items: string[]; small?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", esc);
      document.body.style.overflow = prev;
    };
  }, [open]);
  return (
    <>
      <button type="button" className={small ? "v2-risk-btn small" : "v2-risk-btn"} onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span aria-hidden className="v2-risk-ico">!</span>
        What can go wrong
        <span className="v2-risk-n">{items.length}</span>
      </button>
      {open &&
        createPortal(
        <div className="v2-drawer-back" onMouseDown={() => setOpen(false)}>
          <aside role="dialog" aria-modal="true" aria-label="What can go wrong" className="v2-drawer" onMouseDown={(e) => e.stopPropagation()}>
            <div className="v2-drawer-head">
              <span aria-hidden className="v2-drawer-ico">!</span>
              <div className="min-w-0 flex-1">
                <h2>What can go wrong</h2>
                <p className="v2-drawer-sub">{`${items.length} ${items.length === 1 ? "thing" : "things"} to read before you sign anything.`}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close">
                ×
              </button>
            </div>
            <ol className="v2-risk-list">
              {items.map((r, i) => (
                <li key={r} style={{ animationDelay: `${80 + i * 60}ms` }}>
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  <p>{r}</p>
                </li>
              ))}
            </ol>
            <div className="v2-drawer-foot">
              <a href="/docs/risks" className="v2-link">
                All risks, in the docs →
              </a>
              <span>
                <kbd>Esc</kbd> closes
              </span>
            </div>
          </aside>
        </div>,
          document.body,
        )}
    </>
  );
}
