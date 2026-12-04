import { createHash } from "node:crypto";
import { session } from "@/lib/auth";
import { keyOwner } from "@/lib/credits";
import { guardWait } from "@/lib/guard";
import { mediaFile } from "@/lib/mediaUpstream";
import { isthe GPU hostFile, rpFile } from "@/lib/hostedMedia";
import { mediaDb } from "@/lib/mediaStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/media/file?id=… → the finished picture, video or sound, streamed through this site so the browser never
 * learns where it was made. Only the wallet that asked for it can open it: signed in, or with its own model key
 * (Authorization: Bearer cm_…, for /api/v1/media).
 */
const TYPES: Record<string, string> = { image: "image/png", video: "video/mp4", audio: "audio/mpeg" };

export async function GET(req: Request) {
  const g = await guardWait(req, "assets");
  if ("blocked" in g) return g.blocked;
  try {
    const addr = session(req)?.address ?? keyOwner(req);
    if (!addr) return new Response("Sign in with your wallet, or send your model key.", { status: 401 });
    const id = new URL(req.url).searchParams.get("id") ?? "";
    const d = mediaDb();
    const job = d?.prepare("SELECT who, kind, file, type FROM jobs WHERE id = ?").get(id) as { who: string; kind: string; file: string | null; type: string | null } | undefined;
    const me = createHash("sha256").update(`corbel-media:${addr.toLowerCase()}`).digest("hex").slice(0, 32);
    if (!job?.file || job.who !== me) return new Response("Not found.", { status: 404 });
    // a the GPU host file comes from the GPU host's own file host; the rest from the old provider
    if (isthe GPU hostFile(job.file)) {
      const f = await rpFile(job.file).catch(() => null);
      if (!f || !f.ok || !f.body) return new Response("The file is not ready.", { status: 502 });
      const t = f.headers.get("content-type")?.split(";")[0] || TYPES[job.kind] || "application/octet-stream";
      const e = t.split("/")[1]?.replace("jpeg", "jpg").replace("mpeg", "mp3") ?? "bin";
      const len = f.headers.get("content-length");
      return new Response(f.body, { headers: { "content-type": t, ...(len ? { "content-length": len } : {}), "cache-control": "private, max-age=86400", "content-disposition": `inline; filename="corbel-${id.slice(0, 8)}.${e}"` } });
    }
    const r = await mediaFile(job.file).catch(() => null);
    if (!r || r.status >= 300) return new Response("The file is not ready.", { status: 502 });
    const type = r.headers["content-type"]?.split(";")[0] || TYPES[job.kind] || "application/octet-stream";
    const ext = type.split("/")[1]?.replace("jpeg", "jpg").replace("mpeg", "mp3") ?? "bin";
    return new Response(r.body, {
      headers: {
        "content-type": type,
        ...(r.headers["content-length"] ? { "content-length": r.headers["content-length"] } : {}),
        "cache-control": "private, max-age=86400",
        "content-disposition": `inline; filename="corbel-${id.slice(0, 8)}.${ext}"`,
      },
    });
  } finally {
    g.release();
  }
}
