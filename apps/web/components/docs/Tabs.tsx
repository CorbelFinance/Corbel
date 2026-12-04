/**
 * The docs tabs: one per area, then Use cases. Sits under the docs bar on every docs page, the docs home and the
 * use cases, so the reader always sees the whole map and where they are.
 */
import { cx } from "@corbel/ui";
import { NavIcon } from "../app/NavIcon";
import { AREAS, toneOf } from "./areas";

export function DocsTabs({ active }: { active: string }) {
  return (
    <nav aria-label="Docs areas" className="-mx-1 flex items-center gap-1 overflow-x-auto pb-3 pt-1 [scrollbar-width:none]">
      {AREAS.map((a) => {
        const on = a.id === active;
        return (
          <a
            key={a.id}
            href={a.id === "overview" ? "/docs" : a.first}
            aria-current={on ? "page" : undefined}
            className={cx("flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-[14px] transition-colors", on ? "bg-surface text-text ring-1 ring-line" : "text-muted hover:text-text")}
          >
            <NavIcon id={a.icon} className="h-4 w-4" style={{ color: toneOf(a.icon) }} />
            {a.name}
          </a>
        );
      })}
      <span aria-hidden className="mx-2 h-5 w-px shrink-0 bg-line" />
      <a
        href="/guides"
        aria-current={active === "guides" ? "page" : undefined}
        className={cx("flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-[14px] transition-colors", active === "guides" ? "bg-surface text-text ring-1 ring-line" : "text-muted hover:text-text")}
      >
        <span aria-hidden className={cx("font-mono text-[12px]", active === "guides" ? "text-leaf" : "text-muted")}>
          ▸
        </span>
        Guides
      </a>
    </nav>
  );
}
