import { PageHead } from "@/components/v2/PageHead";
import { Portfolio } from "@/components/app/Portfolio";

export const metadata = { title: "Portfolio" };

export default function PortfolioPage() {
  return (
    <>
      <PageHead path="/app/portfolio" title="Portfolio" line="Everything one address holds. Link a wallet or watch any address: Corbel reads it and never asks to sign." />
      <div className="mt-2">
        <Portfolio />
      </div>
    </>
  );
}
