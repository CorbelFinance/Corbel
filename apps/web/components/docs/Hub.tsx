/**
 * The docs home (one card per area), the use cases board and a single use case page. All three share the docs bar
 * and the area tabs, so the docs read as one place.
 */
import type { ReactNode } from "react";
import { NavIcon } from "../app/NavIcon";
import { AREAS, CAT_TONE, toneOf } from "./areas";
import { DOCS } from "./pages";
import { DocsTabs } from "./Tabs";
import { DTable, Facts, HowTo, Next, Sec, Shot } from "./kit";
import { TOOL_PARTS } from "./toolGuide";
import { USE_CASES, type UseCase } from "./useCases";
import { UseCaseBoard } from "./UseCaseBoard";
import SHOTS from "./toolShots.json";
import { fillSpans } from "./grid";

const size = (slug: string) => (SHOTS as unknown as Record<string, [number, number]>)[`${slug}.webp`] ?? [1600, 900];
const TOOL = new Map(TOOL_PARTS.flatMap((p) => p.tools.map((t) => [t.slug, t] as const)));

function Frame({ crumbs, active, children }: { crumbs: { label: string; href?: string }[]; active: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-page px-4 pt-16 sm:px-6 lg:px-10 xl:px-14">
      <div className="sticky top-16 z-30 -mx-4 border-b border-line bg-bg/95 px-4 md:bg-bg/85 md:backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10 xl:-mx-14 xl:px-14">
        <div className="flex h-12 items-center gap-4">
          <p className="hidden min-w-0 items-center gap-2 truncate font-mono text-[12px] uppercase tracking-[0.1em] text-muted md:flex">
            {crumbs.map((c, i) => (
              <span key={c.label} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden>/</span>}
                {c.href ? (
                  <a href={c.href} className="text-text transition-colors hover:text-leaf">
                    {c.label}
                  </a>
                ) : (
                  <span className="truncate text-leaf">{c.label}</span>
                )}
              </span>
            ))}
          </p>
          <div className="flex-1" />
          <a href="/app" className="hidden font-mono text-[12px] uppercase tracking-[0.1em] text-leaf transition-colors hover:text-text sm:block">
            Open app →
          </a>
        </div>
        <DocsTabs active={active} />
      </div>
      <div className="pb-24">{children}</div>
    </div>
  );
}

/** A use case as a card: the tool's screen cropped at the top, the area, the title and one line. */
export function UseCaseCard({ u, span = "" }: { u: UseCase; span?: string }) {
  return (
    <a href={`/guides/${u.slug}`} className={`group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface/40 transition-colors hover:border-leaf/50 ${span}`}>
      <span className="relative block h-48 overflow-hidden border-b border-line bg-[#0c0c0c]">
        {/* eslint-disable-next-line @next/next/no-img-element -- static screenshot, cropped by CSS */}
        <img src={`/docs/tools/${u.shot}.webp`} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover object-left-top opacity-90 transition-transform duration-500 group-hover:scale-[1.03]" />
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-bg/90 to-transparent" />
      </span>
      <span className="flex flex-1 flex-col p-5">
        <span className="text-[13px]" style={{ color: CAT_TONE[u.cat] }}>{u.cat}</span>
        <span className="mt-2 text-[1.125rem] font-semibold leading-snug text-text">{u.title}</span>
        <span className="mt-2 text-[0.9375rem] leading-relaxed text-muted">{u.line}</span>
      </span>
    </a>
  );
}

