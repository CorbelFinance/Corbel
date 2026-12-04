/**
 * Compute catalogue: AI models and GPUs with their live list prices, read from public catalogues on the server and
 * cached. No keys, nothing bought: these are the prices the market shows right now.
 */
import { gpuProvider } from "./gpuProvider";
import { keepSnap, loadSnap } from "./snapshot";

export type Model = {
  id: string;
  name: string;
  maker: string;
  ctx: number;
  /** dollars per 1M tokens */
  pin: number;
  pout: number;
  /** dollars per image when the model draws */
  pimg: number | null;
  in: string[];
  out: string[];
  created: number;
  about: string;
  kind: "text" | "code" | "image" | "audio" | "video" | "vision";
};
/** stock: the provider's own word on how many are free right now (Low, Medium, High); null when none is. */
export type Gpu = { id: string; name: string; vram: number; secure: number | null; community: number | null; lowest: number | null; stock?: string | null };

const OR = process.env.MODELS_API_URL ?? "";
const H = { "user-agent": "Mozilla/5.0", accept: "application/json" };
const G = globalThis as unknown as { __corbelCompute?: { models: { at: number; rows: Model[] } | null; gpus: { at: number; rows: Gpu[] } | null; busy: Set<string> } };
const box = (G.__corbelCompute ??= { models: loadSnap("models"), gpus: loadSnap("gpus"), busy: new Set() });

const per1M = (v: unknown) => (v == null || v === "" ? 0 : Math.max(0, Number(v) * 1e6));
function kindOf(id: string, out: string[], inp: string[]): Model["kind"] {
  if (out.includes("image")) return "image";
  if (out.includes("audio")) return "audio";
  if (out.includes("video")) return "video";
  if (/coder|codex|code|devstral|codestral/i.test(id)) return "code";
  if (inp.includes("image")) return "vision";
  return "text";
}

async function loadModels() {
  const r = await fetch(`${OR}/models`, { headers: H, signal: AbortSignal.timeout(25_000) });
  if (!r.ok) throw new Error(`models ${r.status}`);
  const j = (await r.json()) as { data: { id: string; name: string; context_length?: number; created?: number; description?: string; pricing?: Record<string, string>; architecture?: { input_modalities?: string[]; output_modalities?: string[] } }[] };
  const rows: Model[] = j.data
    .filter((m) => !m.id.endsWith(":free") && !m.id.startsWith("~") && !m.id.includes("/router"))
    .map((m) => {
      const inp = m.architecture?.input_modalities ?? ["text"];
      const out = m.architecture?.output_modalities ?? ["text"];
      const img = m.pricing?.image ? Number(m.pricing.image) : null;
      return {
        id: m.id,
        name: m.name.replace(/^[^:]+:\s*/, ""),
        maker: m.id.split("/")[0]!,
        ctx: m.context_length ?? 0,
        pin: per1M(m.pricing?.prompt),
        pout: per1M(m.pricing?.completion),
        // "image" on a model that only reads images is the price of an input image, not of a drawing; and on a drawing
        // model a figure under a tenth of a cent is a price per image token, not per picture: not shown as one
        pimg: img && img >= 0.001 && out.includes("image") ? img : null,
        in: inp,
        out,
        created: m.created ?? 0,
        about: (m.description ?? "").split(/(?<=\.)\s/)[0]!.slice(0, 200),
        kind: kindOf(m.id, out, inp),
      };
    });
  box.models = { at: Date.now(), rows };
  keepSnap("models", box.models);
}

async function loadGpus() {
  // the price list comes through the private provider module (lib/gpuProvider): no provider name or API in this code
  const p = await gpuProvider();
  if (!p?.prices) throw new Error("gpus: no provider");
  const rows: Gpu[] = (await p.prices()).sort((a, b) => Math.min(a.community ?? 1e9, a.secure ?? 1e9) - Math.min(b.community ?? 1e9, b.secure ?? 1e9));
  box.gpus = { at: Date.now(), rows };
  keepSnap("gpus", box.gpus);
}

/** Serve what is cached at once; refresh behind it when older than `ttl`. */
function refresh(key: "models" | "gpus", ttl: number) {
  const cur = box[key];
  if (cur && Date.now() - cur.at < ttl) return;
  if (box.busy.has(key)) return;
  box.busy.add(key);
  (key === "models" ? loadModels() : loadGpus())
    .catch((e) => console.error(`[compute] ${key}`, (e as Error).message))
    .finally(() => box.busy.delete(key));
}

export function models() {
  refresh("models", 30 * 60_000);
  const m = box.models;
  if (!m || !av.price.size) return m;
  // a model our provider runs is priced at what the provider charges us, never at a cheaper catalogue price
  // (2026-12-01: the catalogue showed Kimi K3 at $0.19 in, the provider charges $3.30)
  return { at: m.at, rows: m.rows.map((r) => { const p = av.price.get(norm(r.id)); return p ? { ...r, pin: p.pin, pout: p.pout } : r; }) };
}
export function gpus() {
  refresh("gpus", 10 * 60_000);
  return box.gpus;
}


