"use client";

/**
 * /accuracy · the verdict ledger: every check's verdict sealed into an hourly Merkle root before its outcome is known,
 * and the outcomes of verdicts a week old, misses and false alarms included.
 */
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { checkRecord, recordData, verdictLeaf, type Step } from "@/lib/proofCheck";
import { ProofSteps } from "./ProofSteps";

type Batch = { id: number; count: number; root: string; at: number; tx: string | null; postedAt?: number | null };
type L = { batches: Batch[]; outcomes: { judged: number; hits: number; falseAlarms: number; misses: number; cleanAlive: number; unknown: number }; poster: boolean; scheme: string; wallet?: string | null; gas?: { eth: number; low: boolean } | null; overdue?: boolean; week?: { verdicts: { closed: number; posted: number; late: number }; receipts: { closed: number; posted: number } } };
type Proof = { day: string; block: string | null; raw: string; leaf: Hex; batch: number; root: Hex; proof: Hex[]; tx: string | null };
const SCAN = "https://robinhoodchain.blockscout.com";

export function VerdictLedger() {
  const [l, setL] = useState<L | null>(null);
  useEffect(() => {
    fetch("/api/ledger")
      .then((r) => r.json() as Promise<L>)
      .then(setL)
      .catch(() => undefined);
  }, []);
  if (!l) return null;
  const o = l.outcomes;
  return (
    <section aria-label="Verdict ledger" className="mt-14 overflow-hidden rounded-2xl border border-line bg-[#0e0e0e]">
      <header className="border-b border-line px-5 py-4">
        <p className="text-[17px] font-semibold text-text">Every verdict, sealed before the outcome</p>
        <p className="mt-1 max-w-3xl text-[13.5px] text-muted">{`Each token check's verdict is hashed and closed into an hourly Merkle root, so no verdict can be changed after the fact. ${l.poster ? "Each root is posted on chain." : "Roots are kept here and will be posted on chain once the ledger wallet is set."} Anyone can prove one verdict with /api/ledger?token=0x….`}</p>
      </header>
      {l.week && (
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 border-b border-line px-5 py-3 font-mono text-[12.5px]">
          <span className="text-text">{`Verdict batches on chain, last 7 days: ${l.week.verdicts.posted} of ${l.week.verdicts.closed}`}</span>
          <span className="text-text">{`Receipt hours on chain: ${l.week.receipts.posted} of ${l.week.receipts.closed}`}</span>
          {l.week.verdicts.late > 0 && <span className="text-muted">{`${l.week.verdicts.late} written more than 2 h after closing`}</span>}
          {l.wallet && (
            <a href={`${SCAN}/address/${l.wallet}`} target="_blank" rel="noreferrer" className="text-muted underline underline-offset-4">{`ledger wallet ${l.wallet.slice(0, 6)}…${l.wallet.slice(-4)} ↗`}</a>
          )}
          {(l.overdue || l.gas?.low) && (
            <span className="text-flesh">{l.gas?.low ? "The ledger wallet is low on gas: records may stop until it is topped up." : "Some closed batches are not on chain yet: they are being written."}</span>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 border-b border-line sm:grid-cols-5 sm:divide-x sm:divide-line">
        {[
          ["Judged", o.judged, "a week old or more"],
          ["Hits", o.hits, "flagged, then drained"],
          ["False alarms", o.falseAlarms, "flagged, still alive"],
          ["Misses", o.misses, "passed, then drained"],
          ["Clean and alive", o.cleanAlive, "passed, still alive"],
        ].map(([k, v, sub]) => (
          <div key={k as string} className="px-5 py-3">
            <p className="text-[12px] text-muted">{k}</p>
            <p className="mt-0.5 font-mono text-[20px] tabular-nums text-text">{(v as number).toLocaleString("en-US")}</p>
            <p className="text-[12px] text-muted">{sub}</p>
          </div>
        ))}
      </div>
      {l.batches.length === 0 ? (
        <p className="px-5 py-4 text-[13.5px] text-muted">The first batch closes in the hour after the first verdicts are saved.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-[12px] text-muted">
                {["Batch", "Closed (UTC)", "Verdicts", "Root", "On chain"].map((h) => (
                  <th key={h} scope="col" className="px-5 py-2.5 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {l.batches.map((b) => (
                <tr key={b.id} className="border-b border-line/60 font-mono last:border-0">
                  <td className="px-5 py-2 text-text">{`#${b.id}`}</td>
                  <td className="px-5 py-2 text-muted">{new Date(b.at).toISOString().slice(0, 16).replace("T", " ")}</td>
                  <td className="px-5 py-2 tabular-nums text-text">{b.count}</td>
                  <td className="px-5 py-2 text-muted">{`${b.root.slice(0, 14)}…${b.root.slice(-6)}`}</td>
                  <td className="px-5 py-2">{b.tx ? (
                      <a href={`${SCAN}/tx/${b.tx}`} target="_blank" rel="noreferrer" className="text-leaf underline underline-offset-4">
                        {b.postedAt && b.postedAt - b.at > 7_200_000 ? `posted ${Math.round((b.postedAt - b.at) / 3_600_000)} h late ↗` : "posted ↗"}
                      </a>
                    ) : (
                      <span className="text-muted">not yet</span>
                    )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <CheckYourself wallet={l.wallet ?? null} />
      <p className="border-t border-line px-5 py-3 font-mono text-[12px] text-muted">{`${l.scheme} · outcomes from the index; ${o.unknown.toLocaleString("en-US")} verdicts on tokens with no known pool fate are not judged`}</p>
    </section>
  );
}

/** Paste a token: its newest committed verdict is checked here, hash by hash, against the root read from the chain. */
function CheckYourself({ wallet }: { wallet: string | null }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = async () => {
    setSteps(null);
    setNote(null);
    setBusy(true);
    try {
      const r = (await (await fetch(`/api/ledger?token=${encodeURIComponent(q.trim())}`)).json()) as { verdicts?: Proof[]; error?: string };
      const v = r.verdicts?.[0];
      if (!v) {
        setNote(r.error ?? "No committed verdict for this token yet: a verdict joins a batch in the hour after the check.");
        return;
      }
      setNote(`Verdict of ${v.day}, batch #${v.batch}${v.block ? `, block ${Number(v.block).toLocaleString("en-US")}` : ""}`);
      setSteps(await checkRecord({ leafGiven: v.leaf, leafMine: verdictLeaf(q.trim(), v.block, v.raw), proof: v.proof, root: v.root, tx: v.tx, wallet, data: recordData("corbel-ledger", v.batch, v.root) }));
    } catch {
      setNote("Could not read the record. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-t border-line px-5 py-4">
      <p className="text-[14px] font-semibold text-text">Check it yourself</p>
      <p className="mt-1 max-w-3xl text-[13px] text-muted">
        Paste a token address. Your browser hashes its newest verdict, folds the proof up to the root, then reads the transaction from Robinhood Chain's public node and compares. The same check runs with no Corbel code at all: scripts/verify-record.mjs in the public repo.
      </p>
      <form
        className="mt-3 flex max-w-2xl gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (/^0x[0-9a-fA-F]{40}$/.test(q.trim())) void run();
          else setNote("Paste a token address (0x…).");
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="0x… token address" aria-label="Token address" className="min-w-0 flex-1 rounded-lg border border-line bg-black/30 px-3 py-2 font-mono text-[13px] text-text outline-none focus:border-leaf/60" />
        <button type="submit" disabled={busy} className="rounded-lg bg-leaf px-4 py-2 text-[13px] font-semibold text-black disabled:opacity-60">
          Check
        </button>
      </form>
      {note && <p className="mt-2 font-mono text-[12.5px] text-muted">{note}</p>}
      <ProofSteps steps={steps} busy={busy} />
    </div>
  );
}
