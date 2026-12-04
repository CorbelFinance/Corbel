/**
 * Check · failed sells counted. Every few minutes the transactions sent to the chain's two public swap routers (the
 * V2 router and the Universal Router) are read from the explorer, newest first, down to the last one already seen.
 * Each is decoded for the coin it pays in: a swap that pays in a token is a sell of that token. Kept for 7 days with
 * whether it went through. For a token the check then says how many sells reached the routers, how many reverted, and
 * from how many wallets. Many sells reverting while buys go through is how a token that cannot be sold shows itself
 * in the wild, before any simulation. Needs EXPLORER_KEY; without it the count stays empty and says so. The collector
 * runs in the worker only (lib/role); the count is read from disk by any process.
 */
import { decodeAbiParameters, decodeFunctionData, parseAbi, type Hex } from "viem";
import { RH } from "@corbel/data/chain";
import { RH_UR } from "./rhSwap";
import { store } from "./store";
import { bgEvery, runsJobs } from "./role";

const EVERY = 5 * 60_000;
const KEEP = 7 * 86_400;
const MAX_PAGES = 25;
/** coins a sell is paid out in, never counted as "the token sold" */
const BASES = new Set([String(RH.WETH).toLowerCase(), String(RH.USDG).toLowerCase(), "0x0000000000000000000000000000000000000000"]);

const db = () =>
  store(
    "failedsells",
    `CREATE TABLE IF NOT EXISTS sells (tx TEXT PRIMARY KEY, token TEXT NOT NULL, wallet TEXT NOT NULL, t INTEGER NOT NULL, ok INTEGER NOT NULL, reason TEXT);
     CREATE INDEX IF NOT EXISTS sells_tok ON sells (token, t);
     CREATE TABLE IF NOT EXISTS seen (router TEXT PRIMARY KEY, block INTEGER NOT NULL);`,
  );

const V2_ABI = parseAbi([
  "function swapExactTokensForTokens(uint256,uint256,address[],address,uint256)",
  "function swapTokensForExactTokens(uint256,uint256,address[],address,uint256)",
  "function swapExactTokensForETH(uint256,uint256,address[],address,uint256)",
  "function swapTokensForExactETH(uint256,uint256,address[],address,uint256)",
  "function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)",
  "function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)",
]);
const UR_ABI = parseAbi(["function execute(bytes,bytes[],uint256)", "function execute(bytes,bytes[])"]);

const lc = (a: string) => a.toLowerCase();
const word = (data: Hex, i: number) => `0x${data.slice(2 + i * 64, 2 + (i + 1) * 64)}` as Hex;
const addrAt = (data: Hex, i: number) => lc(`0x${word(data, i).slice(26)}`);

/** The token a router call pays in, when it is not a base coin: that call is a sell of it. Null for buys and others. */
export function soldToken(to: string, input: Hex): string | null {
  const pick = (a: string | null | undefined) => (a && !BASES.has(lc(a)) ? lc(a) : null);
  try {
    if (lc(to) === lc(String(RH.V2_ROUTER))) {
      const { args } = decodeFunctionData({ abi: V2_ABI, data: input });
      return pick((args[2] as readonly string[])[0]);
    }
    if (lc(to) !== lc(RH_UR)) return null;
    const { args } = decodeFunctionData({ abi: UR_ABI, data: input });
    const commands = args[0] as Hex;
    const inputs = args[1] as readonly Hex[];
    for (let i = 0; i < (commands.length - 2) / 2; i++) {
      const cmd = parseInt(commands.slice(2 + i * 2, 4 + i * 2), 16) & 0x3f;
      const inp = inputs[i];
      if (!inp) continue;
      if (cmd === 0x08 || cmd === 0x09) {
        // V2_SWAP_EXACT_IN / OUT: (recipient, amount, amount, address[] path, payerIsUser)
        const [, , , path] = decodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "bool" }], inp);
        const t = pick(path[0]);
        if (t) return t;
      } else if (cmd === 0x00 || cmd === 0x01) {
        // V3_SWAP_EXACT_IN: path starts with the coin in; EXACT_OUT: the path is reversed, the coin in is last
        const [, , , path] = decodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }], inp);
        const t = pick(cmd === 0x00 ? `0x${path.slice(2, 42)}` : `0x${path.slice(-40)}`);
        if (t) return t;
      } else if (cmd === 0x10) {
        // V4_SWAP: (bytes actions, bytes[] params)
        const [actions, params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], inp);
        for (let k = 0; k < (actions.length - 2) / 2; k++) {
          const a = parseInt(actions.slice(2 + k * 2, 4 + k * 2), 16);
          const p = params[k];
          if (!p) continue;
          let t: string | null = null;
          // SWAP_EXACT_IN_SINGLE / OUT_SINGLE: a struct with bytes inside, so word 0 is its offset; then the pool key
          // (currency0, currency1, fee, tickSpacing, hooks) and zeroForOne
          if (a === 0x06 || a === 0x08) t = pick(BigInt(word(p, 6)) === 1n ? addrAt(p, 1) : addrAt(p, 2));
          // SWAP_EXACT_IN: (currencyIn, PathKey[] path, ...) behind an offset
          else if (a === 0x07) t = pick(addrAt(p, 1));
          // SETTLE / SETTLE_ALL: the coin paid into the pool manager
          else if (a === 0x0b || a === 0x0c) t = pick(addrAt(p, 0));
          if (t) return t;
        }
      }
    }
  } catch {
    // not a swap this reads
  }
  return null;
}

