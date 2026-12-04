import { Logo } from "@/components/site/Header";
import { NetStatus } from "@/components/site/NetStatus";
import { AppNav } from "@/components/app/AppNav";
import { AppFoot } from "@/components/app/AppFoot";
import { AnalystPanel } from "@/components/app/AnalystPanel";
import { AppSide, TokenSearch } from "@/components/app/AppSide";
import { MarketStrip } from "@/components/app/MarketStrip";
import { NetNotice } from "@/components/app/NetNotice";
import { DevWatcher } from "@/components/app/DevWatch";
import { WalletButton } from "@/components/app/wallet";
import { Socials } from "@/components/site/Socials";
import "./head.css";

export const metadata = { title: "App" };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-skin min-h-[calc(100vh/var(--vz))]">
      <AppSide />
      <div className="relative min-h-[calc(100vh/var(--vz))] bg-[#09090a] xl:pl-[var(--side)]">
        <header className="sticky top-0 z-50 border-b border-[#242424] bg-[#09090a]/90 backdrop-blur-md">
          <div className="flex h-16 items-center gap-4 px-4 sm:px-6 lg:px-8">
            <span className="xl:hidden">
              <Logo />
            </span>
            <NetStatus className="hidden shrink-0 lg:flex" />
            <Socials className="hidden shrink-0 xl:flex" />
            <div className="hidden w-[300px] shrink-0 lg:block">
              <TokenSearch />
            </div>
            <div className="ml-auto hidden min-w-0 justify-end md:flex">
              <MarketStrip />
            </div>
            <span className="ml-auto flex items-center gap-2 md:ml-0">
              <WalletButton />
            </span>
          </div>
          <div className="xl:hidden">
            <AppNav />
          </div>
        </header>
        <main id="main" className="isolate px-4 pb-24 pt-2 sm:px-6 md:pb-16 lg:px-8 xl:pl-6">
          <NetNotice />
          {children}
        </main>
        <DevWatcher />
      </div>
      <AppFoot />
      <AnalystPanel />
    </div>
  );
}
