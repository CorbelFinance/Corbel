"use client";

/** The result of checking one record yourself (lib/proofCheck): each check in order, passed or not, with the value it saw. */
import type { Step } from "@/lib/proofCheck";

export function ProofSteps({ steps, busy }: { steps: Step[] | null; busy?: boolean }) {
  if (busy) return <p className="font-mono text-[12.5px] text-muted">Checking: hashing here, reading the chain's public node…</p>;
  if (!steps) return null;
  const all = steps.every((s) => s.ok);
  return (
    <div className="mt-3">
      <ol className="divide-y divide-line/60 border-y border-line/60">
        {steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[28px_1fr] gap-x-2 py-2">
            <span className={`font-mono text-[13px] ${s.ok ? "text-leaf" : "text-flesh"}`} aria-label={s.ok ? "passed" : "failed"}>
              {s.ok ? "✓" : "✗"}
            </span>
            <span>
              <span className="block text-[13px] text-text">{`${i + 1}. ${s.label}`}</span>
              <span className="block break-all font-mono text-[11.5px] text-muted">{s.detail}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className={`mt-2 text-[13px] ${all ? "text-leaf" : "text-flesh"}`}>
        {all ? "Every check passed. The record is the one written on chain, and nothing here came from Corbel's server except the record itself." : "A check did not pass. The steps above show which one."}
      </p>
    </div>
  );
}
