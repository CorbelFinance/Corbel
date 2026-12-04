"use client";

/**
 * Check · Corbel Check: one tool for the three questions people bring. Token: the seven checks
 * before a buy. Creator: every token one wallet launched and what became of each. Address: who an address is and what
 * it moved. The mode lives in the address (?mode=token|creator|address), so a link opens the right one; the old
 * Creator dossier and Address pages redirect here.
 */
import { useEffect, useState } from "react";
import { SubTabs } from "./Bay";
import { TrustCheck } from "./TrustCheck";
import { CreatorDossier } from "./CreatorDossier";
import { AddressCheck } from "./AddressCheck";
import { ModelConsensus } from "./ModelConsensus";

type Mode = "token" | "creator" | "address";
const MODES = [
  { id: "token", label: "Token" },
  { id: "creator", label: "Creator" },
  { id: "address", label: "Address" },
] as const;
const LINE: Record<Mode, string> = {
  token: "Paste a token's contract or a ticker: seven checks before you buy.",
  creator: "Paste the wallet that launched a token: everything it launched and what became of each.",
  address: "Paste any address: a person, a contract or a relay, what it moved and who it moves with.",
};

export function CorbelCheck() {
  const [mode, setModeState] = useState<Mode>("token");
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("mode");
    if (m === "creator" || m === "address") void Promise.resolve().then(() => setModeState(m));
  }, []);
  const setMode = (m: Mode) => {
    setModeState(m);
    try {
      const u = new URL(window.location.href);
      if (m === "token") u.searchParams.delete("mode");
      else u.searchParams.set("mode", m);
      window.history.replaceState(null, "", u);
    } catch {
      /* the mode still switches */
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SubTabs label="What to check" value={mode} onChange={setMode} tabs={MODES} />
        <p className="text-[13px] text-muted">{LINE[mode]}</p>
      </div>
      {mode === "token" && (
        <div className="space-y-6">
          <TrustCheck />
          <ModelConsensus />
        </div>
      )}
      {mode === "creator" && <CreatorDossier />}
      {mode === "address" && <AddressCheck />}
    </div>
  );
}
