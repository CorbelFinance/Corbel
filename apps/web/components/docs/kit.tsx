/**
 * Docs kit, calm edition. Plain section heads, tables
 * on hairlines, numbered steps in small circles, one quiet note box. No section numbers, codes, corner marks or
 * decorative rows: the words and the pictures carry the page. Renders on the server except the copy button.
 */
import type { ReactNode } from "react";
import { cx } from "@corbel/ui";
import { CopyButton } from "./CopyButton";

/** A section: a plain heading and its content. `id` feeds the right-hand index; `n` is kept for old callers. */
export function Sec({ id, title, children }: { id: string; n?: string; title: string; children: ReactNode }) {
  return (
    <section className="mt-14 first:mt-10">
      <h2 id={id} data-doc-h2="" data-title={title} className="scroll-mt-48 text-[1.5rem] font-semibold leading-snug tracking-tight text-text">
        {title}
      </h2>
      <div className="docs-prose mt-4">{children}</div>
    </section>
  );
}

export function P({ children }: { children: ReactNode }) {
  return <p className="mt-4 max-w-[46rem] text-[1.0625rem] leading-[1.75] text-muted first:mt-0 [&_b]:font-medium [&_b]:text-text [&_code]:rounded [&_code]:bg-surface [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.8125rem] [&_code]:text-text">{children}</p>;
}

/** Numbered steps with a bold lead: "Lead. The rest of the sentence." */
export function Steps({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  return (
    <ol className="mt-5 space-y-4">
      {items.map(([k, v], i) => (
        <li key={k} className="flex gap-4">
          <span aria-hidden className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border border-line text-[13px] text-muted">
            {i + 1}
          </span>
          <span className="text-[1.0625rem] leading-[1.7] text-muted">
            <b className="font-semibold text-text">{k}.</b> {v}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A plain table on hairlines. `code` and `title` are kept for old callers and not shown. */
export function DTable({ cols, rows, foot, mono = [] }: { code?: string; title?: string; cols: readonly string[]; rows: readonly (readonly ReactNode[])[]; foot?: ReactNode; mono?: readonly number[] }) {
  return (
    <div className="mt-5 overflow-x-auto">
      <table className="w-full min-w-[30rem] border-collapse text-left text-[0.9375rem]">
        <thead>
          <tr className="border-b border-line">
            {cols.map((c) => (
              <th key={c} scope="col" className="whitespace-nowrap py-2.5 pr-6 text-[13px] font-normal text-muted">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line/70 align-top">
              {r.map((c, j) => (
                <td key={j} className={cx("py-3 pr-6", j === 0 ? "text-text" : "text-muted", mono.includes(j) && "font-mono text-[0.8125rem]")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {foot && <p className="mt-2 text-[13px] text-muted">{foot}</p>}
    </div>
  );
}

const TONE = {
  note: "border-line bg-surface/50",
  risk: "border-flesh/40 bg-flesh/[0.04]",
  not: "border-line bg-surface/30",
} as const;

/** One quiet box for a note or a risk. A title, when given, leads the sentence in bold. */
export function Callout({ tone = "note", title, children }: { tone?: keyof typeof TONE; title?: string; children: ReactNode }) {
  const lead = title && title === title.toUpperCase() ? title.charAt(0) + title.slice(1).toLowerCase() : title;
  return (
    <aside className={cx("mt-5 rounded-xl border px-5 py-4 text-[0.9875rem] leading-[1.7] text-text [&_code]:font-mono [&_code]:text-[0.8125rem]", TONE[tone])}>
      {lead && <b className={cx("font-semibold", tone === "risk" ? "text-flesh" : "text-text")}>{lead}. </b>}
      {children}
    </aside>
  );
}

/** Code in a plain panel with a copy button. */
export function Code({ title, text, lang }: { code?: string; title: string; text: string; lang?: string }) {
  return (
    <div className="mt-5 overflow-hidden rounded-xl border border-line bg-surface/40">
      <div className="flex items-center justify-between border-b border-line px-4 py-2 text-[13px] text-muted">
        <span>{lang ? `${title} · ${lang}` : title}</span>
        <CopyButton text={text} />
      </div>
      <pre tabIndex={0} aria-label="Code" className="overflow-x-auto p-4 font-mono text-[0.8125rem] leading-[1.7] text-text">
        <code>{text}</code>
      </pre>
    </div>
  );
}

/** Key / value rows for short facts. */
export function Facts({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="mt-6 divide-y divide-line border-y border-line">
      {rows.map(([k, v]) => (
        <div key={k} className="grid gap-1 py-3 sm:grid-cols-[8rem_1fr] sm:gap-6">
          <dt className="text-[14px] text-muted">{k}</dt>
          <dd className="text-text">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Links to related pages: title and one line. `code` is kept for old callers and not shown. */
export function Next({ items }: { items: readonly { href: string; code?: string; title: string; text: string }[] }) {
  return (
    <ul className="mt-5 grid gap-3 sm:grid-cols-2">
      {items.map((x) => (
        <li key={x.href}>
          <a href={x.href} className="group block h-full rounded-xl border border-line p-4 transition-colors hover:border-leaf/50">
            <span className="flex items-center justify-between font-semibold text-text">
              {x.title}
              <span aria-hidden className="text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-leaf">
                →
              </span>
            </span>
            <span className="mt-1 block text-[14px] leading-relaxed text-muted">{x.text}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** A screenshot of the app in its browser frame, with a caption. Lazy and sized. */
export function Shot({ src, alt, caption, w = 1600, h = 900 }: { src: string; alt: string; caption?: string; w?: number; h?: number }) {
  return (
    <figure className="mt-6">
      {/* eslint-disable-next-line @next/next/no-img-element -- static screenshots served as they are */}
      <img src={src} alt={alt} width={w} height={h} loading="lazy" decoding="async" className="h-auto w-full rounded-xl border border-line" />
      {caption && <figcaption className="mt-2 text-[13px] text-muted">{caption}</figcaption>}
    </figure>
  );
}

/** A plain list for short lines. */
export function Dots({ items }: { items: readonly string[] }) {
  return (
    <ul className="mt-4 list-disc space-y-2 pl-5 text-[1.0625rem] leading-[1.7] text-muted marker:text-line">
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}

/** Numbered how-to steps, one sentence each; the words before the first colon or comma lead in bold. */
export function HowTo({ items }: { items: readonly string[] }) {
  return (
    <ol className="mt-5 space-y-4">
      {items.map((x, i) => {
        const m = /^(.{3,60}?[.:])\s(.*)$/.exec(x);
        return (
          <li key={x} className="flex gap-4">
            <span aria-hidden className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border border-line text-[13px] text-muted">
              {i + 1}
            </span>
            <span className="text-[1.0625rem] leading-[1.7] text-muted">
              {m ? (
                <>
                  <b className="font-semibold text-text">{m[1]}</b> {m[2]}
                </>
              ) : (
                <span className="text-text">{x}</span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
