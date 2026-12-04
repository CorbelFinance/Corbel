/**
 * Holder prompts: design intent. Holders of the Corbel token get a daily allowance of prompts for an image model
 * (Nano Banana) and a voice model (ElevenLabs), paid from one shared daily pool.
 *
 * The formula, per wallet and per day (resets 00:00 UTC, unused credits do not roll over):
 *
 *   B   = time-weighted average balance over the last `twabDays` days
 *   w   = sqrt(B / minHold) when B >= minHold, else 0        (square root: 4x the tokens, 2x the weight)
 *   L   = 1 + maxLoyalty * min(1, d / loyaltyDays)          (d = days held above minHold without a break)
 *   s   = w * L / sum over all holders of (w * L)           (this wallet's share of the day)
 *   credits = min(capPerWallet, dailyPool * s)
 *
 * Why: the average balance stops buying or borrowing tokens just before the reset; the square root gives larger
 * holders more without letting them take the pool; the loyalty factor rewards time held, not size; the pool and the
 * cap keep the day's spend inside a fixed budget. A prompt costs `cost` credits per unit of each model.
 *
 * The numbers that set the size (minHold, dailyPool, capPerWallet, cost) are not set yet: null until announced.
 */
export type HolderModel = { id: "image" | "voice"; label: string; maker: string; unit: string; cost: number | null };

export const HOLDER_ACCESS = {
  status: "design intent" as const,
  twabDays: 7,
  loyaltyDays: 60,
  maxLoyalty: 0.5,
  minHold: null as number | null,
  dailyPool: null as number | null,
  capPerWallet: null as number | null,
  models: [
    { id: "image", label: "Nano Banana", maker: "Google", unit: "image", cost: null },
    { id: "voice", label: "ElevenLabs voice", maker: "ElevenLabs", unit: "thousand characters", cost: null },
  ] as HolderModel[],
};

/** One wallet's weight: zero under the minimum, the square root of the balance in minimums above it, times loyalty. */
export function holderWeight(avgBalance: number, minHold: number, daysHeld: number, p = HOLDER_ACCESS): number {
  if (!(minHold > 0) || !(avgBalance >= minHold)) return 0;
  const loyalty = 1 + p.maxLoyalty * Math.min(1, Math.max(0, daysHeld) / p.loyaltyDays);
  return Math.sqrt(avgBalance / minHold) * loyalty;
}

/** The day's credits for each wallet: a share of the pool by weight, each capped. Capped-off credits stay in the pool. */
export function dailyCredits(weights: number[], dailyPool: number, capPerWallet: number): number[] {
  const out = weights.map(() => 0);
  let left = dailyPool;
  let open = weights.map((w, i) => (w > 0 ? i : -1)).filter((i) => i >= 0);
  // hand out by weight; a wallet that hits its cap is closed and the rest is shared again
  for (let round = 0; round < weights.length && open.length && left > 1e-9; round++) {
    const sum = open.reduce((a, i) => a + weights[i]!, 0);
    let spent = 0;
    const still: number[] = [];
    for (const i of open) {
      const want = (left * weights[i]!) / sum;
      const room = capPerWallet - out[i]!;
      const give = Math.min(want, room);
      out[i] = out[i]! + give;
      spent += give;
      if (out[i]! < capPerWallet - 1e-9) still.push(i);
    }
    left -= spent;
    if (still.length === open.length) break;
    open = still;
  }
  return out;
}

/**
 * AI access by holding (four tiers since 2026-11-23, two before), replacing the pooled formula above. Tiers by coins held,
 * where "held" is the lowest balance over the last `holdDays` days, so coins moved from wallet to wallet or borrowed for
 * a minute do not count. Wallets found to belong to one person share one tier's limits. Counts reset 00:00 UTC.
 * `cap` is the most a wallet may spend a day in generation credits, whatever the counts allow.
 */
export type AiTier = {
  id: "light" | "plus" | "full" | "core";
  name: string;
  minCoins: number;
  text: number;
  chars: number;
  image: number;
  video: number;
  voice: number;
  music: number;
  upscale: number;
  cap: number;
  models: string;
  quality: string;
  /** what Credits add on top of the list price for this tier, 0..1 (the base is CREDITS_MARKUP) */
  markup: number;
  /** dollars a day this tier may spend on paid models, video, voice and GPUs before Credits are touched; all
   *  holders together share one daily budget (HOLDER_CREDIT_DAY_USD) */
  credit: number;
  /** free GPU minutes a day (0 = none) */
  gpuMinutes: number;
  /** multiplier on the per-minute API limits */
  apiBoost: number;
  /** tokens followed with Telegram alerts; null = no limit */
  alerts: number | null;
  /** wallets this tier's drain alarm watches; null = no limit */
  drain: number | null;
  /** bonus added to a Credits top-up, 0..1 */
  topUpBonus: number;
  /** what else this tier opens, in one line */
  extra: string;
};
/** A signed-in wallet with no tier: the free level (chat and media counts come from the panel limits). */
export const FREE_LEVEL = { drain: 1, topUpBonus: 0, markup: 0.15 } as const;
/** What Credits add on top of the list price for a wallet with no tier. */
export const CREDITS_MARKUP = 0.15;
/** Models open to Full holders across text, pictures, video, voice and music: the one number every page uses. */
export const FULL_MODELS = 185;

