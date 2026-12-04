import { permanentRedirect } from "next/navigation";
import { USE_CASES } from "@/components/docs/useCases";

/** Renamed to Guides on 2026-11-30: each old address sends to its guide. */
export const dynamicParams = false;

export function generateStaticParams() {
  return USE_CASES.map((u) => ({ slug: u.slug }));
}

export default async function UseCase({ params }: { params: Promise<{ slug: string }> }) {
  permanentRedirect(`/guides/${(await params).slug}`);
}
