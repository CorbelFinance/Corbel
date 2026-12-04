"use client";

import { useSyncExternalStore } from "react";
import { NET_COOKIE, type Net } from "../../lib/net";

/** The chosen network from the cookie; Robinhood Chain until the page has read it. */
export function readNet(): Net {
  if (typeof document === "undefined") return "robinhood";
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${NET_COOKIE}=([a-z]+)`));
  return m?.[1] === "elysium" ? "elysium" : "robinhood";
}

// The cookie only changes with a page load (chooseNet reloads), so nothing to subscribe to. The server and the first
// client render say Robinhood Chain (hydration matches), then React renders again with the cookie's value. An effect that
// set state was skipped in some trees (the page head kept Robinhood's words on Elysium).
const noSub = () => () => {};
export function useNet(): Net {
  return useSyncExternalStore(noSub, readNet, () => "robinhood");
}

/** Chooses a network for the whole app and reloads the page, so every tool reads the new one. */
export function chooseNet(n: Net, href?: string) {
  document.cookie = `${NET_COOKIE}=${n}; path=/; max-age=31536000; samesite=lax`;
  if (href) location.assign(href);
  else location.reload();
}

/** The chosen network's coins: native, wrapped and the dollar the tools count in. */
export function useUnits() {
  const ely = useNet() === "elysium";
  return ely ? { ely, native: "HYPE", wrapped: "WHYPE", usd: "USDC" } : { ely, native: "ETH", wrapped: "WETH", usd: "USDG" };
}