export function DocsHub() {
  const count = (groups: readonly string[]) => DOCS.filter((d) => groups.includes(d.group)).length;
  return (
    <Frame crumbs={[{ label: "Docs" }]} active="overview">
      <header className="pt-14">
        <p className="text-[13px] text-leaf">Docs</p>
        <h1 className="mt-4 text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">Everything Corbel does, by area</h1>
        <p className="mt-5 max-w-[42rem] text-lg leading-relaxed text-muted">Every tool has its own page: a picture of it, when to use it, how to use it step by step and what each number on its screen means.</p>
        <div className="mt-7 flex flex-wrap gap-2">
          {[
            { href: "/docs/the-screen", label: "The screen, numbered" },
            { href: "/docs/quickstart", label: "Check your first token" },
            { href: "/guides", label: "Guides, step by step" },
          ].map((x) => (
            <a key={x.href} href={x.href} className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2 text-[14px] text-text transition-colors hover:border-leaf/60">
              {x.label}
              <span aria-hidden className="text-leaf">→</span>
            </a>
          ))}
        </div>
      </header>

      <section aria-label="Areas" className="mt-12 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {AREAS.map((a) => (
          <a key={a.id} href={a.id === "overview" ? "/docs/overview" : a.first} style={{ ["--tone" as string]: toneOf(a.icon) }} className="group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-surface/40 p-6 transition-colors hover:border-[color:var(--tone)]">
            {/* the layer's own colour: a thin top rule, the icon tile and a faint wash, as in the app menu */}
            <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-[color:var(--tone)] opacity-70" />
            <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-[color:var(--tone)] opacity-[0.07] blur-2xl" />
            <span className="grid h-11 w-11 place-items-center rounded-xl border border-line bg-bg text-[color:var(--tone)]">
              <NavIcon id={a.icon} className="h-5 w-5" />
            </span>
            <span className="mt-5 text-xl font-semibold text-text">{a.name}</span>
            <span className="mt-2 flex-1 text-[0.9375rem] leading-relaxed text-muted">{a.desc}</span>
            <span className="mt-4 font-mono text-[12px] text-muted">{`${count(a.groups)} pages`}</span>
          </a>
        ))}
      </section>

      <section aria-label="Guides" className="mt-20">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">Guides</h2>
          <a href="/guides" className="font-mono text-[12px] uppercase tracking-[0.1em] text-leaf hover:text-text">
            {`All ${USE_CASES.length} →`}
          </a>
        </div>
        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          {["check-before-you-buy", "sell-a-big-bag", "clean-up-approvals"].map((s) => {
            const u = USE_CASES.find((x) => x.slug === s);
            return u ? <UseCaseCard key={s} u={u} /> : null;
          })}
        </div>
      </section>
    </Frame>
  );
}

export function UseCasesIndex() {
  return (
    <Frame crumbs={[{ label: "Docs", href: "/docs" }, { label: "Guides" }]} active="guides">
      <header className="mx-auto max-w-[44rem] pt-16 text-center">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Guides</h1>
        <p className="mt-4 text-lg leading-relaxed text-muted">Step-by-step walkthroughs for the things people do with Corbel, each one built from the tools that do it.</p>
      </header>
      <UseCaseBoard />
    </Frame>
  );
}

export function UseCasePage({ u }: { u: UseCase }) {
  const [w, h] = size(u.shot);
  const more = USE_CASES.filter((x) => x.cat === u.cat && x.slug !== u.slug).slice(0, 3);
  return (
    <Frame crumbs={[{ label: "Docs", href: "/docs" }, { label: "Guides", href: "/guides" }, { label: u.title }]} active="guides">
      <article className="mx-auto max-w-[52rem] pt-14">
        <p className="text-[13px] text-muted">
          <span className="text-leaf">Guides</span> · <span style={{ color: CAT_TONE[u.cat] }}>{u.cat}</span>
        </p>
        <h1 className="mt-4 text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">{u.title}</h1>
        <p className="mt-5 text-lg leading-relaxed text-muted">{u.line}</p>
        <Facts rows={[["For", u.who], ["Goal", u.goal], ["Time", u.time]]} />
        <Shot src={`/docs/tools/${u.shot}.webp`} alt={`${TOOL.get(u.shot)?.name ?? "The tool"} in the Corbel app`} caption={`${TOOL.get(u.shot)?.name ?? ""}, at corbel.finance${TOOL.get(u.shot)?.path ?? ""}`} w={w} h={h} />
        <Sec id="steps" n="01" title="Steps">
          <HowTo items={u.steps} />
        </Sec>
        <Sec id="read" n="02" title={u.table.title.charAt(0) + u.table.title.slice(1).toLowerCase()}>
          <DTable code="U-01" title={u.table.title} cols={u.table.cols} rows={u.table.rows} />
        </Sec>
        <Sec id="tools" n="03" title="Tools you will use">
          <Next
            items={u.tools
              .map((s) => TOOL.get(s))
              .filter((t): t is NonNullable<typeof t> => !!t)
              .map((t) => ({ href: `/docs/${t.slug}`, code: t.path.replace("/app/", ""), title: t.name, text: (t.lede.split(". ")[0] ?? t.lede).replace(/\.$/, "") + "." }))}
          />
        </Sec>
        {more.length > 0 && (
          <section className="mt-20">
            <h2 className="text-2xl font-semibold tracking-tight">{`More in ${u.cat}`}</h2>
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {more.map((x, i) => (
                <UseCaseCard key={x.slug} u={x} span={fillSpans(more.length)[i]} />
              ))}
            </div>
          </section>
        )}
      </article>
    </Frame>
  );
}
