/**
 * Where AI & GPUs come from, said plainly: the models run on NEAR AI Cloud and the GPU machines on
 * the GPU host. Their own marks, linked to their own sites; nothing else of theirs is shown.
 */
const PARTNERS = [
  { name: "NEAR AI", what: "Chat models", href: "https://near.ai", icon: "/brand/partners/near.svg" },
  { name: "the GPU host", what: "Pictures, video, voice and GPUs", href: "https://www.hosted.io", icon: "/brand/partners/hosted.webp" },
] as const;

export function Providers({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      {PARTNERS.map((p) => (
        <a
          key={p.name}
          href={p.href}
          target="_blank"
          rel="noopener noreferrer"
          className="group inline-flex items-center gap-2 rounded-full border border-[#2e1f17] bg-[#120b08] py-1 pl-1 pr-3 text-[12.5px] text-muted transition-colors hover:border-[#6b4228] hover:text-text"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a 20px mark, no layout shift */}
          <img src={p.icon} alt="" width={20} height={20} className="h-5 w-5 rounded-md" />
          <span>
            {p.what} by <span className="font-semibold text-text">{p.name}</span>
          </span>
          <span aria-hidden className="text-[11px] opacity-60 transition-opacity group-hover:opacity-100">
            ↗
          </span>
        </a>
      ))}
    </div>
  );
}
