"use client";

/**
 * /burn · the locks: every $CORBEL lock on HoodLock from GET /api/locks (the chain, read once a minute). What the locker
 * holds now, how much is still under lock, the next unlock, and one row per lock with its proof and transaction.
 */
import { useEffect, useState } from "react";

type Row = { id: number; owner: string; team: boolean; coins: number; unlocks: number; withdrawn: boolean; tx: string; at: number };
type L = { block: string; at: number; locker: string; held: number; rows: Row[]; error?: string };

const SCAN = "https://robinhoodchain.blockscout.com";
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function left(ms: number) {
  const d = Math.floor(ms / 86_400_000), h = Math.floor((ms % 86_400_000) / 3_600_000);
  return d > 0 ? `in ${d}d ${h}h` : `in ${h}h ${Math.floor((ms % 3_600_000) / 60_000)}m`;
}

export function LockLedger() {
  const [l, setL] = useState<L | null>(null);
  const [err, setErr] = useState(false);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const load = () =>
      fetch("/api/locks")
        .then((r) => r.json())
        .then((j: L) => {
          if (j.error) setErr(true);
          else {
            setL(j);
            setErr(false);
          }
          setNow(Date.now());
        })
        .catch(() => setErr(true));
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  const live = l?.rows.filter((r) => r.unlocks > now && !r.withdrawn) ?? [];
  const under = live.reduce((s, r) => s + r.coins, 0);
  const next = live[0];
  const cells: [string, string, string][] = [
    ["Under lock now", l ? fmt(under) : "…", l ? `${live.length} of ${l.rows.length} locks still running` : "Reading the locker"],
    ["Held by the locker", l ? fmt(l.held) : "…", l ? "Includes unlocked coins not taken out yet" : "Reading the locker"],
    ["Next unlock", next ? day(next.unlocks) : l ? "None" : "…", next ? `Lock #${next.id} · ${fmt(next.coins)} · ${left(next.unlocks - now)}` : l ? "Every lock has reached its date" : "Reading the locker"],
  ];

  return (
    <div>
      <div className="grid gap-3 md:grid-cols-3">
        {cells.map(([k, v, s]) => (
          <div key={k} className="rounded-2xl border border-[#242424] bg-[#0f0f0f] p-5">
            <p className="font-mono text-[12px] uppercase tracking-[0.12em] text-muted">{k}</p>
            <p className="mt-2 font-mono text-3xl tabular-nums text-text">{v}</p>
            <p className="mt-1 text-[14px] text-muted">{s}</p>
          </div>
        ))}
      </div>

      <div className="mt-3 overflow-x-auto rounded-2xl border border-[#242424] bg-[#0f0f0f]">
        <table className="w-full min-w-[720px] text-left text-[14px]">
          <thead>
            <tr className="border-b border-[#242424] font-mono text-[12px] uppercase tracking-[0.1em] text-muted">
              <th className="px-5 py-3 font-normal">Lock</th>
              <th className="px-5 py-3 font-normal">Owner</th>
              <th className="px-5 py-3 text-right font-normal">$CORBEL</th>
              <th className="px-5 py-3 font-normal">Locked</th>
              <th className="px-5 py-3 font-normal">Unlocks (UTC)</th>
              <th className="px-5 py-3 font-normal">State</th>
              <th className="px-5 py-3 font-normal">Proof</th>
            </tr>
          </thead>
          <tbody>
            {l?.rows.map((r) => {
              const open = r.unlocks <= now;
              return (
                <tr key={r.id} className="border-b border-[#1c1c1c] last:border-0">
                  <td className="px-5 py-3 font-mono text-text">#{r.id}</td>
                  <td className="whitespace-nowrap px-5 py-3">
                    <a href={`${SCAN}/address/${r.owner}`} target="_blank" rel="noreferrer" className="font-mono text-text hover:text-leaf">
                      {short(r.owner)}
                    </a>
                    {r.team && <span className="ml-2 text-[13px] text-muted">team</span>}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-text">{fmt(r.coins)}</td>
                  <td className="px-5 py-3 text-muted">{day(r.at)}</td>
                  <td className="px-5 py-3 text-text">
                    {day(r.unlocks)}
                    {!open && <span className="ml-2 text-[13px] text-muted">{left(r.unlocks - now)}</span>}
                  </td>
                  <td className={`px-5 py-3 ${r.withdrawn ? "text-muted" : open ? "text-[#ff9a5c]" : "text-leaf"}`}>{r.withdrawn ? "Taken out" : open ? "Unlocked, still in the locker" : "Locked"}</td>
                  <td className="px-5 py-3">
                    <a href={`https://hoodlock.tech/proof/lock/${r.id}`} target="_blank" rel="noreferrer" className="text-text underline decoration-[#3a3a3a] underline-offset-4 hover:text-leaf">
                      Lock
                    </a>
                    <span className="text-muted"> · </span>
                    <a href={`${SCAN}/tx/${r.tx}`} target="_blank" rel="noreferrer" className="text-text underline decoration-[#3a3a3a] underline-offset-4 hover:text-leaf">
                      Tx
                    </a>
                  </td>
                </tr>
              );
            })}
            {!l && (
              <tr>
                <td colSpan={7} className="px-5 py-6 text-muted">
                  {err ? "The chain did not answer. Try again in a minute." : "Reading every lock from the chain…"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {l && (
        <p className="mt-3 font-mono text-[12px] text-muted">
          Read from the{" "}
          <a href={`${SCAN}/address/${l.locker}`} target="_blank" rel="noreferrer" className="hover:text-leaf">
            locker {short(l.locker)}
          </a>{" "}
          at block {Number(l.block).toLocaleString("en-US")}.
        </p>
      )}
    </div>
  );
}
