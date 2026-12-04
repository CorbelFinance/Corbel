"use client";

/**
 * Swap from your own wallet. Robinhood Chain: the route shown as best, planned and run as if signed on the server, then
 * signed and followed block by block (RhSwap.tsx). Elysium: its own router flow (ElysiumTrade.tsx).
 */
import { useNet } from "./useNet";
import { ElySwapAction } from "./ElysiumTrade";
import { RhSwapButton } from "./RhSwap";

export function SwapButton(props: { from: string; to: string; amount: string; slippage?: number }) {
  const net = useNet();
  if (net === "elysium") return <ElySwapAction from={props.from} to={props.to} amount={props.amount} slippage={props.slippage ?? 0.01} />;
  return <RhSwapButton {...props} />;
}
