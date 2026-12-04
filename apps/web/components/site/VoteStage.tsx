"use client";

/**
 * Pieces of the /vote scene (components/site/HolderIdeas draws the scene itself).
 * ANSWER_TONES: one colour per answer, all from the site's own palette (brand mint, agents lavender, ice, AI orange).
 */
export const ANSWER_TONES = ["#4fe0ae", "#9b86e4", "#6cc0d0", "#ff9a5c"] as const;

/** The recount, shown as the command anyone runs against the chain. */
export function Recount({ github, contract }: { github: string; contract: string }) {
  return (
    <div>
      <div className="flex items-center gap-3">
        <p className="font-mono text-[11.5px] uppercase tracking-[0.14em] text-white/45">Recount it yourself</p>
        <a href={`${github}/blob/main/scripts/vote-count.mjs`} target="_blank" rel="noreferrer noopener" className="ml-auto font-mono text-[12px] text-[#9fc4b8] underline decoration-[#9fc4b8]/40 underline-offset-4 hover:text-[#dcfff3]">
          vote-count.mjs
        </a>
      </div>
      <div className="mt-3 space-y-1 overflow-x-auto border-l-2 border-[#4fe0ae] bg-white/[0.03] px-4 py-3.5 font-mono text-[13px] leading-relaxed">
        <p className="whitespace-nowrap">
          <span className="text-[#4fe0ae]">$ </span>
          <span className="text-[#dcfff3]">node vote-count.mjs &lt;rpc&gt; &lt;id&gt;</span>
        </p>
        <p className="whitespace-nowrap text-[#4f7a6d]"># last vote per wallet</p>
        <p className="whitespace-nowrap text-[#4f7a6d]"># weight: $CORBEL at the snapshot</p>
        <p className="whitespace-nowrap text-[#4f7a6d]">{`# ${contract.slice(0, 6)}…${contract.slice(-4)} · no key needed`}</p>
      </div>
    </div>
  );
}
