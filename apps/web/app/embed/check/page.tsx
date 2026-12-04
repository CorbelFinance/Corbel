import type { Metadata } from "next";
import { BRAND } from "@corbel/config";
import { CheckWidget } from "@/components/embed/CheckWidget";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Check widget", robots: { index: false, follow: false } };

/**
 * /embed/check?token=0x…&amount=10 → the check and quote widget, the one page of the site that other sites may frame
 * (proxy.ts and next.config.ts open framing for /embed/ only). Nothing on it signs, sends or keeps anything.
 */
export default async function EmbedCheck({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const token = one(p.token).trim().toLowerCase();
  const amt = Number(one(p.amount));
  if (!/^0x[0-9a-f]{40}$/.test(token))
    return <p className="min-h-screen bg-[#0b0b0c] p-4 text-[13px] text-[#ececec]">Add ?token=0x… with a token address on Robinhood Chain.</p>;
  return <CheckWidget token={token} amount={Number.isFinite(amt) && amt > 0 && amt <= 1_000_000 ? amt : null} site={`https://${BRAND.domains.site}`} />;
}