type Item = { hash: string; status?: string; result?: string; revert_reason?: unknown; block_number?: number; timestamp?: string; raw_input?: string; from?: { hash?: string }; to?: { hash?: string } };

const G = globalThis as unknown as { __corbelFailedSells?: { busy: boolean; at: number; timer: ReturnType<typeof setInterval> | null } };
const st = (G.__corbelFailedSells ??= { busy: false, at: 0, timer: null });

async function collect() {
  const key = process.env.EXPLORER_KEY ?? process.env.XCHECK_BS_KEY;
  const d = db();
  if (!key || !d || st.busy) return;
  st.busy = true;
  try {
    const put = d.prepare("INSERT OR IGNORE INTO sells (tx, token, wallet, t, ok, reason) VALUES (?, ?, ?, ?, ?, ?)");
    for (const router of [lc(String(RH.V2_ROUTER)), lc(RH_UR)]) {
      const last = (d.prepare("SELECT block FROM seen WHERE router = ?").get(router) as { block: number } | undefined)?.block ?? 0;
      let top = last;
      let next = "";
      for (let page = 0; page < MAX_PAGES; page++) {
        const r = await fetch(`${process.env.EXPLORER_API_URL ?? ""}/4663/api/v2/addresses/${router}/transactions?filter=to${next}&apikey=${key}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) break;
        const j = (await r.json()) as { items?: Item[]; next_page_params?: Record<string, string | number> | null };
        let done = false;
        for (const it of j.items ?? []) {
          const b = it.block_number ?? 0;
          top = Math.max(top, b);
          if (b <= last) {
            done = true;
            break;
          }
          if (!it.raw_input || !it.status || !it.from?.hash) continue;
          const tok = soldToken(router, it.raw_input as Hex);
          if (!tok) continue;
          const t = it.timestamp ? Math.floor(Date.parse(it.timestamp) / 1000) : Math.floor(Date.now() / 1000);
          const reason = it.status === "ok" ? null : typeof it.revert_reason === "string" ? it.revert_reason.slice(0, 120) : (it.result ?? "reverted").slice(0, 120);
          put.run(lc(it.hash), tok, lc(it.from.hash), t, it.status === "ok" ? 1 : 0, reason);
        }
        // the first run only reads a few pages back; later runs read down to the last block seen
        if (done || !j.next_page_params || (!last && page >= 3)) break;
        next = "&" + new URLSearchParams(Object.entries(j.next_page_params).map(([k, v]) => [k, String(v)])).toString();
      }
      d.prepare("INSERT OR REPLACE INTO seen (router, block) VALUES (?, ?)").run(router, top);
    }
    d.prepare("DELETE FROM sells WHERE t < ?").run(Math.floor(Date.now() / 1000) - KEEP);
    st.at = Date.now();
  } catch {
    // the next round tries again
  } finally {
    st.busy = false;
  }
}

/** Starts the collector once per process. */
export function startFailedSells() {
  if (st.timer || !runsJobs() || !(process.env.EXPLORER_KEY ?? process.env.XCHECK_BS_KEY)) return;
  st.timer = setInterval(() => void collect(), bgEvery(EVERY));
  st.timer.unref?.();
  void collect();
}

export type SellCount = { token: string; hours: number; sells: number; failed: number; wallets: number; failedWallets: number; lastFailed: number | null; reasons: { reason: string; n: number }[]; since: number | null; on: boolean };

/** Sells of a token that reached the public routers in the last `hours`, and how many reverted. */
export function sellCount(token: string, hours = 24): SellCount {
  const on = !!(process.env.EXPLORER_KEY ?? process.env.XCHECK_BS_KEY);
  const d = db();
  const tok = lc(token);
  const from = Math.floor(Date.now() / 1000) - hours * 3600;
  const empty: SellCount = { token: tok, hours, sells: 0, failed: 0, wallets: 0, failedWallets: 0, lastFailed: null, reasons: [], since: null, on };
  if (!d) return empty;
  const s = d.prepare("SELECT COUNT(*) AS n, SUM(ok = 0) AS f, COUNT(DISTINCT wallet) AS w, COUNT(DISTINCT CASE WHEN ok = 0 THEN wallet END) AS fw, MAX(CASE WHEN ok = 0 THEN t END) AS lf FROM sells WHERE token = ? AND t >= ?").get(tok, from) as { n: number; f: number | null; w: number; fw: number; lf: number | null };
  const reasons = d.prepare("SELECT reason, COUNT(*) AS n FROM sells WHERE token = ? AND t >= ? AND ok = 0 GROUP BY reason ORDER BY n DESC LIMIT 3").all(tok, from) as { reason: string; n: number }[];
  const since = (d.prepare("SELECT MIN(t) AS lo FROM sells").get() as { lo: number | null }).lo;
  return { token: tok, hours, sells: s.n, failed: s.f ?? 0, wallets: s.w, failedWallets: s.fw, lastFailed: s.lf ? s.lf * 1000 : null, reasons, since: since ? since * 1000 : null, on };
}
