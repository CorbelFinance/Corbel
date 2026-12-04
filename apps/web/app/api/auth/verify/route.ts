import { hostName, isSecure, readCookie, sameOrigin, sessionCookie, verifySignIn } from "@/lib/auth";
import { bindInvite } from "@/lib/credits";
import { signedIn } from "@/lib/stats";
import { guardWait } from "@/lib/guard";
import { deviceCookie, noteVisit, startLinker } from "@/lib/sybil";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST /api/auth/verify {message, signature} → sets the session cookie when the signed message checks out. */
export async function POST(req: Request) {
  const g = await guardWait(req, "auth");
  if ("blocked" in g) return g.blocked;
  try {
    if (!sameOrigin(req)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
    const body = (await req.json().catch(() => null)) as { message?: unknown; signature?: unknown } | null;
    if (typeof body?.message !== "string" || typeof body.signature !== "string") return Response.json({ error: "Malformed sign-in." }, { status: 400 });
    const host = req.headers.get("host") ?? "";
    const r = await verifySignIn(body.message, body.signature, host);
    if ("error" in r) return Response.json({ error: r.error }, { status: 401 });
    signedIn(r.address);
    noteVisit(req, r.address);
    startLinker();
    const h = new Headers({ "cache-control": "no-store" });
    h.append("set-cookie", sessionCookie(r.address, isSecure(req)));
    const dev = deviceCookie(req, isSecure(req));
    if (dev) h.append("set-cookie", dev);
    // an invite link was opened before: tie this wallet to the holder once (refused for old, holder or linked wallets)
    const inv = readCookie(req, hostName("corbel_inv", isSecure(req)));
    if (inv) {
      try {
        bindInvite(r.address, inv);
      } catch {}
      h.append("set-cookie", `${hostName("corbel_inv", isSecure(req))}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isSecure(req) ? "; Secure" : ""}`);
    }
    return Response.json({ address: r.address }, { headers: h });
  } finally {
    g.release();
  }
}
