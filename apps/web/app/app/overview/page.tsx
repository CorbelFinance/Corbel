import { PageHead } from "@/components/v2/PageHead";
import { Overview } from "@/components/app/Overview";

export const metadata = { title: "Overview" };

export default function OverviewPage() {
  return (
    <>
      <PageHead
        path="/app/overview"
        title="Robinhood Chain, right now"
        line="Launches, drained pools and where the money moved, read from every pool on the chain."
        risks={["A clean check is not a guarantee. It reads the chain; it can't read intent.", "Figures come from Corbel's own index and can lag the chain by a few blocks.", "Volume made of a few swaps is not a market: rows marked few swaps are mostly one or two wallets."]}
      />
      <Overview />
    </>
  );
}
