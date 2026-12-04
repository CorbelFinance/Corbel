import { permanentRedirect } from "next/navigation";

// old links to /faq land on the docs (2026-11-30: 404)
export default function Faq() {
  permanentRedirect("/docs");
}
