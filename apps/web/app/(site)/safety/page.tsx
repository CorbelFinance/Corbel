import { permanentRedirect } from "next/navigation";

// old links to /safety land on the security page (2026-11-30: 404)
export default function Safety() {
  permanentRedirect("/security");
}
