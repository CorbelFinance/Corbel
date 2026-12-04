/**
 * Pictures, video and voice from the GPU host Public Endpoints (2026-12-01, owner: models only from NEAR AI and the GPU host).
 * One request starts a job (POST /v2/<slug>/run); its status (GET /v2/<slug>/status/<id>) gives the file's address and
 * what the GPU host charged for it, which is what the wallet pays plus its tier's markup. Key: GPU_MEDIA_KEY (Serverless
 * endpoints only). This first set starts from words alone; models that start from a file come next.
 */
import type { MediaKind, MediaModel, MediaOption } from "./mediaCatalog";

const API = process.env.GPU_HOST_API_URL ?? "";
const key = () => process.env.GPU_MEDIA_KEY ?? "";
export const hostedOn = () => /^[A-Za-z0-9_]{20,}$/.test(key());

type Opts = Record<string, string | number>;
export type RpModel = MediaModel & {
  provider: "hosted";
  slug: string;
  /** the most this run can cost in dollars, before the GPU host names the real price */
  most: (o: Opts, chars: number) => number;
  input: (prompt: string, o: Opts) => Record<string, unknown>;
};

const SHAPE_PX: Record<string, [number, number]> = { "1:1": [1024, 1024], "16:9": [1280, 720], "9:16": [720, 1280], "4:3": [1024, 768], "3:4": [768, 1024] };
const SHAPE_IMG: MediaOption = { id: "aspect_ratio", label: "Shape", values: Object.keys(SHAPE_PX), default: "1:1" };
const star = (o: Opts) => { const [w, h] = SHAPE_PX[String(o.aspect_ratio)] ?? [1024, 1024]; return `${w}*${h}`; };
const mp = (o: Opts) => { const [w, h] = SHAPE_PX[String(o.aspect_ratio)] ?? [1024, 1024]; return (w * h) / 1e6; };
const LEN = (values: number[], d: number): MediaOption => ({ id: "duration", label: "Length", values, default: d, unit: "s" });
const RES = (values: string[], d: string): MediaOption => ({ id: "resolution", label: "Quality", values, default: d });
const secs = (o: Opts, d: number) => Number(o.duration ?? d) || d;

const img = (slug: string, label: string, maker: string, line: string, most: RpModel["most"], input: RpModel["input"], options: MediaOption[] = [SHAPE_IMG], seconds = 20): RpModel => ({
  provider: "hosted", slug, id: `rp:${slug}`, kind: "image", label, maker, line, ai: "hosted", type: slug, options, cost: most, most, input, seconds,
});
const vid = (slug: string, label: string, maker: string, line: string, most: RpModel["most"], input: RpModel["input"], options: MediaOption[], seconds = 120): RpModel => ({
  provider: "hosted", slug, id: `rp:${slug}`, kind: "video", label, maker, line, ai: "hosted", type: slug, options, cost: most, most, input, seconds,
});

export const RP_MODELS: RpModel[] = [
  // pictures from words; prices from the GPU host's model pages (2026-12-01), the real one comes back with each result
  img("black-forest-labs-flux-1-schnell", "Flux Schnell", "black-forest-labs", "Fast drafts, the cheapest picture", (o) => 0.0024 * mp(o) * 1.2, (p, o) => { const [w, h] = SHAPE_PX[String(o.aspect_ratio)] ?? [1024, 1024]; return { prompt: p, width: w, height: h, num_inference_steps: 4 }; }),
  img("black-forest-labs-flux-1-dev", "Flux Dev", "black-forest-labs", "Detailed pictures that follow the prompt", (o) => 0.02 * mp(o) * 1.2, (p, o) => { const [w, h] = SHAPE_PX[String(o.aspect_ratio)] ?? [1024, 1024]; return { prompt: p, width: w, height: h }; }),
  img("z-image-turbo", "Z-Image Turbo", "alibaba", "Fast, sharp and cheap", () => 0.005, (p, o) => ({ prompt: p, size: star(o).replace("1280*720", "1280*720") })),
  img("p-image-t2i", "P-Image", "pruna", "Very fast, improves the prompt itself", () => 0.005, (p, o) => ({ prompt: p, aspect_ratio: String(o.aspect_ratio) })),
  img("qwen-image-t2i", "Qwen Image", "qwen", "Best at writing text inside the picture", () => 0.02, (p, o) => ({ prompt: p, size: star(o) })),
  img("seedream-v4-t2i", "Seedream 4.0", "bytedance", "High-end pictures, rich detail", () => 0.027, (p, o) => ({ prompt: p, size: star(o) })),
  img("wan-2-6-t2i", "WAN 2.6 Image", "alibaba", "Open model, 1024 pictures", () => 0.03, (p, o) => ({ prompt: p, size: ({ "1:1": "1024*1024", "4:3": "1024*768" } as Record<string, string>)[String(o.aspect_ratio)] ?? "1024*1024" }), [{ id: "aspect_ratio", label: "Shape", values: ["1:1", "4:3"], default: "1:1" }]),
  // video from words
  vid("tdq07exynr7zux", "Seedance 2.5", "bytedance", "Video with sound, up to 1080p", (o) => ({ "480p": 0.18, "720p": 0.36, "1080p": 0.9 })[String(o.resolution)]! * secs(o, 5), (p, o) => ({ prompt: p, duration: secs(o, 5), resolution: String(o.resolution), generate_audio: true }), [LEN([5, 8, 10], 5), RES(["480p", "720p", "1080p"], "480p")], 150),
  vid("wan-2-6-t2v", "WAN 2.6 Video", "alibaba", "Open model, 5 to 15 seconds", (o) => (String(o.resolution) === "1080p" ? 0.15 : 0.1) * secs(o, 5) * 1.5, (p, o) => ({ prompt: p, duration: secs(o, 5), size: String(o.resolution) === "1080p" ? "1920*1080" : "1280*720" }), [LEN([5, 10], 5), RES(["720p", "1080p"], "720p")]),
  vid("vidu-q3-t2v", "Vidu Q3", "vidu", "Video with sound", (o) => 0.15 * secs(o, 5), (p, o) => ({ prompt: p, duration: secs(o, 5), resolution: String(o.resolution), generate_audio: true }), [LEN([4, 5, 8], 5), RES(["540p", "720p", "1080p"], "720p")]),
  vid("p-video", "Pruna Video", "pruna", "The cheapest video", (o) => (String(o.resolution) === "1080p" ? 0.04 : 0.02) * secs(o, 5), (p, o) => ({ prompt: p, duration: secs(o, 5), resolution: String(o.resolution) }), [LEN([5, 8, 10], 5), RES(["720p", "1080p"], "720p")], 90),
  vid("minimax-hailuo-02-std", "Hailuo 02", "minimax", "6 or 10 second clips", (o) => (secs(o, 6) >= 10 ? 0.56 : 0.23), (p, o) => ({ prompt: p, duration: secs(o, 6) }), [LEN([6, 10], 6)]),
  // voice
  {
    provider: "hosted", slug: "minimax-speech-02-hd", id: "rp:minimax-speech-02-hd", kind: "audio", label: "MiniMax Speech HD", maker: "minimax", line: "Natural speech with emotion",
    ai: "hosted", type: "minimax-speech-02-hd", options: [], seconds: 20, maxPrompt: 3000,
    cost: (_o, n) => 0.05 * Math.max(1, n) / 1000, most: (_o, n) => 0.05 * Math.max(1, n) / 1000, input: (p) => ({ prompt: p }),
  },
  {
    provider: "hosted", slug: "chatterbox-turbo", id: "rp:chatterbox-turbo", kind: "audio", label: "Chatterbox Turbo", maker: "resemble", line: "Fast speech, 20 voices",
    ai: "hosted", type: "chatterbox-turbo", seconds: 15, maxPrompt: 2000,
    options: [{ id: "voice", label: "Voice", values: ["lucy", "brian", "laura", "ethan", "chloe", "gordon", "evelyn", "walter"], default: "lucy" }],
    // about 15 characters a second of speech
    cost: (_o, n) => 0.001 * Math.max(5, n / 15), most: (_o, n) => 0.001 * Math.max(5, n / 15) * 1.5, input: (p, o) => ({ prompt: p, voice: String(o.voice ?? "lucy"), format: "wav" }),
  },
];

