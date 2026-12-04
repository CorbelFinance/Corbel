import { NextResponse, type NextRequest } from "next/server";
import { elyAllowed } from "./lib/net";

/**
 * The page Content Security Policy, with a fresh nonce for every request. Scripts run only from this origin or with
 * this request's nonce (Next.js adds it to its own scripts; the layout adds it to ours), so injected inline code never
 * runs. connect-src 'self': a page can only talk to our own /api. Styles keep inline values (style attributes).
 * Data answers under /api carry a stricter policy of their own (next.config.ts).
 */
export function proxy(request: NextRequest) {
  // Elysium closed to this visitor: its APIs answer 404, its page goes to the overview, a chosen Elysium is reset
  const ely = elyAllowed(request.headers);
  const path = request.nextUrl.pathname;
  if (!ely && path.startsWith("/api/elysium")) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (!ely && path.startsWith("/app/elysium")) return NextResponse.redirect(new URL("/app/overview", request.url));
  if (path.startsWith("/api/")) return NextResponse.next();
  // Swap without ETH lives inside Swap now: the old address opens Swap with gas paid in the stablecoin
  if (path === "/app/trade/noeth") return NextResponse.redirect(new URL("/app/trade/quote?gasless=1", request.url));
  // Creator dossier and Address live in Corbel Check now: the old addresses open the same mode, query kept
  if (path === "/app/trust/creator" || path === "/app/trust/address") {
    const u = new URL("/app/trust/check", request.url);
    request.nextUrl.searchParams.forEach((v, k) => u.searchParams.set(k, v));
    u.searchParams.set("mode", path.endsWith("creator") ? "creator" : "address");
    return NextResponse.redirect(u);
  }
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // the read-only widgets under /embed/ are made to sit inside other sites; every other page refuses to be framed
    path.startsWith("/embed/") ? "frame-ancestors *" : "frame-ancestors 'none'",
    "frame-src 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  // the switcher shows Elysium only where the server opens it; a closed visitor never keeps it as the chosen network
  if (request.cookies.get("corbel_ely")?.value !== (ely ? "1" : "0")) res.cookies.set("corbel_ely", ely ? "1" : "0", { path: "/", sameSite: "lax", maxAge: 86_400 });
  if (!ely && request.cookies.get("corbel_net")?.value === "elysium") res.cookies.set("corbel_net", "robinhood", { path: "/", sameSite: "lax", maxAge: 31_536_000 });
  return res;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|brand/|fonts/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
    // Elysium's own APIs, closed with the network
    { source: "/api/elysium/:path*" },
  ],
};
