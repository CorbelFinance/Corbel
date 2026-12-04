/**
 * Half of the net x402 revenue buys $CORBEL on the market and burns it (X402_HOLDER).
 *
 * Revenue counted: every settled x402 payment from a wallet that is not ours, plus the paid Credits balance (never the
 * daily lock credit) that outside wallets spent on the same tools through a Corbel key. Net: minus the gas our wallet
 * spent settling those payments, at the ETH price of the hour. The share is X402_HOLDER.burnShare of that, and from it
 * the gas of the burn itself is taken too, so a burn never costs us more than the revenue it comes from.
 *
 * At most once every X402_HOLDER.burnEveryDays days, and only when the share reaches X402_HOLDER.burnMinUsd; a smaller
 * share waits for the next window (the window starts where the last burn ended). The wallet that receives the
 * payments (X402_KEY) swaps that many USDG for $CORBEL along the site's own best route, already run as if signed, then
 * calls burn() on the token for exactly what arrived: the supply goes down. Every step is a transaction kept here and
 * shown on /burn and the Pay per call page. Off until X402_BURN=1 on the server.
 */
import { X402_HOLDER } from "@corbel/config";
import { createWalletClient, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getClient, robinhood, RH } from "@corbel/data/chain";
import { store } from "./store";
import { USDG, isOurs, x402Db } from "./x402";
import { x402KeySpends } from "./credits";
import { internalRequest } from "./guard";

const db = () =>
  store(
    "x402burn",
    `CREATE TABLE IF NOT EXISTS burns (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, since INTEGER NOT NULL, upto INTEGER NOT NULL,
       calls INTEGER NOT NULL, paid REAL NOT NULL, gas REAL NOT NULL, share REAL NOT NULL, usdg REAL NOT NULL, coins REAL,
       swap_tx TEXT, burn_tx TEXT, burn_gas REAL, status TEXT NOT NULL, note TEXT);`,
  );

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function burn(uint256)"]);
const PAIR = parseAbi(["function getReserves() view returns (uint112, uint112, uint32)", "function token0() view returns (address)"]);
const FACTORY = parseAbi(["function getPair(address, address) view returns (address)"]);

const key = () => (/^0x[0-9a-fA-F]{64}$/.test(process.env.X402_KEY ?? "") ? (process.env.X402_KEY as Hex) : null);
const token = () => (/^0x[0-9a-fA-F]{40}$/.test(process.env.CORBEL_TOKEN ?? "") ? (process.env.CORBEL_TOKEN as Address) : null);
const r2 = (x: number) => Math.round(x * 100) / 100;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Dollars per ETH from the deepest WETH/USDG pair, or null. */
export async function ethUsd(): Promise<number | null> {
  const c = getClient(process.env.RPC_URL);
  if (!c) return null;
  try {
    const pair = await c.readContract({ address: RH.V2_FACTORY as Address, abi: FACTORY, functionName: "getPair", args: [RH.WETH as Address, RH.USDG as Address] });
    const [[a, b], t0] = await Promise.all([c.readContract({ address: pair, abi: PAIR, functionName: "getReserves" }), c.readContract({ address: pair, abi: PAIR, functionName: "token0" })]);
    const wethIs0 = t0.toLowerCase() === RH.WETH.toLowerCase();
    const eth = Number(wethIs0 ? a : b) / 1e18, usd = Number(wethIs0 ? b : a) / 1e6;
    return eth > 0 ? usd / eth : null;
  } catch {
    return null;
  }
}

/** Where the current window starts: the end of the last burn that went through. */
const windowStart = () => (db()?.prepare("SELECT MAX(upto) AS t FROM burns WHERE status = 'done'").get() as { t: number | null } | undefined)?.t ?? 0;
const lastDone = () => (db()?.prepare("SELECT MAX(at) AS t FROM burns WHERE status = 'done'").get() as { t: number | null } | undefined)?.t ?? 0;

