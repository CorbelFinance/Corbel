/**
 * Token reports are the heaviest read on the site: one build holds a few hundred thousand reads. At most three are
 * built at once in a process, whoever asks (the token page, the bot, alerts, crash tests, x402, the guard); the rest
 * wait their turn. Ten at once took the server past 3 GB (2 Dec 2026, 15:04).
 */
import { buildReport as raw } from "@corbel/data/chain";

export const slots = ((globalThis as unknown as { __corbelReportSlots?: { busy: number; wait: (() => void)[] } }).__corbelReportSlots ??= { busy: 0, wait: [] });

export async function inSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (slots.busy >= 3) await new Promise<void>((ok) => slots.wait.push(ok));
  slots.busy++;
  try {
    return await fn();
  } finally {
    slots.busy--;
    slots.wait.shift()?.();
  }
}

/** buildReport from @corbel/data/chain, taking one of the three slots. */
export const buildReport = ((...a: Parameters<typeof raw>) => inSlot(() => raw(...a))) as typeof raw;
