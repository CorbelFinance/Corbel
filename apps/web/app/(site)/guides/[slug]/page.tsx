import { notFound } from "next/navigation";
import { UseCasePage } from "@/components/docs/Hub";
import { USE_CASES, caseBySlug } from "@/components/docs/useCases";

export const dynamicParams = false;

export function generateStaticParams() {
  return USE_CASES.map((u) => ({ slug: u.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const u = caseBySlug((await params).slug);
  if (!u) return {};
  return { title: u.title, description: `${u.line} ${u.goal}`.slice(0, 158) };
}

export default async function Guide({ params }: { params: Promise<{ slug: string }> }) {
  const u = caseBySlug((await params).slug);
  if (!u) notFound();
  return <UseCasePage u={u} />;
}
