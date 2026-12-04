"use client";

/**
 * Creator sells (roadmap): an alert the moment a token's creator sells. A token is watched from the Dev strip in the
 * terminal; the list lives in this browser (localStorage `corbel.dev.watch`, up to eight tokens). While any app page is
 * open, every minute the watcher reads /api/market for each watched token (the same shared, cached read the terminal
 * uses) and says each new sell by the creator's wallet once: on the page and as a browser notification when allowed.
 */
import { useEffect, useState, useSyncExternalStore } from "react";

const KEY = "corbel.dev.watch";
const EVT = "corbel-dev-watch";
type Watch = Record<string, { symbol: string; seen: number }>;

function read(): Watch {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Watch;
  } catch {
    return {};
  }
}
function write(w: Watch) {
  try {
    localStorage.setItem(KEY, JSON.stringify(w));
  } catch {
    // a convenience only
  }
  window.dispatchEvent(new Event(EVT));
}
const sub = (f: () => void) => {
  window.addEventListener(EVT, f);
  window.addEventListener("storage", f);
  return () => {
    window.removeEventListener(EVT, f);
    window.removeEventListener("storage", f);
  };
};
const snap = () => {
  try {
    return localStorage.getItem(KEY) ?? "{}";
  } catch {
    return "{}";
  }
};

/** Is this token watched, and a switch for it (the button in the terminal's Dev strip). */
export function useDevWatch(token: string | null, symbol: string) {
  const raw = useSyncExternalStore(sub, snap, () => "{}");
  const k = (token ?? "").toLowerCase();
  const on = !!k && k in (JSON.parse(raw) as Watch);
  const toggle = () => {
    if (!k) return;
    const w = read();
    if (k in w) delete w[k];
    else {
      const keys = Object.keys(w);
      if (keys.length >= 8) delete w[keys[0]!];
      w[k] = { symbol, seen: Math.floor(Date.now() / 1000) };
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
      } catch {
        // optional
      }
    }
    write(w);
  };
  return { on, toggle };
}

type Mkt = { dev?: { address: string } | null; base?: { usd: number }; trades?: { t: number; side: "buy" | "sell"; base: number; who: string; from?: string; tx: string }[] };

/** Mounted once in the app layout: reads the watched tokens every minute and says each new creator sell. */
export function DevWatcher() {
  const [notes, setNotes] = useState<{ id: string; text: string; token: string }[]>([]);
  useEffect(() => {
    let off = false;
    const tick = async () => {
      const w = read();
      const keys = Object.keys(w);
      if (!keys.length || document.hidden) return;
      const found: { id: string; text: string; token: string }[] = [];
      for (const k of keys) {
        const j = (await fetch(`/api/market?token=${k}&w=4&auto=1`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)) as Mkt | null;
        const dev = j?.dev?.address?.toLowerCase();
        if (!j || !dev) continue;
        const cur = read()[k];
        if (!cur) continue;
        const sells = (j.trades ?? []).filter((x) => x.side === "sell" && x.t > cur.seen && (x.from ?? x.who)?.toLowerCase() === dev);
        if (!sells.length) continue;
        const usd = sells.reduce((s, x) => s + x.base, 0) * (j.base?.usd || 0);
        found.push({ id: sells[sells.length - 1]!.tx, token: k, text: `The creator of ${cur.symbol} sold${sells.length > 1 ? ` ${sells.length} times` : ""}${usd ? `, about $${Math.round(usd).toLocaleString("en-US")}` : ""}` });
        const now = read();
        if (now[k]) {
          now[k]!.seen = Math.max(...sells.map((x) => x.t));
          write(now);
        }
      }
      if (off || !found.length) return;
      setNotes((n) => [...found, ...n].slice(0, 4));
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "granted") for (const f of found) new Notification("Corbel", { body: f.text });
      } catch {
        // notifications are optional
      }
    };
    const first = setTimeout(() => void tick(), 4_000);
    const id = setInterval(() => void tick(), 60_000);
    return () => {
      off = true;
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
  if (!notes.length) return null;
  return (
    <div role="status" className="fixed bottom-4 right-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2">
      {notes.map((n) => (
        <div key={n.id} className="flex items-start gap-3 rounded-xl border border-flesh/50 bg-[#140b0d] px-4 py-3 text-[13px] text-text shadow-lg">
          <a href={`/app/trade/terminal?token=${n.token}`} className="flex-1 hover:underline">{n.text}</a>
          <button type="button" aria-label="Dismiss" onClick={() => setNotes((x) => x.filter((y) => y.id !== n.id))} className="text-muted hover:text-text">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