/**
 * Which catalogue models our own provider runs: its /models list, read once an hour with the key from env
 * (AI_BASE_URL, AI_API_KEY). Names are matched loosely ("claude-opus-5.5" = "anthropic/claude-opus-5-5");
 * "uncensored" variants are never offered.
 */
type ProviderPrice = { pin: number; pout: number };
type ProviderModel = { id: string; pricing?: { prompt?: string | number; completion?: string | number; input?: number; output?: number } };
const AV = globalThis as unknown as { __corbelAvail?: { at: number; ids: Set<string>; route: Map<string, string>; price: Map<string, ProviderPrice>; busy: boolean; tried: number } };
/** The provider's own price per 1M tokens, when its /models list gives one (per-token strings, or per-1M numbers). */
function priceOf(m: ProviderModel): ProviderPrice | null {
  const p = m.pricing;
  if (!p) return null;
  const pin = p.prompt != null && p.prompt !== "" ? Number(p.prompt) * 1e6 : Number(p.input);
  const pout = p.completion != null && p.completion !== "" ? Number(p.completion) * 1e6 : Number(p.output);
  return Number.isFinite(pin) && Number.isFinite(pout) && (pin > 0 || pout > 0) ? { pin, pout } : null;
}
const norm = (s: string) => s.toLowerCase().replace(/^orig\//, "").replace(/^[a-z0-9-]+\//, "").replace(/\./g, "-").replace(/[^a-z0-9-]/g, "");
/** Fills the lookup from the provider's ids. */
function setAvail(a: { ids: Set<string>; route: Map<string, string>; price: Map<string, ProviderPrice> }, ids: string[], prices: [string, ProviderPrice][] = []) {
  a.ids = new Set(ids.map(norm));
  // the provider's own id for each model, to send requests under
  a.route = new Map();
  for (const id of ids) if (!a.route.has(norm(id))) a.route.set(norm(id), id);
  // two provider ids can land on one name: the dearer price wins, so we never charge under what we pay
  a.price = new Map();
  for (const [id, p] of prices) {
    const k = norm(id), cur = a.price.get(k);
    if (!cur || p.pin + p.pout > cur.pin + cur.pout) a.price.set(k, p);
  }
}
// the last list read is kept on disk, so a restart serves it at once instead of "0 open" while the first read is out
const av = (AV.__corbelAvail ??= (() => {
  const a = { at: 0, ids: new Set<string>(), route: new Map<string, string>(), price: new Map<string, ProviderPrice>(), busy: false, tried: 0 };
  const snap = loadSnap<{ at: number; ids: string[]; prices?: [string, ProviderPrice][]; base?: string }>("avail");
  // a list read from another provider is never served: its ids are not this provider's (2026-12-01, the switch from
  // the old provider kept its names for an hour)
  if (snap?.ids?.length && (snap.base ?? "") === (process.env.AI_BASE_URL ?? "")) {
    setAvail(a, snap.ids, snap.prices ?? []);
    a.at = snap.at;
  }
  return a;
})());
// an older process object from before prices were kept: give it an empty map
av.price ??= new Map();

let availing: Promise<void> | null = null;
function refreshAvail(): Promise<void> | null {
  const base = process.env.AI_BASE_URL, key = process.env.AI_API_KEY;
  if (!base || !key) return null;
  if (av.busy) return availing;
  if (Date.now() - av.at < 3600_000) return null;
  // after a failed read, wait a minute before the next one; the old list keeps serving meanwhile
  if (av.ids.size && Date.now() - av.tried < 60_000) return null;
  av.busy = true;
  av.tried = Date.now();
  availing = fetch(`${base.replace(/\/$/, "")}/models`, { headers: { authorization: `Bearer ${key}`, accept: "application/json" }, signal: AbortSignal.timeout(20_000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ data?: ProviderModel[] }>) : null))
    .then((j) => {
      // "uncensored" and "abliterated" variants are never offered
      const rows = (j?.data ?? []).filter((m) => !/uncensored|abliterated/i.test(m.id));
      const ids = rows.map((m) => m.id);
      // an empty or broken answer never wipes a list we already have
      if (!ids.length) return;
      const prices = rows.flatMap((m): [string, ProviderPrice][] => { const p = priceOf(m); return p ? [[m.id, p]] : []; });
      setAvail(av, ids, prices);
      av.at = Date.now();
      keepSnap("avail", { at: av.at, ids, prices, base });
      void probeChat(base, key);
    })
    .catch(() => undefined)
    .finally(() => (av.busy = false));
  return availing;
}
/** Waits (up to `ms`) for the first read of which models our provider runs, so a fresh server never answers empty. */
export async function availReady(ms = 9000) {
  if (av.ids.size) return;
  const p = refreshAvail();
  if (p) await Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
}

/** True when our provider runs this catalogue model. */
export function isAvailable(id: string) {
  refreshAvail();
  return av.ids.has(norm(id));
}
export const providerOn = () => !!process.env.AI_API_KEY && av.ids.size > 0;
/** The provider's id for a catalogue model we run, or null. */
export function providerModel(id: string) {
  refreshAvail();
  return av.route.get(norm(id)) ?? null;
}

