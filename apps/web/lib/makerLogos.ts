/**
 * AI makers whose own icon we serve (GET /api/maker-logo). The client asks only for these, so a maker without an
 * icon shows its monogram without a request that would answer 404.
 */
export const MAKER_DOMAINS: Record<string, string> = {
  openai: "openai.com",
  anthropic: "anthropic.com",
  google: "gemini.google.com",
  "x-ai": "x.ai",
  deepseek: "deepseek.com",
  "meta-llama": "meta.ai",
  meta: "meta.ai",
  mistralai: "mistral.ai",
  qwen: "qwen.ai",
  moonshotai: "moonshot.ai",
  "z-ai": "z.ai",
  nvidia: "nvidia.com",
  cohere: "cohere.com",
  amazon: "aws.amazon.com",
  perplexity: "perplexity.ai",
  minimax: "minimax.io",
  tencent: "hunyuan.tencent.com",
  xiaomi: "mi.com",
  baidu: "baidu.com",
  microsoft: "microsoft.com",
  ibm: "ibm.com",
  kuaishou: "klingai.com",
  bytedance: "seed.bytedance.com",
  runway: "runwayml.com",
  alibaba: "wan.video",
  luma: "lumalabs.ai",
  "black-forest-labs": "bfl.ai",
  heygen: "heygen.com",
  ideogram: "ideogram.ai",
  topaz: "topazlabs.com",
  magnific: "magnific.ai",
  suno: "suno.com",
  elevenlabs: "elevenlabs.io",
  sand: "sand.ai",
  clarity: "clarityai.co",
};

/**
 * Model names the catalogues give as the maker ("kling", "google veo", "chatgpt"...) mapped to the maker whose icon
 * they carry, so every model in a list shows its maker's icon.
 */
export const MAKER_ALIAS: Record<string, string> = {
  claude: "anthropic",
  chatgpt: "openai",
  "gpt image": "openai",
  gemini: "google",
  "google veo": "google",
  "nano banana": "google",
  grok: "x-ai",
  "grok imagine": "x-ai",
  kimi: "moonshotai",
  "zhipu ai": "z-ai",
  kling: "kuaishou",
  seedance: "bytedance",
  seedream: "bytedance",
  "hailuo minimax": "minimax",
  hailuo: "minimax",
  flux: "black-forest-labs",
  "flux 3 video": "black-forest-labs",
  wan: "alibaba",
  "wan video": "alibaba",
  happyhorse: "alibaba",
  "runway frames": "runway",
  "higgsfield soul": "higgsfield",
  "topaz astra": "topaz",
  "topaz ai": "topaz",
  "sand magi-2": "sand",
};
/** The key of the icon a maker name carries, or null when there is none. */
export function logoKey(maker: string): string | null {
  const m = maker.toLowerCase().trim();
  const k = MAKER_ALIAS[m] ?? m;
  return k in MAKER_DOMAINS ? k : null;
}
