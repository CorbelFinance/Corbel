"use client";

/**
 * The one address every wallet tab reads. Picked once (typed, the linked wallet, or a busy wallet from the chain) and
 * kept for the visit: in the page address (?address=) so a link opens the same view, and in session storage so moving
 * between tabs keeps it. Tabs listen for the change and read the new address at once.
 */
const KEY = "corbel:wallet:addr";
const EVT = "corbel:wallet";
export const isAddr = (a: string | null | undefined): a is string => !!a && /^0x[0-9a-fA-F]{40}$/.test(a);

export function getAddr(): string | null {
  if (typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search).get("address");
  if (isAddr(q)) return q;
  try {
    const s = sessionStorage.getItem(KEY);
    return isAddr(s) ? s : null;
  } catch {
    return null;
  }
}

export function setAddr(a: string | null) {
  if (typeof window === "undefined") return;
  if (a !== null && !isAddr(a)) return;
  const now = getAddr();
  try {
    if (a) sessionStorage.setItem(KEY, a);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode: the page address still carries it */
  }
  const u = new URL(window.location.href);
  if (a) u.searchParams.set("address", a);
  else u.searchParams.delete("address");
  window.history.replaceState(window.history.state, "", u.toString());
  if ((now ?? "").toLowerCase() !== (a ?? "").toLowerCase()) window.dispatchEvent(new CustomEvent(EVT, { detail: a }));
}

export function onAddr(fn: (a: string | null) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<string | null>).detail);
  window.addEventListener(EVT, h);
  return () => window.removeEventListener(EVT, h);
}
