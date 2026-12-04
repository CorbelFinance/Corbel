import { notFound } from "next/navigation";
import { WalletDesk } from "@/components/app/wallet/WalletDesk";
import { Approvals } from "@/components/app/Approvals";
import { Exposure } from "@/components/app/Exposure";
import { PaperBook } from "@/components/app/PaperBook";
import { ShareLink } from "@/components/app/ShareLink";
import { StressTest } from "@/components/app/StressTest";
import { WalletReport } from "@/components/app/WalletReport";
import { WalletXray } from "@/components/app/WalletXray";
import { TxPreview } from "@/components/app/TxPreview";
import { LinkedMap } from "@/components/app/LinkedMap";
import { MyFeed } from "@/components/app/MyFeed";
import { HELD } from "@corbel/config";

/** Wallet tools: one address read the ways other people read it, before you act on it. */
const ALL_TOOLS = [
  { id: "feed", label: "My feed", line: "Everything that happens to what you hold" },
  { id: "approvals", label: "Approvals", line: "Who can move your tokens" },
  { id: "xray", label: "X-ray", line: "What a sale really pays" },
  { id: "preview", label: "Before you sign", line: "What a transaction moves" },
  { id: "report", label: "Report", line: "Trades, results, tax file" },
  { id: "exposure", label: "Exposure", line: "How others see it" },
  { id: "stress", label: "Stress test", line: "After a fall" },
  { id: "paper", label: "Paper account", line: "Real fills, no money" },
  { id: "share", label: "Share link", line: "Expiring, no address shown" },
  { id: "linked", label: "Linked wallets", line: "Who an address deals with" },
] as const;
// tools held back from the public site (config HELD) are neither listed nor served
const TOOLS = ALL_TOOLS.filter((t) => !(t.id === "xray" && HELD.xray) && !(t.id === "preview" && HELD.preview));
type Id = (typeof ALL_TOOLS)[number]["id"];

export const dynamicParams = false;
export function generateStaticParams() {
  return TOOLS.map((t) => ({ tool: t.id }));
}
export async function generateMetadata({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params;
  const t = TOOLS.find((x) => x.id === tool);
  return t ? { title: `Wallet · ${t.label}` } : {};
}

export default async function WalletTool({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params;
  const t = TOOLS.find((x) => x.id === tool);
  if (!t) notFound();
  return (
    <WalletDesk tool={t.id} tools={TOOLS} title={`Wallet · ${t.label}`}>
      {(({ approvals: <Approvals />, xray: <WalletXray />, preview: <TxPreview />, report: <WalletReport />, exposure: <Exposure />, stress: <StressTest />, paper: <PaperBook />, share: <ShareLink />, linked: <LinkedMap />, feed: <MyFeed /> }) as Record<Id, React.ReactNode>)[t.id]}
    </WalletDesk>
  );
}