export const AI_ACCESS = {
  holdDays: 7,
  lightShare: 0.3,
  // thresholds for Plus and Core are a proposal (sprint plan, round 4) until the owner sets them
  tiers: [
    { id: "light", credit: 0.03, name: "Light", minCoins: 100_000, text: 100, chars: 6000, image: 15, video: 3, voice: 10, music: 0, upscale: 0, cap: 20, models: "Free chat and free pictures every day", quality: "Standard", markup: 0.13, gpuMinutes: 0, apiBoost: 2, alerts: 10, drain: 3, topUpBonus: 0, extra: "Holder card" },
    { id: "plus", credit: 0.08, name: "Plus", minCoins: 1_000_000, text: 150, chars: 8000, image: 30, video: 5, voice: 20, music: 2, upscale: 1, cap: 40, models: "More free chat and pictures every day", quality: "Full", markup: 0.11, gpuMinutes: 15, apiBoost: 3, alerts: 30, drain: 5, topUpBonus: 0, extra: "Free GPU time every day" },
    { id: "full", credit: 0.15, name: "Full", minCoins: 2_500_000, text: 200, chars: 8000, image: 50, video: 8, voice: 30, music: 3, upscale: 3, cap: 60, models: "More free chat and pictures every day", quality: "Full", markup: 0.09, gpuMinutes: 30, apiBoost: 5, alerts: 100, drain: 10, topUpBonus: 0, extra: "The model panel on every token check" },
    { id: "core", credit: 0.5, name: "Core", minCoins: 10_000_000, text: 300, chars: 8000, image: 100, video: 15, voice: 50, music: 5, upscale: 5, cap: 100, models: "The most free chat and pictures every day", quality: "Full", markup: 0.07, gpuMinutes: 60, apiBoost: 10, alerts: null, drain: null, topUpBonus: 0, extra: "First in the queue for models and GPUs" },
  ] as AiTier[],
};

/** The tier that opens every model (Plus since 2026-11-26); every tier above it keeps that. */
export const FULL_TIER = AI_ACCESS.tiers.find((t) => t.id === "plus")!;
/** True for the tier that opens every model and every tier above it. */
export const hasFull = (t: AiTier | null | undefined) => !!t && t.minCoins >= FULL_TIER.minCoins;
/** What Credits add for this tier (the base markup without one). */
export const markupFor = (t: AiTier | null | undefined) => t?.markup ?? CREDITS_MARKUP;

/**
 * Invites: anyone brings someone without a tier; for INVITE.days after the first sign-in, the
 * inviter gets INVITE.share of our markup on what that person pays from Credits for models, as Credits (spent only,
 * never paid out). Paid by our margin on new revenue, so it never costs more than it brings.
 */
export const INVITE = { share: 0.2, days: 90 } as const;

/** Bonus on a Credits top-up for this tier (none without one). */
export const topUpBonusFor = (t: AiTier | null | undefined) => t?.topUpBonus ?? FREE_LEVEL.topUpBonus;
/** Wallets the drain alarm watches for this owner's tier; null = no limit. */
export const drainFor = (t: AiTier | null | undefined) => (t ? t.drain : FREE_LEVEL.drain);

/** The tier for a balance held through the whole window (the lowest balance of the last `holdDays` days). */
export function aiTier(heldCoins: number): AiTier | null {
  return [...AI_ACCESS.tiers].reverse().find((t) => heldCoins >= t.minCoins) ?? null;
}

/**
 * Free GPU time for Full holders: one machine at a time, up to `minutesPerDay` and `startsPerDay` a day per wallet,
 * all holders together at most `budgetUsdDay` a day; a machine stops itself when its time is up. `choices` are the
 * GPU types offered, each with the most an hour may cost us (a dearer quote is refused, never started).
 */
