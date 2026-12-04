"use client";

import { cx } from "@corbel/ui";

/** A wallet's own mark: a mirrored 6×6 pattern in two hues taken from the address, the same everywhere it appears. */
export function AddrMark({ address, size = 40, className }: { address: string; size?: number; className?: string }) {
  const a = address.toLowerCase().replace(/^0x/, "");
  const h1 = parseInt(a.slice(0, 6), 16) % 360;
  const h2 = (h1 + 40 + (parseInt(a.slice(6, 8), 16) % 140)) % 360;
  const cells: { x: number; y: number; c: string }[] = [];
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 3; x++) {
      const n = parseInt(a[(y * 3 + x) % a.length] ?? "0", 16);
      if (n % 3 === 0) continue;
      const c = n % 3 === 1 ? `hsl(${h1} 70% 62%)` : `hsl(${h2} 60% 48%)`;
      cells.push({ x, y, c }, { x: 5 - x, y, c });
    }
  return (
    <svg viewBox="0 0 6 6" width={size} height={size} aria-hidden className={cx("shrink-0 rounded-[10px]", className)} style={{ background: `hsl(${h1} 30% 11%)` }} shapeRendering="crispEdges">
      {cells.map((c, i) => (
        <rect key={i} x={c.x + 0.08} y={c.y + 0.08} width={0.84} height={0.84} rx={0.12} fill={c.c} />
      ))}
    </svg>
  );
}
