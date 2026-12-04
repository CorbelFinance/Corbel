import { BakeOff } from "@/components/compute/BakeOff";
import { notFound } from "next/navigation";
import { PageHead } from "@/components/v2/PageHead";
import { Chat } from "@/components/compute/Chat";
import { Credits } from "@/components/compute/Credits";
import { GpuRent } from "@/components/compute/GpuRent";
import { GpuDesk } from "@/components/compute/GpuDesk";
import { Gpus } from "@/components/compute/Gpus";
import { Models } from "@/components/compute/Models";
import { ModelsVerdict } from "@/components/compute/ModelsVerdict";
import { Studio } from "@/components/compute/Studio";
import { Providers } from "@/components/compute/Providers";

/** Compute: AI models and GPUs at live market prices, paid from one balance. Its own look, apart from trading. */
const TABS = [
  { id: "studio", label: "Studio", line: "Pick a task" },
  { id: "chat", label: "Chat", line: "Talk to a model" },
  { id: "models", label: "Models", line: "Compare providers" },
  { id: "gpus", label: "GPUs", line: "Rent a machine" },
  { id: "credits", label: "Credits", line: "Lock, burn or top up" },
] as const;
type Id = (typeof TABS)[number]["id"];
const RISKS = [
  "Prices are list prices from public catalogues and change without notice.",
  "A model can be slow, down or wrong. Check what it tells you before you act on it.",
  "Credits are spent only: what you top up or burn for them never comes back. Burned $CORBEL is gone for good.",
];

export const dynamicParams = false;
export function generateStaticParams() {
  return TABS.map((t) => ({ tab: t.id }));
}
export async function generateMetadata({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params;
  const t = TABS.find((x) => x.id === tab);
  return t
    ? {
        title: `AI · ${t.label}`,
        description: "AI models and GPUs at live prices, paid from one balance on Robinhood Chain.",
      }
    : {};
}

export default async function ComputePage({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params;
  const t = TABS.find((x) => x.id === tab);
  if (!t) notFound();
  return (
    <>
      <PageHead path={`/app/ai/${t.id}`} title={t.id === "studio" ? "Models by task" : undefined} risks={RISKS} />
      {t.id !== "chat" && <Providers className="mt-3" />}
      {(t.id === "models" || t.id === "studio") && (
        <div className="mt-4 xl:mt-0">
          <ModelsVerdict />
        </div>
      )}
      <div
        className={t.id === "chat" ? "" : t.id === "models" || t.id === "studio" ? "mt-4" : "mt-4 xl:mt-0"}
      >
        {
          (
            {
              studio: <Studio />,
              chat: <Chat />,
              models: (
                <>
                  <Models />
                  <BakeOff />
                </>
              ),
              gpus: (
                <div className="space-y-4">
                  <GpuDesk />
                  <GpuRent />
                  <Gpus />
                </div>
              ),
              credits: <Credits />,
            } as Record<Id, React.ReactNode>
          )[t.id]
        }
      </div>
    </>
  );
}