/** The revenue of the open window and the share that will be burned, with the ETH price used. */
export function pending(eth: number | null, now = Date.now()) {
  const since = windowStart();
  const rows = (x402Db()?.prepare("SELECT payer, value, gas FROM paid WHERE tx IS NOT NULL AND at > ? AND at <= ?").all(since, now) ?? []) as { payer: string; value: string; gas: string | null }[];
  const out = rows.filter((r) => !isOurs(r.payer));
  const viaKeys = x402KeySpends(since).filter((r) => !isOurs(r.wallet));
  const paid = out.reduce((a, r) => a + Number(r.value) / 1e6, 0) + viaKeys.reduce((a, r) => a + r.usd, 0);
  // a payment settled before gas was recorded counts at the gas a settle costs today (86k gas at 0.02 gwei)
  const gasEth = out.reduce((a, r) => a + (r.gas ? Number(r.gas) / 1e18 : 86_000 * 0.02e-9), 0);
  const gas = eth ? gasEth * eth : 0;
  const net = Math.max(0, paid - gas);
  const share = net * X402_HOLDER.burnShare;
  return { since, upto: now, calls: out.length + viaKeys.length, paid: r6(paid), gas: r6(gas), net: r6(net), share: r6(share), ready: share >= X402_HOLDER.burnMinUsd };
}

/** The public record: the rule, the open window and every burn with its transactions. */
export async function x402BurnState() {
  const eth = await ethUsd();
  const burns = (db()?.prepare("SELECT at, calls, paid, gas, share, usdg, coins, swap_tx, burn_tx, status, note FROM burns ORDER BY at DESC LIMIT 52").all() ?? []) as Record<string, unknown>[];
  return {
    rule: { share: X402_HOLDER.burnShare, minUsd: X402_HOLDER.burnMinUsd, everyDays: X402_HOLDER.burnEveryDays, on: process.env.X402_BURN === "1" },
    open: pending(eth),
    burned: burns.filter((b) => b.status === "done").reduce((a, b) => a + Number(b.coins ?? 0), 0),
    burns,
  };
}

const G = globalThis as unknown as { __x402Burn?: { busy: boolean; timer?: ReturnType<typeof setInterval> } };
const box = (G.__x402Burn ??= { busy: false });

