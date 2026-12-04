import type { MetadataRoute } from "next";
import { BRAND, FLAGS, LAYERS } from "@corbel/config";
import { DOCS } from "@/components/docs/pages";
import { USE_CASES } from "@/components/docs/useCases";

const BASE = `https://${BRAND.domains.site}`;
const LEGAL = ["terms", "privacy", "risk", "cookies"];

/** Public pages only. App tabs are listed for layers that are open (preview or live). */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = ["", "/docs", ...DOCS.map((d) => `/docs/${d.slug}`), "/guides", ...USE_CASES.map((u) => `/guides/${u.slug}`), "/roadmap", "/burn", "/changelog", "/accuracy", "/thesis", "/analytics", "/security", "/status", ...LAYERS.map((l) => `/layers/${l.id}`), ...LEGAL.map((d) => `/legal/${d}`)];
  // addresses that only redirect (proxy.ts) are never listed: a sitemap names the pages themselves
  const moved = new Set(["/app/trade/noeth", "/app/trust/creator", "/app/trust/address"]);
  const app = LAYERS.filter((l) => FLAGS[l.id] === "preview" || FLAGS[l.id] === "live").flatMap((l) => l.tabs.map((t) => `/app/${l.id}/${t.id}`)).filter((p) => !moved.has(p));
  return [...site, ...app, "/app/predict", "/app/portfolio"].map((p) => ({ url: `${BASE}${p}` }));
}
