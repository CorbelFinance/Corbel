"use client";

/**
 * Launchpads compared (roadmap): every launchpad we can tell apart, side by side. Survival is the share of its checked
 * tokens whose pool is not drained (from /api/pads, our own index, last three days). Sniper and bundle figures are the
 * average over the tokens whose holders the server already read (/api/risk, no chain reads): the "read" column says
 * how many that is, so a thin sample shows as thin. Ranked by survival, then by fewer snipers.
 */
import { useEffect, useState } from "react";
import { cx } from "@corbel/ui";

type Pad = { id: string; name: string; tone: string; url: string | null; day: number; total: number; dead: number; checked: number; tokens: { token: string; kind: string }[] };
type Risk = { sniperCount: number; snipers: number; bundle?: number; insiders: number };
type Row = { id: string; name: string; tone: string; url: string | null; day: number; total: number; alive: number | null; read: number; sn: number | null; snShare: number | null; bundle: number | null; insiders: number | null };

const pc = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function PadCompare() {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let off = false;
    void (async () => {
      const j = (await fetch("/api/pads").then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { pads?: Pad[] } | null;
      const pads = j?.pads ?? [];
      const out: Row[] = [];
      for (const p of pads) {
        const list = p.tokens.map((t) => t.token).slice(0, 40);
        const rk = list.length ? ((await fetch(`/api/risk?tokens=${list.join(",")}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { rows?: Record<string, Risk> } | null) : null;
        const rs = Object.values(rk?.rows ?? {});
        out.push({
          id: p.id,
          name: p.name,
          tone: p.tone,
          url: p.url,
          day: p.day,
          total: p.total,
          // drains are measured on V2 pairs only: a launchpad of v4 pools shows "not measured", never a clean 100%
          alive: p.checked && p.tokens.some((t) => t.kind === "v2") ? 1 - p.dead / p.checked : null,
          read: rs.length,
          sn: avg(rs.map((r) => r.sniperCount)),
          snShare: avg(rs.map((r) => r.snipers)),
          bundle: avg(rs.map((r) => r.bundle ?? 0)),
          insiders: avg(rs.map((r) => r.insiders)),
        });
      }
      out.sort((a, b) => (b.alive ?? -1) - (a.alive ?? -1) || (a.sn ?? 99) - (b.sn ?? 99));
      if (!off) setRows(out);
    })();
    return () => {
      off = true;
    };
  }, []);
  if (rows && !rows.length) return null;
  return (
    <section aria-label="Launchpads compared" className="overflow-hidden rounded-2xl border border-[#242424] bg-[#0f0f0f]">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#242424] px-5 py-3.5">
        <p className="text-[15px] font-semibold text-text">Launchpads compared</p>
        <span className="font-mono text-[12px] text-muted">last 3 days · ranked by survival, then fewer snipers</span>
      </header>
      {!rows ? (
        <p className="px-5 py-6 text-[13px] text-muted">Reading every launchpad…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-[12.5px]">
            <thead className="text-[11.5px] text-muted">
              <tr className="border-b border-[#1c1c1c]">
                <th className="px-5 py-2 font-normal">Launchpad</th>
                <th className="px-3 py-2 text-right font-normal">Tokens / day</th>
                <th className="px-3 py-2 font-normal">Pools not drained</th>
                <th className="px-3 py-2 text-right font-normal">Snipers / token</th>
                <th className="px-3 py-2 text-right font-normal">Sniper share</th>
                <th className="px-3 py-2 text-right font-normal">Bundle share</th>
                <th className="px-5 py-2 text-right font-normal">Holders read</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-[#1c1c1c] last:border-0">
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-2 text-text">
                      <i className="h-2 w-2 rounded-full" style={{ background: r.tone }} />
                      {r.url ? (
                        <a href={r.url} target="_blank" rel="noreferrer" className="hover:underline">
                          {r.name}
                        </a>
                      ) : (
                        r.name
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-muted">{r.day.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-2">
                      {r.alive === null ? <span className="text-muted">not measured (no V2 pairs)</span> : <>
                      <span className="h-1.5 w-24 rounded-full bg-[#1c1c1c]">
                        <span className={cx("block h-full rounded-full", (r.alive ?? 0) >= 0.8 ? "bg-leaf" : (r.alive ?? 0) >= 0.5 ? "bg-[#e3b341]" : "bg-flesh")} style={{ width: `${(r.alive ?? 0) * 100}%` }} />
                      </span>
                      <span className="font-mono tabular-nums text-text">{pc(r.alive)}</span>
                      </>}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-text">{r.sn === null ? "—" : r.sn.toFixed(1)}</td>
                  <td className={cx("px-3 py-2.5 text-right font-mono tabular-nums", (r.snShare ?? 0) > 0.1 ? "text-flesh" : "text-muted")}>{pc(r.snShare)}</td>
                  <td className={cx("px-3 py-2.5 text-right font-mono tabular-nums", (r.bundle ?? 0) > 0.05 ? "text-flesh" : "text-muted")}>{pc(r.bundle)}</td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums text-muted">{r.read}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-[#242424] px-5 py-2.5 text-[11.5px] text-muted">Pools not drained: of the tokens we checked, the share whose pool still holds money; measured on V2 pairs only. Sniper and bundle figures average only the tokens whose holders we already read; the last column says how many.</p>
    </section>
  );
}
