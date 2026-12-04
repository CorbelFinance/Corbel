import { permanentRedirect } from "next/navigation";

/** Renamed to Guides on 2026-11-30: the old address keeps working. */
export default function UseCases() {
  permanentRedirect("/guides");
}
