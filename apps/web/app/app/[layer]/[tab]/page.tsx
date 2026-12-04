import { notFound } from "next/navigation";
import { FACTS, FLAGS, LAYERS, factText, layerById, type FactKey } from "@corbel/config";
import { Rich } from "@corbel/ui";
import { PageHead } from "@/components/v2/PageHead";
import { toolOf } from "@/components/v2/nav";
import { SoonGate } from "@/components/app/SoonGate";

/** Tabs that describe contracts not deployed yet: shown behind an "opens soon" card. */
const SOON = new Set(["alerts", "launch-dashboard", "shield-rules"]);
/** Closed tools whose data must not load even behind the blur. */
// the stock desk: it only reads the shared stock list (lib/stockDesk)
const HIDDEN = new Set<string>([]);
import { TabWidget } from "@/components/app/Widgets";

export const dynamicParams = false;
export function generateStaticParams() {
  return LAYERS.flatMap((l) => l.tabs.map((t) => ({ layer: l.id, tab: t.id })));
}

export async function generateMetadata({ params }: { params: Promise<{ layer: string; tab: string }> }) {
  const { layer, tab } = await params;
  const l = layerById(layer);
  const t = l?.tabs.find((x) => x.id === tab);
  if (!l || !t) return {};
  // each tab its own description: its first line of copy (facts filled in), else the tab named inside its layer
  const first = t.body[0]?.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (k in FACTS ? factText(k as FactKey) : "")).trim();
  return { title: `${l.name} · ${t.label}`, description: first ? `${t.label}: ${first}` : `${t.label} in Corbel ${l.name}: ${l.title}` };
}

export default async function TabPage({ params }: { params: Promise<{ layer: string; tab: string }> }) {
  const { layer, tab } = await params;
  const l = layerById(layer);
  const t = l?.tabs.find((x) => x.id === tab);
  if (!l || !t) notFound();
  const status = FLAGS[l.id];
  // tools that are the page: no page title or intro above them, like a trading app
  const app = !!t.widget && t.widget !== "steps";
  const path = `/app/${l.id}/${t.id}`;
  const hit = toolOf(path);
  const soon = status === "soon" || (!!t.widget && SOON.has(t.widget));
  // trade and stocks screens start with the tool itself (stocks carry their own workspace bar), like a trading app
  const trading = (l.id === "trade" || l.id === "stocks") && app && !soon;
  // pages outside the menu (a layer's overview or risk page) keep their own title and first line
  const line = hit ? undefined : (t.body[0]?.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (k in FACTS ? factText(k as FactKey) : "")) ?? l.title);
  return (
    // Agents wear violet as their own colour, as AI wears orange
    <div className={l.id === "agents" ? "agents-zone" : l.id === "trade" ? "trade-zone" : undefined}>
      {/* one head for every tool: where you are, the name, one line, its modes and the trust line;
          trade screens start with the tool itself, like every trading terminal, and keep the trust line in the status bar */}
      {trading ? <h1 className="sr-only">{t.label}</h1> : <PageHead path={path} title={hit ? undefined : t.label} line={line} risks={t.id === "risk" ? [] : l.risks} status={soon ? "soon" : status === "preview" ? "preview" : "live"} />}

      <section aria-label={t.label} className="mt-0">
        {!app && t.body.length > 1 && (
          <div className="mt-2 max-w-2xl space-y-2 text-base leading-relaxed text-muted [&_strong]:font-medium [&_strong]:text-text">
            {t.body.slice(1).map((b) => (
              <p key={b}>
                <Rich text={b} />
              </p>
            ))}
          </div>
        )}
        {t.widget && (
          <div className={app ? "mt-2" : "mt-6"}>
            {status === "soon" || SOON.has(t.widget) ? (
              <SoonGate name={t.label === "Overview" ? l.name : t.label} line={l.title} what={t.body} docs={`/layers/${l.id}`}>
                {HIDDEN.has(t.widget) ? <div className="min-h-[34rem] border border-line" /> : <TabWidget kind={t.widget} layer={l} />}
              </SoonGate>
            ) : (
              <TabWidget kind={t.widget} layer={l} />
            )}
          </div>
        )}
        {t.empty && (
          <div className="dots mt-8 flex min-h-48 items-center justify-center border border-dashed border-line p-8 text-center">
            <p className="font-medium text-xs uppercase tracking-[0.08em] text-muted">{t.empty}</p>
          </div>
        )}
      </section>

    </div>
  );
}
