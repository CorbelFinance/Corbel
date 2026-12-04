import { cx } from "@corbel/ui";
import { DOCS, GROUPS, type Doc } from "./pages";
import { Toc } from "./Chrome";
import { areaOfGroup, toneOf } from "./areas";

/** The pages of one area in sidebar order: numbers run 01, 02, 03 inside the area. */
const areaDocs = (slug: string) => {
  const area = areaOfGroup(DOCS.find((d) => d.slug === slug)?.group ?? "Start");
  return GROUPS.filter((g) => area.groups.includes(g)).flatMap((g) => DOCS.filter((d) => d.group === g));
};
const num = (n: number) => String(n).padStart(2, "0");
import { DocsTabs } from "./Tabs";
import { Providers } from "@/components/compute/Providers";

/** Where each page's subject runs live in the app. Pages without one show no card. */
const TRY: Record<string, { href: string; label: string; text: string }> = {
  overview: { href: "/app", label: "Open the app", text: "Every tool in one place." },
  quickstart: { href: "/app/trust/check", label: "Check a token", text: "Paste an address and watch seven checks run." },
  trust: { href: "/app/trust/check", label: "Run a check", text: "Try the report on any token." },
  radar: { href: "/app/trust/radar", label: "Open the radar", text: "New pools, newest first." },
  trade: { href: "/app/trade/quote", label: "Get a quote", text: "Every route, simulated now." },
  mandate: { href: "/app/agents/break", label: "Break the mandate", text: "Pick an attack and see which rule stops it." },
  api: { href: "/app/trust/api", label: "Open the API tab", text: "The same reads, in the app." },
};


function Sidebar({ slug }: { slug: string }) {
  // only the current area: its own groups, not every docs page at once
  const area = areaOfGroup(DOCS.find((d) => d.slug === slug)?.group ?? "Start");
  return (
    <nav aria-label="Docs" className="text-sm">
      {GROUPS.filter((g) => area.groups.includes(g)).map((g) => (
        <div key={g} className="mb-7">
          <p className="mb-1.5 px-3 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">{g}</p>
          <ul>
            {DOCS.filter((d) => d.group === g).map((d) => {
              const on = d.slug === slug;
              return (
                <li key={d.slug}>
                  <a
                    href={`/docs/${d.slug}`}
                    aria-current={on ? "page" : undefined}
                    className={cx(
                      "relative flex items-center gap-3 px-3 py-2 transition-colors",
                      on ? "bg-gradient-to-r from-rind/30 to-transparent text-text" : "text-muted hover:text-text",
                    )}
                  >
                    {on && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-leaf shadow-[0_0_8px_var(--leaf)]" />}
                    <span className="truncate">{d.title}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function DocsShell({ doc }: { doc: Doc }) {
  const list = areaDocs(doc.slug);
  const i = list.findIndex((d) => d.slug === doc.slug);
  const prev = list[i - 1];
  const next = list[i + 1];
  const here = num(i + 1);
  const t = TRY[doc.slug] ?? doc.open;
  return (
    <div className="mx-auto max-w-page px-4 pt-16 sm:px-6 lg:px-10 xl:px-14">
      {/* docs bar: where you are, the app */}
      <div className="sticky top-16 z-30 -mx-4 border-b border-line bg-bg/95 px-4 md:bg-bg/85 md:backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10 xl:-mx-14 xl:px-14">
        <div className="flex h-12 items-center gap-4">
          <p className="hidden min-w-0 items-center gap-2 truncate font-mono text-[12px] uppercase tracking-[0.1em] text-muted md:flex">
            <a href="/docs" className="text-text transition-colors hover:text-leaf">
              Docs
            </a>
            <span aria-hidden>/</span>
            <span>{doc.group}</span>
            <span aria-hidden>/</span>
            <span className="truncate text-leaf">{doc.title}</span>
          </p>
          <div className="flex-1" />
          <a href="/app" className="hidden font-mono text-[12px] uppercase tracking-[0.1em] text-leaf transition-colors hover:text-text sm:block">
            Open app →
          </a>
        </div>
        <DocsTabs active={areaOfGroup(doc.group).id} />
      </div>

      <div className="grid gap-x-12 lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)_13rem]">
        <aside className="hidden lg:block">
          <div className="sticky top-44 max-h-[calc(100vh/var(--vz)-12rem)] overflow-y-auto py-10 pr-2">
            <Sidebar slug={doc.slug} />
          </div>
        </aside>

        <article className="min-w-0 pb-24 pt-10 lg:pt-14">
          <details className="mb-8 border border-line lg:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-mono text-[12px] uppercase tracking-[0.1em] text-muted [&::-webkit-details-marker]:hidden">
              <span>
                <span className="text-leaf">{here}</span> · {doc.title}
              </span>
              <span aria-hidden>▾</span>
            </summary>
            <div className="border-t border-line py-4">
              <Sidebar slug={doc.slug} />
            </div>
          </details>

          <header>
            <p className="text-[13px] text-muted">
              <span style={{ color: toneOf(areaOfGroup(doc.group).icon) }}>{areaOfGroup(doc.group).name}</span> · <span className="text-text">{doc.group}</span>
            </p>
            <h1 className="mt-3 text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">{doc.title}</h1>
            <p className="mt-4 max-w-[42rem] text-lg leading-relaxed text-muted">{doc.lede}</p>
            {doc.slug.startsWith("tool-ai-") && <Providers className="mt-5" />}
          </header>

          {doc.body()}

          <nav aria-label="Pages" className="mt-20 grid gap-3 sm:grid-cols-2">
            {prev ? (
              <a href={`/docs/${prev.slug}`} className="group rounded-xl border border-line p-4 transition-colors hover:border-leaf/50">
                <span className="text-[13px] text-muted">← Previous</span>
                <span className="mt-1 block text-lg font-semibold">{prev.title}</span>
              </a>
            ) : (
              <span className="hidden sm:block" />
            )}
            {next ? (
              <a href={`/docs/${next.slug}`} className="group rounded-xl border border-line p-4 text-left transition-colors hover:border-leaf/50 sm:text-right">
                <span className="text-[13px] text-muted">Next →</span>
                <span className="mt-1 block text-lg font-semibold">{next.title}</span>
              </a>
            ) : (
              <span />
            )}
          </nav>
        </article>

        <aside className="hidden xl:block">
          <div className="sticky top-44 space-y-10 py-10">
            <Toc slug={doc.slug} />
            {t && (
              <a href={t.href} className="group block rounded-xl border border-line p-4 transition-colors hover:border-leaf/50">
                <span className="text-[13px] text-muted">Try it live</span>
                <span className="mt-1 flex items-center justify-between font-semibold text-text">
                  {t.label}
                  <span aria-hidden className="text-leaf transition-transform group-hover:translate-x-0.5">→</span>
                </span>
              </a>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