export const rpModel = (id: string) => RP_MODELS.find((m) => m.id === id) ?? null;

const H = () => ({ authorization: `Bearer ${key()}`, "content-type": "application/json" });

/** Starts a job; returns the reference kept with it ("<slug>|<job id>"). */
export async function rpStart(m: RpModel, prompt: string, o: Opts): Promise<string> {
  const r = await fetch(`${API}/${m.slug}/run`, { method: "POST", headers: H(), body: JSON.stringify({ input: m.input(prompt, o) }), signal: AbortSignal.timeout(60_000) });
  const j = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!r.ok || !j.id) throw new Error(`${r.status} ${String(j.error ?? "").slice(0, 160)}`);
  return `${m.slug}|${j.id}`;
}

type Out = { result?: string; image_url?: string; video_url?: string; audio_url?: string; cost?: number } | string | null;
/** The job's state; when done, the file's address, its kind and what the GPU host charged. */
export async function rpStatus(ref: string): Promise<{ state: "working" } | { state: "done"; file: string; type: string; cost: number | null } | { state: "failed"; why: string }> {
  const [slug, id] = ref.split("|");
  const r = await fetch(`${API}/${slug}/status/${id}`, { headers: H(), signal: AbortSignal.timeout(30_000) });
  const j = (await r.json().catch(() => ({}))) as { status?: string; output?: Out; error?: string };
  if (j.status === "COMPLETED") {
    const o = j.output;
    const file = typeof o === "string" ? o : (o?.result ?? o?.image_url ?? o?.video_url ?? o?.audio_url ?? "");
    if (!file) return { state: "failed", why: "The model finished without a file." };
    const ext = file.split("?")[0]!.split(".").pop()!.toLowerCase();
    const type = /mp4|mov|webm/.test(ext) ? "video" : /mp3|wav|ogg|flac/.test(ext) ? "audio" : "image";
    return { state: "done", file, type, cost: typeof o === "object" && o && typeof o.cost === "number" ? o.cost : null };
  }
  if (j.status === "FAILED" || j.status === "CANCELLED" || j.status === "TIMED_OUT") return { state: "failed", why: "The model could not make this. Try another prompt or model." };
  return { state: "working" };
}

/**
 * the GPU host hands finished files out from its own hosts and from its CDN (seen 2026-12-01: Qwen Image and MiniMax Speech
 * came from d2h7xmz5gqybh9.cloudfront.net). Only these are ever fetched.
 */
const FILE_HOSTS = new Set(["d2h7xmz5gqybh9.cloudfront.net"]);
export const isthe GPU hostFile = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (/(^|\.)hosted\.(ai|io|net)$/.test(u.hostname) || FILE_HOSTS.has(u.hostname));
  } catch {
    return false;
  }
};

/** The finished file, fetched for the visitor. */
export async function rpFile(url: string) {
  if (!isthe GPU hostFile(url)) throw new Error("not a the GPU host file");
  return fetch(url, { signal: AbortSignal.timeout(120_000) });
}

export const rpKinds = (): MediaKind[] => [...new Set(RP_MODELS.map((m) => m.kind))];
