import { notFound } from "next/navigation";
import { EarnPool } from "@/components/app/EarnPool";

export const metadata = { title: "Pool" };

export default async function PoolPage({ params }: { params: Promise<{ pair: string }> }) {
  const { pair } = await params;
  // a V2 pair address, or a v4 pool id
  if (!/^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(pair)) notFound();
  return <EarnPool pair={pair} />;
}
