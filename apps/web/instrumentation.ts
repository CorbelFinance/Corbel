/**
 * Runs once when the server starts. The token's transfer index (lib/sybil) feeds holder tiers and the reward
 * multipliers; it used to start only on the first sign-in after a restart, so a quiet day left it hours behind.
 * Starting it here keeps it current from boot (one pass every 15 minutes; the state lives on globalThis, so a later
 * startLinker() from a route never starts a second timer).
 */
/** Background parts switched off by name (CORBEL_OFF, comma list), for finding one that misbehaves on stage. */
const off = (name: string) => (process.env.CORBEL_OFF ?? "").split(",").map((x) => x.trim()).includes(name);

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // memory trail and relief first: a crash after this leaves a line that names what grew
  const { startMemWatch } = await import("./lib/memWatch");
  startMemWatch();
  // a web process (CORBEL_ROLE=web) only answers visitors: the scans, bots and sweeps run in the worker, which writes
  // what they find to disk for it (lib/role). A heavy scan can then never take the site down.
  const { role } = await import("./lib/role");
  if (role() === "web") {
    warmDefaults();
    return;
  }
  const { startLinker } = await import("./lib/sybil");
  if (!off("linker")) startLinker();
  // the Telegram bot answers in the group and posts the feed from boot, not from the first account visit
  const { startTelegram } = await import("./lib/telegram");
  if (!off("telegram")) startTelegram();
  // new pools as a digest for holders who asked, higher tiers first (lib/radarAlerts)
  const { startRadarAlerts } = await import("./lib/radarAlerts");
  if (!off("radar")) startRadarAlerts();
  const { startCrashTests } = await import("./lib/crashTest");
  if (!off("crash")) startCrashTests();
  // creator fees on Robinhood Chain, from the creator-fee escrow's events (lib/creatorFees)
  const { startCreatorFees } = await import("./lib/creatorFees");
  if (!off("creatorfees")) startCreatorFees();
  const { startFailedSells } = await import("./lib/failedSells");
  if (!off("failedsells")) startFailedSells();
  const { startWarmReads } = await import("./lib/warmReads");
  if (!off("warmreads")) startWarmReads();
  const { startElyWarm } = await import("./lib/elysiumWarm");
  if (!off("ely")) startElyWarm();
  const { startEarnLoop } = await import("./app/api/earn/route");
  if (!off("earn")) startEarnLoop();
  if (!off("boot")) warmOnBoot();
  warmExamples();
  if (!off("defaults")) warmDefaults();
  if (role() === "worker") startWorker();
}

/**
 * The worker starts at boot what a single process starts on first use, and asks its own shared tables every minute,
 * so their files on disk stay fresh for the web processes even when no visitor reaches the worker.
 */
const SHARED = ["/api/trending", "/api/stocks", "/api/stockmarket", "/api/stocks/reserves", "/api/lend", "/api/gap", "/api/earn", "/api/whales?min=1000", "/api/burns", "/api/ledger"];
async function startWorker() {
  const [{ startCreditsSweep }, { startGpuSweep }, { startMediaSweep }, { startWatchSweep }, { startWebhooks }] = await Promise.all([
    import("./lib/credits"),
    import("./lib/gpuRent"),
    import("./lib/mediaJobs"),
    import("./lib/watchEngine"),
    import("./lib/webhooks"),
  ]);
  if (!off("credits")) startCreditsSweep();
  if (!off("gpu")) startGpuSweep();
  if (!off("media")) startMediaSweep();
  if (!off("watch")) startWatchSweep();
  if (!off("webhooks")) startWebhooks();
  // half of the net x402 revenue to buy and burn $CORBEL, weekly; off until X402_BURN=1 (lib/x402Burn)
  const { startX402Burn } = await import("./lib/x402Burn");
  if (!off("x402burn")) startX402Burn();
  // the paper league: closed weeks settled, prizes given, podium sealed (lib/paperLeague)
  const { startPaperLeague } = await import("./lib/paperLeague");
  if (!off("league")) startPaperLeague();
  const a = process.argv, i = a.findIndex((x) => x === "-p" || x === "--port");
  const base = `http://127.0.0.1:${process.env.PORT ?? (i >= 0 ? a[i + 1] : null) ?? "3000"}`;
  let busy = false;
  const pass = async () => {
    if (busy) return;
    busy = true;
    try {
      const { internalHeaders } = await import("./lib/guard");
      for (const p of SHARED) await fetch(base + p, { headers: internalHeaders(), signal: AbortSignal.timeout(60_000) }).catch(() => null);
    } finally {
      busy = false;
    }
  };
  if (!off("shared")) setTimeout(() => {
    void pass();
    setInterval(() => void pass(), 60_000).unref?.();
  }, 30_000).unref?.();
}

