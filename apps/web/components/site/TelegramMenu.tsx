"use client";

/**
 * The Telegram button among our channels: one tap opens a small menu with both places, the news
 * channel and the community chat. The menu is drawn in a portal so the header's overflow never clips it.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pageZoom } from "@/lib/zoom";

const PLACES = [
  { href: "https://t.me/CorbelChannel", title: "Channel", line: "News and every release" },
  { href: "https://t.me/corbelchat", title: "Chat", line: "Talk to the team" },
  { href: "https://t.me/Corbeldev", title: "Contact", line: "Ideas, partnerships and bug reports" },
];

export function TelegramMenu({ d, delay }: { d: string; delay: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const toggle = () => {
    if (at) return setAt(null);
    const r = btn.current?.getBoundingClientRect();
    // the app is drawn under CSS zoom (lib/zoom.ts): screen pixels from the button are turned into the page's own
    if (!r) return;
    const z = pageZoom(), w = 256;
    const left = Math.max(8, Math.min(r.right / z - w, document.documentElement.clientWidth / z - w - 8));
    setAt({ top: r.bottom / z + 8, left });
  };
  useEffect(() => {
    if (!at) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !menu.current?.contains(t)) setAt(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAt(null);
    const close = () => setAt(null);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, [at]);
  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={toggle}
        aria-label="Corbel on Telegram"
        aria-haspopup="menu"
        aria-expanded={!!at}
        className="soc group relative grid h-9 w-9 place-items-center overflow-hidden border border-line text-muted transition-colors hover:border-leaf hover:text-leaf aria-expanded:border-leaf aria-expanded:text-leaf"
        style={{ ["--d" as string]: delay }}
      >
        <span aria-hidden className="soc-sweep" />
        <svg viewBox="0 0 24 24" aria-hidden className="relative h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
          <path d={d} pathLength={1} className="soc-path" />
        </svg>
      </button>
      {at &&
        createPortal(
          <div ref={menu} role="menu" aria-label="Corbel on Telegram" className="fixed z-[100] w-64 overflow-hidden rounded-xl border border-[#2a2a2a] bg-[#111] p-1.5 shadow-2xl" style={{ top: at.top, left: at.left }}>
            {PLACES.map((p) => (
              <a key={p.href} role="menuitem" href={p.href} target="_blank" rel="noreferrer" onClick={() => setAt(null)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-[#1b1b1b]">
                <svg viewBox="0 0 24 24" aria-hidden className="h-[18px] w-[18px] shrink-0 text-leaf" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                  <path d={d} />
                </svg>
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-text">{p.title}</span>
                  <span className="block truncate text-[12.5px] text-muted">{p.line}</span>
                </span>
                <span aria-hidden className="ml-auto text-[12px] text-muted">↗</span>
              </a>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
