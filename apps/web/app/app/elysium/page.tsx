import { ElysiumDesk } from "@/components/app/ElysiumDesk";

export const metadata = { title: "Elysium" };

export default function ElysiumPage() {
  return (
    <div className="space-y-4 pt-4">
      <header>
        <p className="font-mono text-[12px] uppercase tracking-[0.1em]" style={{ color: "#33bfe0" }}>Network · Elysium</p>
        <h1 className="mt-1 font-display text-3xl tracking-tight text-text">Corbel on Elysium</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-muted">Every token traded on Elysium, the L2 for Hyperliquid, with its contract read from the chain and its pools on every venue.</p>
      </header>
      <ElysiumDesk />
    </div>
  );
}