/**
 * What a visitor sees first when opening a tool, kept ready all the time. Each answer is served from the last run while the next one runs (lib/swr.ts); this loop
 * makes sure there always is a last run, even when nobody visited for a while.
 */
const DEFAULTS: [string, number][] = [
  ["/api/quote?from=ETH&to=USDG&amount=0.1", 20_000],
  ["/api/quote?from=ETH&to=USDG&amount=1", 20_000],
  ["/api/split?token=0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1&amount=5000000&to=USDG", 60_000],
  ["/api/orders/book", 60_000],
  ["/api/swap/sell-many?demo=1", 60_000],
  ["/api/transparency", 120_000],
  ["/api/pads/brief", 300_000],
  ["/api/predict", 60_000],
];
/** Background interval with the owner's floor (lib/role bgEvery), read without importing the module at load. */
const bgEvery = (ms: number) => Math.max(ms, Number(process.env.BG_MIN_MS ?? 600_000) || 0);
function warmDefaults() {
  const a = process.argv, i = a.findIndex((x) => x === "-p" || x === "--port");
  const base = `http://127.0.0.1:${process.env.PORT ?? (i >= 0 ? a[i + 1] : null) ?? "3000"}`;
  for (const [p, every] of DEFAULTS) {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const { internalHeaders } = await import("./lib/guard");
        await fetch(base + p, { headers: internalHeaders(), signal: AbortSignal.timeout(170_000) }).catch(() => null);
      } finally {
        busy = false;
      }
    };
    setTimeout(() => {
      void tick();
      setInterval(() => void tick(), bgEvery(every)).unref?.();
    }, 20_000).unref?.();
  }
}

/**
 * The background refreshers (market, big swaps, trending, the CORBEL report, burns, stocks) start on their first
 * request. After a restart nobody should be that first request and wait: once the server listens, it asks its own
 * API once, one path at a time, and every refresher keeps itself going from there.
 */
const WARM = ["/api/net", "/api/trending", "/api/market?token=0x0bd7d308f8e1639fab988df18a8011f41eacad73&w=4", "/api/whales?min=1000", "/api/token?q=0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1", "/api/burns", "/api/stocks", "/api/rewards"];
function warmOnBoot() {
  const a = process.argv, i = a.findIndex((x) => x === "-p" || x === "--port");
  const port = process.env.PORT ?? (i >= 0 ? a[i + 1] : null) ?? "3000";
  setTimeout(async () => {
    // marked as the server's own: no visitor slot, and behind visitors in the RPC queue
    const { internalHeaders } = await import("./lib/guard");
    for (const p of WARM) await fetch(`http://127.0.0.1:${port}${p}`, { headers: internalHeaders(), signal: AbortSignal.timeout(120_000) }).catch(() => null);
  }, 8_000).unref?.();
}

/**
 * The address check and the X-ray open on examples: the three example addresses of the address check, and the busiest
 * wallets of the big-swaps feed that the X-ray offers. Each read takes up to a minute, so they are read here every eight
 * minutes and a visitor opening one gets the answer at once.
 */
