import { PayPerCall } from "./PayPerCall";
import { RhOnly } from "./NetNotice";
import { GaslessDesk } from "./GaslessDesk";
import { GaslessWallet } from "./GaslessWallet";
import { OrdersWallet } from "./OrdersWallet";
import { BasketBuilder } from "./BasketBuilder";
import { IssuerReserves } from "./IssuerReserves";
import { TokenShelf } from "./TokenShelf";
import { CopycatBoard } from "./CopycatBoard";
import { AddressCheck } from "./AddressCheck";
import { SellReplay } from "./SellReplay";
import type { Layer, Tab } from "@corbel/config";
import { AgentGuard } from "./AgentGuard";
import { AgentHub } from "./AgentHub";
import { MandateVerdict } from "./MandateVerdict";
import { ExitSplit } from "./ExitSplit";
import { WhaleRadar } from "./WhaleRadar";
import { AccountDashboard } from "./AccountDashboard";
import { CorbelCheck } from "./CorbelCheck";
import { LoanCalc } from "./LoanCalc";
import { CollateralFit } from "./CollateralFit";
import { Radar } from "./Radar";
import { TrustApi } from "./TrustApi";
import { Quote } from "./Quote";
import { LaunchAnalytics } from "./LaunchAnalytics";
import { MandateLab } from "./MandateLab";
import { StockDesk } from "./StockDesk";
import { AccountPanel } from "./AccountPanel";
import { DecisionLog } from "./DecisionLog";
import { AgentVersus } from "./AgentVersus";
import { CrashTest } from "./CrashTest";
import { AgentConsole } from "./AgentConsole";
import { OrdersEscrow } from "./OrdersEscrow";
import { FillerBook } from "./FillerBook";
import { LaunchDesk } from "./LaunchDesk";
import { AgentRegistry } from "./AgentRegistry";
import { FairLaunch } from "./FairLaunch";
import { Terminal } from "./Terminal";
import { StockMarket } from "./StockMarket";
import { StocksWorkspace } from "./stocks/Workspace";
import { TradingKit } from "./TradingKit";
import { LiveColumns } from "./LiveColumns";
import { FeeSplit } from "./earn/FeeSplit";
import { PoolMap } from "./PoolMap";
import { KeepCalc } from "./KeepCalc";
import { LpPositions } from "./LpPositions";
import { WeekendGap } from "./WeekendGap";
import { GapHistory } from "./GapHistory";
import { LimitDelay, MandateBuilder, OrderPlanner } from "./Planners";
import { AlphaBoard } from "./AlphaBoard";
import { EarnHub } from "./earn/EarnHub";
import { Transparency } from "./Transparency";
import { PadBoard } from "./PadBoard";
import { CreatorDossier } from "./CreatorDossier";
import { Practice } from "./Practice";
import { AgentLearn } from "./AgentLearn";
import { StrategyLeague } from "./StrategyLeague";
import { SellMany } from "./SellMany";
import { LaunchBrief } from "./LaunchBrief";
import { LiveMandate } from "./LiveMandate";
import { AgentKey } from "./AgentKey";
import { LaunchOutcomes } from "./LaunchOutcomes";
import { BotVolume } from "./BotVolume";
import { PropChallenge } from "./PropChallenge";
import { OrdersDesk } from "./OrdersDesk";
import { AgentWallet } from "./AgentWallet";
import { CreatorFeeLedger } from "./CreatorFees";
import {
  AgentLimits,
  AgentSafety,
  Alerts,
  ContractRegister,
  FillerDesk,
  Flow,
  LaunchDashboard,
  OrderTypes,
  PropDesk,
  RiskMatrix,
  ShieldRules,
  Strategies,
} from "./Specs";