/** Waits for the list of models we run to be read (after a restart it loads in the background). */
export async function modelsReady() {
  await refreshAvail();
}

/**
 * A panel of independent models for a second opinion: one per maker, in a fixed order of makers, up to `n`. Different
 * makers, so the answers do not share one training. Empty when none is open.
 */
export function panelModels(n = 4): string[] {
  refreshAvail();
  const ids = [...av.route.values()];
  const makers = [/claude|anthropic/i, /gpt-|openai/i, /gemini|google/i, /deepseek/i, /qwen/i, /grok|x-ai/i, /kimi|moonshot/i, /glm|z-ai/i, /llama|meta-/i, /mistral/i];
  const out: string[] = [];
  for (const re of makers) {
    // the maker's smaller, faster models first: a verdict needs a few words, not a long think
    const theirs = ids.filter((id) => re.test(id) && !/vision|embed|image|audio|tts|realtime|search|preview|thinking|reason|-r1|o1|o3/i.test(id));
    const pick = theirs.find((id) => /mini|flash|haiku|small|lite|8b|7b|turbo|chat/i.test(id)) ?? theirs[0];
    if (pick && !out.includes(pick)) out.push(pick);
    if (out.length >= n) break;
  }
  return out;
}

/**
 * Models that did not answer the last check. After every read of the list, one tiny request goes to each chat model
 * (a few tokens, well under a cent for all of them); a model that fails is hidden until a later check passes, so a
 * visitor never picks a model that is down at the provider.
 */
const DOWN = globalThis as unknown as { __corbelDown?: { ids: Set<string>; running: boolean; at: number } };
const down = (DOWN.__corbelDown ??= { ids: new Set<string>(), running: false, at: 0 });
async function probeChat(base: string, key: string) {
  if (down.running) return;
  down.running = true;
  try {
    const ids = [...av.route.values()].filter((id) => !NOT_CHAT.test(id));
    const failed = new Set<string>();
    for (let i = 0; i < ids.length; i += 6) {
      await Promise.all(
        ids.slice(i, i + 6).map(async (id) => {
          const ok = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
            method: "POST",
            headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
            body: JSON.stringify({ model: id, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 64 }),
            signal: AbortSignal.timeout(60_000),
          })
            .then((r) => r.ok)
            .catch(() => false);
          if (!ok) failed.add(norm(id));
        }),
      );
    }
    down.ids = failed;
    down.at = Date.now();
  } finally {
    down.running = false;
  }
}

/** Provider ids that are not chat models: filters, decision engines, embeddings, speech and pictures. */
const NOT_CHAT = /privacy-filter|embed|rerank|asr|ocr|whisper|tts|image|flux|uncensored|abliterated|^typesafe\/|^levanto\//i;
export type ChatModel = { id: string; name: string; maker: string; ctx: number; kind: Model["kind"]; pin: number; pout: number };
/**
 * Every chat model our provider runs, priced at what it charges us. The catalogue gives the name, maker and context
 * where it knows the model; a model only the provider lists gets a name made from its id. The id is the provider's own,
 * so what a visitor picks is exactly what is sent.
 */
export function providerChatModels(): ChatModel[] {
  refreshAvail();
  // the first check runs as soon as a list is there (also after a restart), then once an hour
  const base = process.env.AI_BASE_URL, key = process.env.AI_API_KEY;
  if (base && key && av.route.size && !down.running && Date.now() - down.at > 3600_000) void probeChat(base, key);
  const cat = new Map((box.models?.rows ?? []).map((r) => [norm(r.id), r]));
  const seen = new Set<string>();
  const out: ChatModel[] = [];
  for (const id of av.route.values()) {
    const k = norm(id);
    if (NOT_CHAT.test(id) || seen.has(k) || down.ids.has(k)) continue;
    const price = av.price.get(k);
    const c = cat.get(k);
    if (!price && !c) continue; // no price we can charge by: not offered
    seen.add(k);
    const maker = (id.split("/")[0] ?? "").toLowerCase().replace(/-ai$/, "").replace(/^qwen$/, "qwen");
    const name = c?.name ?? (id.split("/").pop() ?? id).replace(/-/g, " ").replace(/\b([a-z])/g, (x) => x.toUpperCase());
    out.push({ id, name, maker: c?.maker ?? maker, ctx: c?.ctx ?? 0, kind: c?.kind ?? "text", pin: price?.pin ?? c!.pin, pout: price?.pout ?? c!.pout });
  }
  return out;
}

/** Every provider model id we run (refreshes the list in the background). */
export function providerIds(): string[] {
  refreshAvail();
  return [...av.route.values()];
}

/** A small, fast model we run, for short machine-written briefs (launch watch). Null when none is open. */
export function briefModel() {
  refreshAvail();
  const ids = [...av.route.values()];
  for (const re of [/gpt-4o-mini|gpt-4\.1-mini|gpt-5-mini/i, /haiku/i, /flash/i, /llama.*(8b|70b)/i, /qwen/i, /mistral|deepseek/i]) {
    const hit = ids.find((id) => re.test(id));
    if (hit) return hit;
  }
  return ids[0] ?? null;
}
