/**
 * One docs page per app tool (/docs/tool-*), built from the guide's words (toolGuide.ts): what it is, a screenshot,
 * when to use it, how to use it, what every part of the screen means, and what it cannot do. Each tool's "How it
 * works" button in the app footer opens its page here.
 */
import type { Doc } from "./pages";
import { Callout, DTable, Dots, HowTo, P, Sec, Shot } from "./kit";
import { SCREEN_PARTS, TOOL_PARTS } from "./toolGuide";
import { blockTone } from "@corbel/config";
import SHOTS from "./toolShots.json";
import { TOOL_DETAIL } from "./toolDetail";

const size = (src: string) => (SHOTS as unknown as Record<string, [number, number]>)[src.split("/").pop() ?? ""] ?? [1600, 900];

export const TOOL_GROUPS = TOOL_PARTS.map((p) => `${p.name} tools`);

const screen: Doc = {
  slug: "the-screen",
  group: "Start",
  code: "D-0S",
  title: "The screen",
  lede: "Every page of the app has the same frame: the menu on the left, a top bar, the page in the middle, and a bar at the bottom that explains the page you are on.",
  sections: [
    { id: "map", title: "The parts, numbered" },
    { id: "parts", title: "What each part does" },
  ],
  body: () => {
    const [w, h] = size("/docs/tools/screen.webp");
    return (
      <>
        <Sec id="map" n="01" title="The parts, numbered">
          <Shot src="/docs/tools/screen.webp" alt="The Corbel app with its parts numbered from 1 to 8" caption="The Overview with its parts numbered. The table below says what each one is." w={w} h={h} />
        </Sec>
        <Sec id="parts" n="02" title="What each part does">
          <DTable code="S-01" title="THE SCREEN" cols={["#", "Part", "What it does"]} rows={SCREEN_PARTS.map(([n, a, b]) => [n, a, b])} mono={[0]} />
          <P>Every tool has its own page in these docs: open it from the <b>How it works</b> button at the bottom of the tool.</P>
        </Sec>
      </>
    );
  },
};

export const TOOL_DOCS: Doc[] = [
  screen,
  ...TOOL_PARTS.flatMap((part, pi) =>
    part.tools.map((t, ti): Doc => ({
      slug: t.slug,
      group: `${part.name} tools`,
      code: `T-${pi + 1}${String(ti + 1).padStart(2, "0")}`,
      title: t.name,
      lede: t.lede,
      open: { href: t.path, label: `Open ${t.name}`, text: part.intro.split(". ")[0] + "." },
      sections: [
        ...(TOOL_DETAIL[t.slug] ? [{ id: "what", title: "What it is" }] : []),
        ...(t.img ? [{ id: "look", title: "What it looks like" }] : []),
        { id: "when", title: "When to use it" },
        { id: "how", title: "How to use it" },
        { id: "see", title: "What you see" },
        ...(TOOL_DETAIL[t.slug]?.faq.length ? [{ id: "faq", title: "Questions people ask" }] : []),
        { id: "know", title: "Good to know" },
      ],
      body: () => {
        let n = 0;
        const num = () => String(++n).padStart(2, "0");
        const [w, h] = t.img ? size(t.img) : [0, 0];
        const d = TOOL_DETAIL[t.slug];
        return (
          <>
            {d && (
              <Sec id="what" n={num()} title="What it is">
                {d.about.map((x) => (
                  <P key={x.slice(0, 24)}>{x}</P>
                ))}
              </Sec>
            )}
            {t.img && (
              <Sec id="look" n={num()} title="What it looks like">
                <Shot src={t.img} alt={`${t.name} in the Corbel app`} caption={t.caption ?? `${t.name}, at corbel.finance${t.path}`} w={w} h={h} />
              </Sec>
            )}
            <Sec id="when" n={num()} title="When to use it">
              <Dots items={t.when} />
            </Sec>
            <Sec id="how" n={num()} title="How to use it">
              <HowTo items={t.steps} />
            </Sec>
            <Sec id="see" n={num()} title="What you see">
              <DTable code={`T-${pi + 1}${String(ti + 1).padStart(2, "0")}`} title="ON THE SCREEN" cols={["On the screen", "What it means"]} rows={t.see} />
            </Sec>
            {d && d.faq.length > 0 && (
              <Sec id="faq" n={num()} title="Questions people ask">
                <dl className="mt-2 divide-y divide-line border-y border-line">
                  {d.faq.map(([q, a]) => (
                    <div key={q} className="py-5">
                      <dt className="text-[1.0625rem] font-medium text-text">{q}</dt>
                      <dd className="mt-2 max-w-[46rem] text-[1.0625rem] leading-[1.75] text-muted">{a}</dd>
                    </div>
                  ))}
                </dl>
              </Sec>
            )}
            <Sec id="know" n={num()} title="Good to know">
              <Callout>{t.note}</Callout>
              <P>
                Open it: <a className="text-leaf underline-offset-4 hover:underline" href={t.path}>{`corbel.finance${t.path}`}</a>
              </P>
            </Sec>
          </>
        );
      },
    })),
  ),
];

/** Every tool with its own docs page, grouped by area: the directory on the docs home. */
/**
 * The tool directory on the docs start page: one band per area, the area's name large on the left with its count and
 * what it is for, its tools on the right in two columns with the one line each tool's page opens with. Replaces a grid
 * of equal boxes that left an empty grey cell for an odd count.
 */
export function ToolIndex() {
  return (
    <div className="mt-8 border-b border-line">
      {TOOL_PARTS.map((part) => {
        const tone = blockTone(part.id === "ai" ? "compute" : part.id) ?? "var(--leaf)";
        return (
          <section key={part.id} aria-labelledby={`ti-${part.id}`} className="grid gap-x-10 gap-y-5 border-t border-line py-8 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            <div>
              <h3 id={`ti-${part.id}`} className="font-display text-[2rem] font-semibold leading-none tracking-[-0.03em] text-text">
                <span className="mr-2 inline-block h-[0.55em] w-[3px] align-baseline" style={{ background: tone }} aria-hidden />
                {part.name}
              </h3>
              <p className="mt-2 font-mono text-[12px] tabular-nums text-muted">{`${part.tools.length} ${part.tools.length === 1 ? "tool" : "tools"}`}</p>
              <p className="mt-3 line-clamp-4 text-[13px] leading-relaxed text-muted">{part.intro}</p>
            </div>
            <ul className="grid gap-x-8 sm:grid-cols-2">
              {part.tools.map((t) => (
                <li key={t.slug} className="border-t border-line/60 first:border-t-0 sm:[&:nth-child(2)]:border-t-0">
                  <a href={`/docs/${t.slug}`} className="group block py-3">
                    <span className="text-[0.9375rem] font-medium text-text underline-offset-4 transition-colors group-hover:underline" style={{ textDecorationColor: tone }}>
                      {t.name}
                    </span>
                    <span className="mt-1 block line-clamp-2 text-[12.5px] leading-snug text-muted">{t.lede}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
