import { hostName, isSecure } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Invite cookie: read once at sign-in (api/auth/verify), where the wallet is tied to the holder who invited it. */
const INVITE_COOKIE = "corbel_inv";

/** GET /i/<holder wallet> → remembers who invited this visitor for 30 days and opens the AI chat. */
export async function GET(req: Request, ctx: { params: Promise<{ w: string }> }) {
  const w = (await ctx.params).w.toLowerCase();
  const to = new URL("/app/ai/chat", req.url);
  const h = new Headers({ location: to.pathname, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  const secure = isSecure(req);
  if (/^0x[0-9a-f]{40}$/.test(w)) h.append("set-cookie", `${hostName(INVITE_COOKIE, secure)}=${w}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure ? "; Secure" : ""}`);
  return new Response(null, { status: 307, headers: h });
}