export const GPU_FREE = {
  // beta limits: short sessions and few machines keep the free time hard to abuse; raise them once it has run a while
  minutesPerDay: 30,
  startsPerDay: 3,
  budgetUsdDay: 1.5,
  maxAtOnce: 2,
  diskGb: 20,
  choices: [
    { id: "a40", label: "48 GB GPU", gpu: "NVIDIA A40", vram: 48, maxHourly: 0.7, line: "Big models, pictures and video" },
    { id: "4090", label: "24 GB fast GPU", gpu: "NVIDIA GeForce RTX 4090", vram: 24, maxHourly: 1.0, line: "Fastest for pictures and smaller models" },
    { id: "a100", label: "80 GB GPU", gpu: "NVIDIA A100 80GB PCIe", vram: 80, maxHourly: 2.3, line: "The biggest open models and training" },
  ],
  /**
   * What the machine opens to. Each is a ready program behind the same gate; the holder is signed in to it by the link.
   * The images and ports behind each live in the server's private provider module, not here.
   */
  apps: [
    { id: "images", label: "Pictures & video", app: "ComfyUI", line: "Make images and video in a visual editor. Models download from inside it." },
    { id: "chat", label: "Chat", app: "Open WebUI", line: "Chat with open models like Llama and Qwen, on your own GPU." },
    { id: "code", label: "Code", app: "Jupyter", line: "Python notebooks and a terminal, with a Start here notebook." },
  ],
  /** Shown as coming: the dearest cards, over the paid cap; every card under it rents from Credits. */
  soon: [
    { id: "h100", label: "80 GB fastest GPU", vram: 80, line: "Fast training and big models" },
    { id: "h200", label: "141 GB GPU", vram: 141, line: "The largest models, long context" },
    { id: "b200", label: "180 GB GPU", vram: 180, line: "The newest generation" },
  ],
} as const;
export type GpuChoice = (typeof GPU_FREE.choices)[number];

/** Paid GPU time from Credits: any signed-in wallet, the same machines and programs, billed by the minute from ready. */
export const GPU_PAID = {
  minutes: [15, 30, 60, 120, 240],
  maxAtOnce: 5,
  /** every GPU type the provider rents at or under this price an hour is open to rent from Credits; dearer ones are not */
  capHourly: 2,
  /** the smallest card worth renting */
  minVram: 16,
} as const;

/** Host a model: a Hugging Face model served on a rented GPU behind a private address, stopped when it goes quiet. */
export const GPU_MODEL = { idleMinutes: 15, maxMinutes: 240 } as const;

/**
 * Abuse guard for every machine. Nobody on its link (no request, no open window) for idleMinutes: it stops, the unused
 * time goes back. A GPU near full load while nobody uses the link is what mining looks like: stopped, and a second time
 * the wallet loses GPU access.
 */
export const GPU_GUARD = { busyPct: 90, quietMinutes: 10, idleMinutes: 20 } as const;

/** Rental priorities: the order a wallet ranks price, speed and data safety; it picks the cloud and the GPU order. */
export const GPU_PRIORITIES = ["price", "speed", "safety"] as const;
export type GpuPriority = (typeof GPU_PRIORITIES)[number];

/**
 * x402 for holders. A paid call costs less when the paying wallet holds a tier (its lowest balance of the last
 * AI_ACCESS.holdDays days plus locked coins): `off` is the share taken off the list price. A discounted call never goes
 * under `floor` dollars (or the list price, if that is lower), so every call still covers the gas we spend to settle it.
 * `burnShare` of the net x402 revenue (what was paid, minus the gas we spent settling it) buys $CORBEL on the market and
 * burns it, at most once every `burnEveryDays` days and only when that share reaches `burnMinUsd`; a smaller share waits
 * for the next week, so a burn never costs more in gas than it burns.
 */
export const X402_HOLDER = {
  off: { light: 0.1, plus: 0.2, full: 0.3, core: 0.4 } as Record<"light" | "plus" | "full" | "core", number>,
  floor: 0.004,
  burnShare: 0.5,
  burnMinUsd: 2,
  burnEveryDays: 7,
} as const;

/**
 * The paper league: every finished Agent Run counts for the ISO week (UTC) it ended in. A player's week score is the
 * average result of its runs, with at least `minRuns` runs and `minHours` paper hours; wallets the linker found to be
 * one person play as one. Prizes go only to a player holding at least the `minTier` tier when the week closes. Prizes
 * are services, never coins: Credits (spend only), a higher tier's limits for `boostDays` days, free x402 calls through
 * a Corbel key for `callsDays` days and a badge on the holder card. `growShare` of our net Credits markup of the week
 * is added to the Credits prizes, split by `split`. The month's best player by podium points (3/2/1) gets `monthCredits`.
 */
export const PAPER_LEAGUE = {
  minRuns: 3,
  minHours: 24,
  minTier: "light" as const,
  prizes: [
    { credits: 15, tier: "core" as const, calls: 2000, badge: "Champion" },
    { credits: 8, tier: "full" as const, calls: 1000, badge: "Podium" },
    { credits: 5, tier: "plus" as const, calls: 500, badge: "Podium" },
  ],
  boostDays: 7,
  callsDays: 30,
  growShare: 0.1,
  split: [0.5, 0.3, 0.2],
  /** the lowest markup any tier pays, so the markup we count as earned is never more than we earned */
  markupFloor: 0.07,
  monthCredits: 25,
  monthPoints: [3, 2, 1],
} as const;
