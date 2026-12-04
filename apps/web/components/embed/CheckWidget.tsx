"use client";

/**
 * Check and quote widget (roadmap): the token check and, when asked, a quote from USDG, made to sit inside another
 * wallet's or bot's page in an iframe. Read only: no sign-in, no wallet, no button that acts; the only link opens the
 * full check on Corbel in a new tab. The same /api/token and /api/quote the site reads (auto=1: never points).
 */
import { useEffect, useState } from "react";

type Check = { id: string; name: string; result: "pass" | "warn" | "fail" | "unknown"; reason: string; metric?: string };
type Report = { token: string; checks: Check[]; meta?: { symbol: string | null; name: string | null; block: string }; error?: string };
type Quote = { routes?: { ok: boolean; amountOut: string | null }[]; best?: number; impact?: number | null; to?: { decimals: number; symbol?: string }; error?: string };

const TONE: Record<Check["result"], string> = { pass: "#6fe7a8", warn: "#e3b341", fail: "#ff6b6b", unknown: "#8f8f8f" };
const WORD: Record<Check["result"], string> = { pass: "Pass", warn: "Caution", fail: "Fail", unknown: "Not read" };
const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 2 : 6 });

export function CheckWidget({ token, amount, site }: { token: string; amount: number | null; site: string }) {
  const [r, setR] = useState<Report | null>(null);
  const [q, setQ] = useState<Quote | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    const load = async (tries: number): Promise<void> => {
      const res = await fetch(`/api/token?q=${encodeURIComponent(token)}&auto=1`, { cache: "no-store" }).catch(() => null);
      if (off) return;
      if (res && (res.status === 429 || res.status === 503) && tries < 4) {
        await new Promise((ok) => setTimeout(ok, Math.min(10, Number(res.headers.get("retry-after")) || 3) * 1000));
        return load(tries + 1);
      }
      const j = (await res?.json().catch(() => null)) as Report | null;
      if (off) return;
      if (!j || j.error || !Array.isArray(j.checks)) setErr(j?.error ?? "The check did not answer. Try again in a minute.");
      else setR(j);
    };
    void load(0);
    if (amount && amount > 0)
      void fetch(`/api/quote?from=USDG&to=${encodeURIComponent(token)}&amount=${amount}`, { cache: "no-store" })
        .then((x) => x.json() as Promise<Quote>)
        .then((j) => !off && setQ(j))
        .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [token, amount]);

  const best = q?.routes && q.best !== undefined ? q.routes[q.best] : null;
  const out = best?.ok && best.amountOut && q?.to ? Number(best.amountOut) / 10 ** q.to.decimals : null;
  const count = (k: Check["result"]) => r?.checks.filter((c) => c.result === k).length ?? 0;
  const sym = r?.meta?.symbol ?? "this token";

  return (
    <div className="flex min-h-screen flex-col bg-[#0b0b0c] p-4 text-[13px] text-[#ececec]">
      <div className="flex items-baseline justify-between gap-3">
        <p className="truncate text-[17px] font-semibold">{r ? sym : "Checking…"}</p>
        <p className="font-mono text-[11px] text-[#8f8f8f]">{`${token.slice(0, 6)}…${token.slice(-4)}`}</p>
      </div>
      {err && <p className="mt-3 text-[#ff6b6b]">{err}</p>}
      {r && (
        <>
          <p className="mt-1 font-mono text-[12px] text-[#8f8f8f]">{`${count("pass")} pass · ${count("warn")} caution · ${count("fail")} fail · block ${Number(r.meta?.block ?? 0).toLocaleString("en-US")}`}</p>
          <ul className="mt-3 divide-y divide-[#1f1f20] border-y border-[#1f1f20]">
            {r.checks.map((c) => (
              <li key={c.id} className="flex gap-3 py-2">
                <span className="w-[62px] shrink-0 font-mono text-[11.5px] uppercase" style={{ color: TONE[c.result] }}>{WORD[c.result]}</span>
                <span className="min-w-0">
                  <span className="font-medium">{c.name}</span>
                  {c.metric && <span className="ml-1.5 font-mono text-[12px] text-[#8f8f8f]">{c.metric}</span>}
                  <span className="mt-0.5 block text-[12px] leading-snug text-[#a8a8a8]">{c.reason}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {amount && amount > 0 ? (
        <p className="mt-3 font-mono text-[12.5px]">
          {q === null ? `Quoting ${fmt(amount)} USDG…` : out === null ? `No route for ${fmt(amount)} USDG right now.` : `${fmt(amount)} USDG → ${fmt(out)} ${sym}${q.impact != null ? ` · impact ${(q.impact * 100).toFixed(2)}%` : ""}`}
        </p>
      ) : null}
      <div className="mt-auto flex items-center justify-between gap-3 pt-3 text-[11.5px] text-[#8f8f8f]">
        <span>Read from the chain. Facts, not advice.</span>
        <a href={`${site}/app/trust/check?q=${encodeURIComponent(token)}`} target="_blank" rel="noopener noreferrer" className="font-medium text-[#6fe7a8] underline underline-offset-4">Full check on Corbel</a>
      </div>
    </div>
  );
}