const ADDRESS_EXAMPLES = ["0x8e649485f2800ec9cb8f1382c6b27c5cb7782f98", "0x0bd7d308f8e1639fab988df18a8011f41eacad73", "0x8366a39cc670b4001a1121b8f6a443a643e40951"];
function warmExamples() {
  const a = process.argv, i = a.findIndex((x) => x === "-p" || x === "--port");
  const base = `http://127.0.0.1:${process.env.PORT ?? (i >= 0 ? a[i + 1] : null) ?? "3000"}`;
  const get = async (p: string) => fetch(base + p, { headers: (await import("./lib/guard")).internalHeaders(), signal: AbortSignal.timeout(180_000) }).then((r) => r.json() as Promise<Record<string, unknown>>).catch(() => null);
  // a read answers 202 while it runs on; asking again joins the same run
  const settle = async (p: string) => {
    for (let n = 0; n < 6; n++) if (!(await get(p))?.pending) return;
  };
  const pass = async () => {
    // light while the node budget is small (BG_MIN_MS floor on): one example contract's logs kept coming back over
    // the answer cap, again and again (2 Dec 2026)
    if (Number(process.env.BG_MIN_MS ?? 600_000) > 0) return;
    for (const x of ADDRESS_EXAMPLES) await settle(`/api/address?a=${x}`);
    const w = (await get("/api/whales")) as { rows?: { who: string }[] } | null;
    const seen = new Set<string>();
    const busy = (w?.rows ?? []).map((r) => r.who.toLowerCase()).filter((x) => /^0x[0-9a-f]{40}$/.test(x) && !seen.has(x) && !!seen.add(x)).slice(0, 2);
    for (const x of busy) await settle(`/api/xray?address=${x}`);
  };
  if (!off("addresses")) setTimeout(() => {
    void pass();
    setInterval(() => void pass(), bgEvery(8 * 60_000)).unref?.();
  }, 60_000).unref?.();
  // the token report the terminal opens with, for the busiest tokens: one at a time, every 10 min, so a click on any
  // of them answers from a ready report
  const reports = async () => {
    const tr = (await get("/api/trending")) as { rows?: { token: string; symbol: string | null; volume: number }[] } | null;
    const skip = new Set(["ETH", "WETH", "USDG", "USDC"]);
    const top = (tr?.rows ?? []).filter((r) => r.volume > 0 && !skip.has((r.symbol ?? "").toUpperCase()) && /^0x[0-9a-fA-F]{40}$/.test(r.token)).sort((a, b) => b.volume - a.volume).slice(0, Number(process.env.BG_MIN_MS ?? 600_000) > 0 ? 2 : 12);
    // the terminal opens on WETH and the site's own token is asked for most: those two first
    for (const t of ["0x0bd7d308f8e1639fab988df18a8011f41eacad73", "0xaa1f4de6b9f7cdf11fb8aa97ce163d35d731cdb1", ...top.map((r) => r.token)]) await settle(`/api/token?q=${t}`);
  };
  if (!off("reports")) setTimeout(() => {
    void reports();
    setInterval(() => void reports(), 10 * 60_000).unref?.();
  }, 90_000).unref?.();
  // who holds the busiest tokens, so lists can show it without reading the chain per row: one at a time, every 12 min
  const holders = async () => {
    const tr = (await get("/api/trending")) as { rows?: { token: string; symbol: string | null; volume: number }[] } | null;
    const skip = new Set(["ETH", "WETH", "USDG", "USDC"]);
    const top = (tr?.rows ?? []).filter((r) => r.volume > 0 && !skip.has((r.symbol ?? "").toUpperCase()) && /^0x[0-9a-fA-F]{40}$/.test(r.token)).sort((a, b) => b.volume - a.volume).slice(0, Number(process.env.BG_MIN_MS ?? 600_000) > 0 ? 4 : 16);
    for (const r of top) await get(`/api/holders?token=${r.token}`);
  };
  if (!off("holders")) setTimeout(() => {
    void holders();
    setInterval(() => void holders(), 12 * 60_000).unref?.();
  }, 150_000).unref?.();
}
