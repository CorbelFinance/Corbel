import { DocsHub } from "@/components/docs/Hub";

export const metadata = {
  title: "Docs",
  description: "Every Corbel tool, explained by area: a picture of each, when to use it, how to use it step by step and what every number on its screen means.",
};

export default function DocsIndex() {
  return <DocsHub />;
}
