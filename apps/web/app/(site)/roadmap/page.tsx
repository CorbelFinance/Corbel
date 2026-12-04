import { CHANGELOG, ROAD_BLOCKS, ROAD_ITEMS, ROAD_STAGES, type RoadItem, type RoadStage } from "@corbel/config";
import { cx } from "@corbel/ui";
import { RoadStages, type StageItem } from "@/components/site/RoadStages";
import { WishForm } from "@/components/site/WishForm";
import { HolderVote } from "@/components/site/HolderVote";

export const metadata = { title: "Roadmap", description: "What works in Corbel today, what is being built and what comes after, block by block. Tell us what to build next." };

const STAGE_TEXT: Record<RoadStage, string> = { live: "text-leaf", next: "text-[#9b86e4]", later: "text-muted" };
const ORDER: Record<RoadStage, number> = { live: 0, next: 1, later: 2 };
export default function Roadmap() {
  const count = (s: RoadStage, list = ROAD_ITEMS) => list.filter((i) => i.stage === s).length;
  const blocks = ROAD_BLOCKS.map((b) => ({ ...b, items: ROAD_ITEMS.filter((i) => i.block === b.id).sort((x, y) => ORDER[x.stage] - ORDER[y.stage]) }));
  const updated = new Date(`${CHANGELOG[0]?.day ?? "2026-11-12"}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  // the day each live item went live: the first changelog day with its title, else the first day its page was new
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
  const oldest = [...CHANGELOG].reverse();
  const firstDay = (it: RoadItem) =>
    it.stage !== "live"
      ? null
      : (oldest.find((d) => d.items.some((s) => norm(s.title) === norm(it.title)))?.day ?? (it.href ? oldest.find((d) => d.items.some((s) => s.kind === "new" && s.href === it.href))?.day : undefined) ?? null);
  const dated: StageItem[] = ROAD_ITEMS.map((it) => ({ ...it, on: firstDay(it) }));

  return (
    <main className="mx-auto max-w-page px-4 pb-28 pt-28 sm:px-6 sm:pt-36 lg:px-10 xl:px-14">
      <header className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div className="max-w-3xl">
          <h1 className="font-display text-5xl leading-[0.95] tracking-tight sm:text-7xl">What works, what we build, what comes next.</h1>
          <p className="mt-6 text-lg text-muted">Corbel is built in the open: what you can use right now, what we are working on this week and the queue after it. Miss something? Tell us at the bottom of the page.</p>
          <p className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px]">
            <span className="text-muted">{`Last ship ${updated}`}</span>
            <a href="/changelog" className="font-medium text-text underline-offset-4 hover:underline">
              Full changelog →
            </a>
          </p>
        </div>
        <div className="flex gap-6 sm:gap-10">
          {ROAD_STAGES.map((s) => (
            <div key={s.id}>
              <span className={cx("block font-display text-5xl leading-none", STAGE_TEXT[s.id])}>{count(s.id)}</span>
              <span className="mt-2 block text-[13px] text-muted">{s.label}</span>
            </div>
          ))}
        </div>
      </header>

      {/* the map: three zones (live, building, planned); each block is a rail through them, each item a node in its zone */}
      {/* phones: the map as counts per block (every item is listed below), never a table cut at the screen edge */}
      <section aria-label="The map, in short" className="mt-10 overflow-hidden rounded-[22px] border border-[#242424] bg-[#0d0d0d] md:hidden">
        <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,4.6rem)] border-b border-[#1f1f1f] px-4 py-3 font-mono text-[12px] uppercase tracking-[0.1em] text-muted">
          <span>Block</span>
          {ROAD_STAGES.map((s) => (
            <span key={s.id} className="text-right">{s.short}</span>
          ))}
        </div>
        <ul>
          {blocks.map((b) => (
            <li key={b.id} className="grid grid-cols-[minmax(0,1fr)_repeat(3,4.6rem)] items-center border-b border-[#1a1a1a] px-4 py-3 last:border-0">
              <a href={`?b=${b.id}#stages`} className="flex min-w-0 items-center gap-2.5 text-[14px] text-text">
                <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: b.tone }} />
                <span className="truncate">{b.label}</span>
              </a>
              {ROAD_STAGES.map((s) => (
                <span key={s.id} className={cx("text-right font-display text-xl tabular-nums", STAGE_TEXT[s.id])}>{b.items.filter((x) => x.stage === s.id).length}</span>
              ))}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="The map" className="rmap relative mt-14 hidden overflow-hidden rounded-[28px] border border-[#242424] bg-[#0d0d0d] md:block">
        <div className="overflow-x-auto">
          <div className="min-w-[760px]">
            <div className="grid grid-cols-[10rem_1.5fr_1fr_1fr] border-b border-[#1f1f1f]">
              <div className="flex items-end px-5 py-4">
                <h2 className="font-mono text-[12px] uppercase tracking-[0.12em] text-muted">The map</h2>
              </div>
              {ROAD_STAGES.map((s) => (
                <div key={s.id} className={cx("rmap-zone-h flex items-end justify-between border-l border-[#1f1f1f] px-5 py-4", `rmap-${s.id}`)}>
                  <span className="font-mono text-[12px] uppercase tracking-[0.12em] text-muted">{s.label}</span>
                  <span className={cx("font-display text-3xl leading-none", STAGE_TEXT[s.id])}>{count(s.id)}</span>
                </div>
              ))}
            </div>
            <ul>
              {blocks.map((b, row) => (
                <li key={b.id} className="rmap-row grid grid-cols-[10rem_1.5fr_1fr_1fr]" style={{ ["--tone" as string]: b.tone, ["--r" as string]: row }}>
                  <a href={`?b=${b.id}#stages`} className="flex items-center gap-2.5 px-5 py-3.5 text-[14px] text-text hover:text-[var(--tone)]">
                    <i className="h-2 w-2 rounded-full" style={{ background: b.tone, boxShadow: `0 0 10px ${b.tone}` }} />
                    {b.label}
                  </a>
                  {ROAD_STAGES.map((s) => {
                    const its = b.items.filter((x) => x.stage === s.id);
                    return (
                      <div key={s.id} className={cx("rmap-cell relative flex flex-wrap items-center gap-x-3 gap-y-2 border-l border-[#1f1f1f] px-5 py-3.5", `rmap-${s.id}`)}>
                        {its.map((it) => (
                          <a key={it.title} href={it.stage === "live" && it.href ? it.href : `?s=${s.id}&b=${b.id}#stages`} className={cx("rmap-chip relative z-10 flex items-center gap-2 rounded-full py-1 pl-1 pr-3", `is-${s.id}`)} aria-label={`${it.title}: ${s.short.toLowerCase()}`}>
                            <span className={cx("rmap-node", `is-${s.id}`)} style={it.done !== undefined ? { ["--done" as string]: `${it.done}%` } : undefined} />
                            <span className="whitespace-nowrap text-[12px]">{it.title}</span>
                          </a>
                        ))}
                        {!its.length && <span className="text-[12px] text-[#454545]">—</span>}
                      </div>
                    );
                  })}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <RoadStages items={dated} blocks={blocks.filter((b) => b.items.length).map(({ id, label, tone }) => ({ id, label, tone }))} />

      <HolderVote />

      <section id="wish" aria-labelledby="h-wish" className="mt-24 scroll-mt-28 grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <header>
          <h2 id="h-wish" className="font-display text-4xl tracking-tight">What should we build?</h2>
          <p className="mt-3 text-[14px] text-muted">Pick a block, then write to us by email or in Telegram. A person on the team reads every message.</p>
        </header>
        <WishForm />
      </section>

      <p className="mt-20 max-w-2xl text-[14px] text-muted">Nothing here is a promise of a date or of a price. Corbel contracts are reviewed in-house, not externally audited.</p>
    </main>
  );
}