export function TabWidget({ kind, layer }: { kind: NonNullable<Tab["widget"]>; layer: Layer }) {
  switch (kind) {
    case "terminal":
      return <Terminal />;
    case "stock-market":
      return (
        <StocksWorkspace tab="market">
          <StockMarket />
          <GapHistory />
        </StocksWorkspace>
      );
    case "earn-pools":
      return (
        // the board with the selected pool's planner beside it, then the charts, then any address's positions
        <>
          <EarnHub />
          <div className="stx stx-earn mt-4 space-y-4">
            <FeeSplit />
            <PoolMap />
            <KeepCalc />
            <LpPositions />
          </div>
        </>
      );
    case "steps":
      return <Flow layer={layer} />;
    case "risk-matrix":
      return <RiskMatrix layer={layer} />;
    case "contracts":
      return layer.id === "account" ? <Transparency /> : <ContractRegister layer={layer} />;
    case "order-types":
      return (
        <div className="space-y-6">
          <OrdersWallet />
          {/* the escrow, the browser desk and the planner read Robinhood Chain's WETH/USDG pools */}
          <RhOnly>
            <OrdersEscrow />
            <OrdersDesk />
            {/* the planner and the order types explain; folded so the two working desks come first */}
            <details className="group rounded-2xl border border-line">
              <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3.5 text-[14px] text-text">
                Plan an order, and how each kind works
                <span aria-hidden className="text-muted transition-transform group-open:rotate-180">⌄</span>
              </summary>
              <div className="space-y-6 border-t border-line p-4">
                <OrderPlanner />
                <OrderTypes />
              </div>
            </details>
          </RhOnly>
        </div>
      );
    case "filler-desk":
      return (
        <div className="space-y-6">
          <RhOnly>
            <FillerBook />
          </RhOnly>
          <FillerDesk />
        </div>
      );
    case "agent-limits":
      return (
        // the two short panels side by side, the long ones full width under them: stacked in one column they left the
        // right half empty below the timeline
        <div className="space-y-6">
          <AgentSafety />
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:items-stretch">
            <AgentLimits />
            <LimitDelay />
          </div>
          <AgentKey />
          <RhOnly>
            <AgentWallet />
            <LiveMandate />
          </RhOnly>
        </div>
      );
    case "strategies":
      return (
        <div className="space-y-6">
          <MandateBuilder />
          {/* a fixed card about the Robinhood Chain demo mandate */}
          <RhOnly>
            <Strategies />
          </RhOnly>
        </div>
      );
    case "prop-desk":
      // the evaluation runs today on the paper account; funded seats (the terms below) come after the desk opens
      return (
        <div className="space-y-6">
          <PropChallenge />
          <PropDesk />
        </div>
      );
    case "shield-rules":
      return <ShieldRules />;
    case "launch-dashboard":
      return <LaunchDashboard layer={layer} />;
    case "alerts":
      return <Alerts />;
    case "creator-dossier":
      return <CreatorDossier />;
    case "sell-many":
      return <SellMany />;
    case "trading-kit":
      return <TradingKit />;
    case "live-columns":
      return <LiveColumns />;
    case "practice":
      return <Practice />;
    case "agent-learn":
      return <AgentLearn />;
    case "strategy-league":
      return <StrategyLeague />;
    case "empty-balance":
      return (
        <div className="space-y-6">
          <AccountDashboard />
          <AccountPanel />
        </div>
      );
    case "trust-check":
      // Corbel Check: token, creator and address in one tool
      return <CorbelCheck />;
    case "trust-radar":
      return (
        <div className="space-y-3">
          <TokenShelf />
          <RhOnly>
            <LaunchBrief />
            <AlphaBoard />
            <PadBoard />
            <LaunchOutcomes />
            <CopycatBoard />
          </RhOnly>
          <Radar />
        </div>
      );
    case "trade-quote":
      return <Quote />;
    case "exit-split":
      return <ExitSplit />;
    case "whale-radar":
      return <WhaleRadar />;
    case "launch-analytics":
      return (
        <div className="space-y-6">
          <LaunchAnalytics />
          <RhOnly>
            <BotVolume />
            <LaunchBrief verdict={false} />
            <CreatorFeeLedger />
          </RhOnly>
        </div>
      );
    case "mandate-lab":
      return (
        <div className="space-y-4">
          <MandateVerdict page="break" />
          <MandateLab />
        </div>
      );
    case "agent-guard":
      return <AgentGuard />;
    case "agent-hub":
      return (
        <div className="space-y-4">
          <RhOnly>
            <MandateVerdict page="hub" />
          </RhOnly>
          <AgentRegistry />
          <RhOnly>
            <AgentHub />
          </RhOnly>
        </div>
      );
    case "trust-api":
      return <TrustApi />;
    case "stock-desk":
      // the list first, the weekend record under it
      return (
        <StocksWorkspace tab="desk">
          <StockDesk />
          <WeekendGap />
        </StocksWorkspace>
      );
    case "loan-calc":
      return (
        <StocksWorkspace tab="loan">
          <LoanCalc />
          <CollateralFit />
        </StocksWorkspace>
      );
    case "fair-launch":
      return (
        <>
          <LaunchDesk />
          <FairLaunch />
        </>
      );
    case "address-check":
      return <AddressCheck />;
    case "sell-replay":
      return <SellReplay />;
    case "agent-versus":
      return <AgentVersus />;
    case "crash-test":
      return <CrashTest />;
    case "agent-console":
      return <AgentConsole />;
    case "gasless":
      return (
        <div className="space-y-3">
          <GaslessWallet />
          {/* the test-fork desk is Robinhood Chain's */}
          <RhOnly>
            <GaslessDesk />
          </RhOnly>
        </div>
      );
    case "issuer-reserves":
      return (
        <StocksWorkspace tab="reserves">
          <IssuerReserves />
        </StocksWorkspace>
      );
    case "basket":
      // ready baskets on the best route of each part, one batch from your wallet (2026-11-30)
      return (
        <StocksWorkspace tab="baskets">
          <BasketBuilder />
        </StocksWorkspace>
      );
    case "pay-per-call":
      return <PayPerCall />;
    case "decision-log":
      return (
        <div className="space-y-4">
          <MandateVerdict page="log" />
          <DecisionLog />
        </div>
      );
  }
}
