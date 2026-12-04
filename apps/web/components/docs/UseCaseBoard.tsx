"use client";

/** The use cases board: a search, one chip per area, and the cards grouped by area, the first of each wide. */
import { useState } from "react";
import { cx } from "@corbel/ui";
import { USE_CASES, USE_CASE_CATS } from "./useCases";
import { fillSpans } from "./grid";
import { CAT_TONE } from "./areas";

export function UseCaseBoard() {
  const [cat, setCat] = useState<string>("All");
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const list = USE_CASES.filter((u) => (cat === "All" || u.cat === cat) && (!words || `${u.title} ${u.line} ${u.who}`.toLowerCase().includes(words)));
  return (
    <>
      <div className="mx-auto mt-8 max-w-[36rem]">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search guides"
          aria-label="Search guides"
          className="w-full rounded-xl border border-line bg-surface/50 px-4 py-3 text-[15px] text-text placeholder:text-muted focus:border-leaf/60 focus:outline-none"
        />
      </div>
      <div role="tablist" aria-label="Area" className="mt-5 flex flex-wrap justify-center gap-1.5">
        {["All", ...USE_CASE_CATS].map((c) => (
          <button key={c} type="button" role="tab" aria-selected={cat === c} onClick={() => setCat(c)} className={cx("rounded-lg px-3.5 py-1.5 text-[14px] transition-colors", cat === c ? "bg-surface text-text ring-1 ring-line" : "text-muted hover:text-text")}>
            {c}
          </button>
        ))}
      </div>
      {list.length === 0 && <p className="mt-16 text-center text-muted">No guide matches. Try another word.</p>}
      {USE_CASE_CATS.filter((c) => list.some((u) => u.cat === c)).map((c) => (
        <section key={c} aria-label={c} className="mt-14">
          <h2 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: CAT_TONE[c] }} />
            {c}
          </h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {list
              .filter((u) => u.cat === c)
              .map((u, i, all) => (
                <a key={u.slug} href={`/guides/${u.slug}`} className={cx("group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface/40 transition-colors hover:border-leaf/50", fillSpans(all.length)[i])}>
                  <span className="relative block h-52 overflow-hidden border-b border-line bg-[#0c0c0c]">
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
              ))}
          </div>
        </section>
      ))}
    </>
  );
}
