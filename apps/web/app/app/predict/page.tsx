import { PageHead } from "@/components/v2/PageHead";
import { PredictLive } from "@/components/app/PredictLive";
import { PredictPositions } from "@/components/app/PredictPositions";
import { PredictRounds } from "@/components/app/PredictRounds";
import { PredictTestDesk } from "@/components/app/PredictTestDesk";

// the live markets open only where PREDICT_OPEN=1 (localhost testing); the public page stays a preview until the owner opens it
export const dynamic = "force-dynamic";

export const metadata = { title: "Predict · soon", description: "Markets the chain settles: whether a pool keeps its liquidity, and short up or down rounds. Opening soon." };

export default function PredictPage() {
  return (
    <section aria-label="Predict">
      <PageHead path="/app/predict" title="Predict" line="Markets the chain settles, with nobody voting: whether a pool keeps its liquidity, and short up or down rounds on a price. Not open yet; below is a preview with the live price, nothing here takes a stake." status="soon" />
      {process.env.PREDICT_OPEN === "1" && (
        <div className="mt-10 space-y-6">
          <PredictTestDesk />
          <PredictPositions />
          <PredictLive />
        </div>
      )}
      <h2 id="rounds" className="mt-12 scroll-mt-24 font-display text-3xl tracking-tight">
        Rounds: up or down in minutes
      </h2>
      <p className="mt-2 max-w-2xl text-[15px] text-muted">Short rounds on a price, settled by the pool&apos;s own price average.</p>
      <div className="mt-6">
        <PredictRounds />
      </div>
    </section>
  );
}
