"use client";

import { usePathname } from "next/navigation";
import { onElysium } from "../../lib/net";
import { chooseNet, useNet } from "./useNet";

/** On Elysium, a tool that still reads Robinhood Chain says so at the top, with the one click back. */
export function NetNotice() {
  const path = usePathname() ?? "";
  const net = useNet();
  if (net !== "elysium" || !path.startsWith("/app") || onElysium(path)) return null;
  return (
    <div role="status" className="mb-3 mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-[#33bfe0]/40 bg-[#33bfe0]/[0.06] px-4 py-2.5 text-[13.5px] text-text">
      {/* eslint-disable-next-line @next/next/no-img-element -- small static mark */}
      <img src="/partners/elysium.png" alt="" width={18} height={18} className="h-[18px] w-[18px] rounded-full" />
      <span className="flex-1">You are on Elysium. This tool still reads Robinhood Chain; its Elysium version is being moved over now.</span>
      <button type="button" onClick={() => chooseNet("robinhood")} className="rounded-lg border border-line px-2.5 py-1 text-[12.5px] text-muted hover:text-text">
        Switch to Robinhood Chain
      </button>
    </div>
  );
}

/** A panel that reads Robinhood Chain's own records (launchpads, curves, copies, bots): shown there, never on Elysium. */
export function RhOnly({ children }: { children: React.ReactNode }) {
  return useNet() === "elysium" ? null : <>{children}</>;
}

/** The chosen network's name, for headings that name it. */
export function NetName() {
  return <>{useNet() === "elysium" ? "Elysium" : "Robinhood Chain"}</>;
}

/** A sentence written for Robinhood Chain, read on Elysium: its coins named as Elysium's. */
export function NetText({ text }: { text: string }) {
  // only on tools that read Elysium: a tool still on Robinhood Chain keeps its own words
  const path = usePathname() ?? "";
  const ely = useNet() === "elysium" && onElysium(path);
  return <>{ely ? text.replace(/\bWETH\b/g, "WHYPE").replace(/\bETH\b/g, "HYPE").replace(/\bUSDG\b/g, "USDC").replace(/Robinhood Chain/g, "Elysium") : text}</>;
}