/** One burn if the window is due and the share is big enough. Returns what happened, for the log and the tests. */
export async function burnOnce(opts: { force?: boolean } = {}): Promise<{ status: string; note?: string; burn?: Hex }> {
  const k = key(), t = token(), d = db();
  if (!k || !t || !d || !process.env.RPC_URL) return { status: "off", note: "X402_KEY, CORBEL_TOKEN or the chain is missing" };
  if (box.busy) return { status: "busy" };
  if (!opts.force && Date.now() - lastDone() < X402_HOLDER.burnEveryDays * 86_400_000) return { status: "not due" };
  // a burn that failed half way may have spent USDG already: nothing runs again by itself until a person has looked
  const stuck = d.prepare("SELECT 1 FROM burns WHERE status = 'failed' AND at > ?").get(lastDone());
  if (stuck && !opts.force) return { status: "held", note: "the last burn failed; check it, then run with force" };
  box.busy = true;
  const eth = await ethUsd();
  const p = pending(eth);
  const row = (status: string, note: string, extra: Partial<{ usdg: number; coins: number; swap: string; burn: string; burnGas: number }> = {}) =>
    d.prepare("INSERT INTO burns (at, since, upto, calls, paid, gas, share, usdg, coins, swap_tx, burn_tx, burn_gas, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(Date.now(), p.since, p.upto, p.calls, p.paid, p.gas, p.share, extra.usdg ?? 0, extra.coins ?? null, extra.swap ?? null, extra.burn ?? null, extra.burnGas ?? null, status, note);
  try {
    if (!eth) return { status: "waiting", note: "no ETH price" };
    if (!p.ready) return { status: "waiting", note: `share $${r2(p.share)} is under $${X402_HOLDER.burnMinUsd}` };
    const c = getClient(process.env.RPC_URL)!;
    const me = privateKeyToAccount(k);
    const w = createWalletClient({ account: me, chain: robinhood, transport: http(process.env.RPC_URL) });
    // what the burn itself costs in gas (approve, swap, burn: about 600k at today's price) comes out of the share
    const gasPrice = await c.getGasPrice();
    const burnGasUsd = (Number(gasPrice * 600_000n) / 1e18) * eth;
    const usdg = Math.floor((p.share - burnGasUsd) * 1e6) / 1e6;
    const held = Number(await c.readContract({ address: USDG, abi: ERC20, functionName: "balanceOf", args: [me.address] })) / 1e6;
    if (held < usdg) return { status: "waiting", note: `the paid wallet holds $${r2(held)} USDG, the share is $${r2(usdg)}` };
    const mod = await import("@/app/api/swap/plan/route");
    const qs = new URLSearchParams({ from: USDG, to: t, amount: usdg.toFixed(6), wallet: me.address, slippage: "0.02" });
    const res = await mod.GET(internalRequest(`/api/swap/plan?${qs}`));
    const j = (await res.json()) as { plan?: { steps: { to: string; data: Hex; value: string }[]; simulated: { ok: boolean; reason: string | null } }; error?: string };
    if (!j.plan?.simulated.ok) {
      row("failed", `no route: ${j.error ?? j.plan?.simulated.reason ?? "unknown"}`.slice(0, 200), { usdg });
      return { status: "failed", note: "no route" };
    }
    const before = await c.readContract({ address: t, abi: ERC20, functionName: "balanceOf", args: [me.address] });
    let swapTx: Hex | null = null;
    let spentWei = 0n;
    for (const s of j.plan.steps) {
      const tx = await w.sendTransaction({ to: s.to as Address, data: s.data, value: BigInt(s.value || 0) });
      const r = await c.waitForTransactionReceipt({ hash: tx, timeout: 60_000 });
      spentWei += r.gasUsed * r.effectiveGasPrice;
      if (r.status !== "success") throw new Error(`step reverted: ${tx}`);
      swapTx = tx;
    }
    const got = (await c.readContract({ address: t, abi: ERC20, functionName: "balanceOf", args: [me.address] })) - before;
    if (got <= 0n) throw new Error("the swap brought no $CORBEL");
    await c.simulateContract({ account: me, address: t, abi: ERC20, functionName: "burn", args: [got] });
    const burnTx = await w.writeContract({ address: t, abi: ERC20, functionName: "burn", args: [got] });
    const br = await c.waitForTransactionReceipt({ hash: burnTx, timeout: 60_000 });
    spentWei += br.gasUsed * br.effectiveGasPrice;
    if (br.status !== "success") throw new Error(`burn reverted: ${burnTx}`);
    row("done", "", { usdg, coins: Number(got) / 1e18, swap: swapTx ?? undefined, burn: burnTx, burnGas: r6((Number(spentWei) / 1e18) * eth) });
    return { status: "done", burn: burnTx };
  } catch (e) {
    row("failed", String((e as Error).message ?? e).split("\n")[0]!.slice(0, 200));
    return { status: "failed", note: String((e as Error).message ?? e).slice(0, 120) };
  } finally {
    box.busy = false;
  }
}

/** The worker checks every six hours whether a burn is due. Off until X402_BURN=1. */
export function startX402Burn() {
  if (process.env.X402_BURN !== "1" || box.timer) return;
  const tick = () => void burnOnce().then((r) => r.status !== "not due" && console.log("[x402burn]", r.status, r.note ?? r.burn ?? ""));
  box.timer = setInterval(tick, 6 * 3_600_000);
  box.timer.unref?.();
  setTimeout(tick, 120_000).unref?.();
}

/** The x402 burns that went through, as rows of the /burn ledger. */
export function x402BurnRows(): { at: number; by: "x402"; eth: null; coins: number; tx: string; record: null }[] {
  const rows = (db()?.prepare("SELECT at, coins, burn_tx FROM burns WHERE status = 'done' AND burn_tx IS NOT NULL").all() ?? []) as { at: number; coins: number; burn_tx: string }[];
  return rows.map((r) => ({ at: r.at, by: "x402" as const, eth: null, coins: r.coins, tx: r.burn_tx, record: null }));
}
