"use client";

/** One line at the bottom of the app: where you are, what this tool does, how it works. */
import { usePathname } from "next/navigation";
import { NAV_GROUPS } from "./AppNav";
import { Risks } from "../v2/HeadParts";
import { risksFor } from "./pageRisks";
import Link from "next/link";
import { Support } from "./Support";
import { useNet } from "./useNet";
import { TOOL_DOC_PATHS, toolDocSlug } from "../docs/toolDocs";

const DOCS: Record<string, string> = { trade: "/docs/trade", check: "/docs/trust", predict: "/docs/predict", earn: "/docs/earn", launch: "/docs/radar", agents: "/docs/mandate", shield: "/docs/risks" };

export function AppFoot() {
  const path = usePathname() ?? "";
  const net = useNet();
  let text = "Live on Robinhood Chain. Anything you sign happens in your own wallet.";
  let docs = path.startsWith("/app/overview") ? "/docs/the-screen" : path.startsWith("/app/portfolio") ? "/docs/tool-portfolio" : "/docs/overview";
  if (path.startsWith("/app/elysium") || (net === "elysium" && !path.startsWith("/app/trust/check"))) {
    text = "Elysium: every token on the L2 for Hyperliquid, checked on chain. Anything you sign happens in your own wallet.";
    docs = "/docs/networks";
  } else for (const g of NAV_GROUPS) {
    const it = g.items.find((i) => path.startsWith(i.href));
    if (it || g.match.some((m) => path.startsWith(m))) {
      text = it ? `${it.title}: ${it.text}.` : text;
      docs = DOCS[g.id] ?? docs;
      // a tool with its own docs page opens that page
      if (it && TOOL_DOC_PATHS.includes(it.href)) docs = `/docs/${toolDocSlug(it.href)}`;
      if (it) break;
    }
  }
  // every page's own risks live here, next to its own "How it works"
  const risks = risksFor(path);
  return (
    <>
    {/* phones have no status bar: Support floats in the corner there */}
    <div className="md:hidden">
      <Support />
    </div>
    <footer className="fixed bottom-0 left-0 right-0 z-40 xl:left-[var(--side)] hidden h-11 items-center gap-5 border-t border-[#1e1e1f] bg-[#0c0c0d]/95 px-4 text-[12px] text-muted backdrop-blur-md md:flex lg:px-6">
      <span className="truncate text-text">{text}</span>
      <Link href={docs} className="shrink-0 rounded-lg bg-[var(--ice-bg)] px-2.5 py-0.5 font-medium text-[var(--ice)] hover:brightness-125">
        How it works
      </Link>
      {risks.length > 0 && (
        <span className="flex shrink-0 items-center gap-3">
          <span className="text-muted">Not audited</span>
          <Risks items={risks} small />
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2">
        {/* the analyst opens from here, beside Support, never stacked over it */}
        <button type="button" onClick={() => window.dispatchEvent(new Event("corbel:ask"))} className="flex h-7 items-center gap-2 rounded-lg border border-leaf/40 bg-[#0f1611] px-3.5 text-[13.5px] font-semibold text-text transition-colors hover:border-leaf">
          {/* eslint-disable-next-line @next/next/no-img-element -- the small red mark, static */}
          <img src="/brand/corbel-mark-red-64.png" alt="" width={16} height={16} className="h-4 w-4" />
          Ask Corbel
        </button>
        <Support bar />
      </span>
    </footer>
    </>
  );
}
