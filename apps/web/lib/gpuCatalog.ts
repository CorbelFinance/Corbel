/**
 * The GPUs open to rent from Credits: every type the provider lists at or under GPU_PAID.capHourly an hour, with at
 * least GPU_PAID.minVram of memory. A wallet's rental priorities (price, speed, data safety, in its own order) pick the
 * cloud each machine runs in and the order the list is tried in when it asks for the best free machine.
 */
import { GPU_PAID, GPU_PRIORITIES, type GpuPriority } from "@corbel/config";
import { gpus, type Gpu } from "./compute";

export type PaidChoice = { id: string; gpu: string; label: string; vram: number; hourly: number; maxHourly: number; cloud: "SECURE" | "COMMUNITY"; speed: number; line: string; stock: string | null };

/** Rough speed rank of a card, fastest first; a card not listed sits in the middle. */
const SPEED: [RegExp, number][] = [
  [/B300|B200/i, 100],
  [/H200/i, 95],
  [/H100/i, 90],
  [/5090/i, 80],
  [/RTX PRO 6000|6000 Blackwell/i, 78],
  [/L40S/i, 75],
  [/4090/i, 72],
  [/A100/i, 70],
  [/MI300|MI325|MI350/i, 70],
  [/L40\b/i, 62],
  [/6000 Ada/i, 60],
  [/A40\b/i, 52],
  [/A6000/i, 50],
  [/3090/i, 48],
  [/5080|4080/i, 46],
  [/L4\b/i, 40],
  [/A5000|4500|4000/i, 36],
  [/A4000|A4500|2000/i, 30],
];
const speedOf = (name: string) => SPEED.find(([re]) => re.test(name))?.[1] ?? 45;

export const normPriorities = (x: unknown): GpuPriority[] => {
  const seen = new Set<GpuPriority>();
  for (const p of Array.isArray(x) ? x : typeof x === "string" ? x.split(",") : []) if ((GPU_PRIORITIES as readonly string[]).includes(String(p).trim())) seen.add(String(p).trim() as GpuPriority);
  for (const p of GPU_PRIORITIES) seen.add(p);
  return [...seen];
};

/** Secure cloud when data safety ranks above price; otherwise the cheaper of the two clouds the card is offered in. */
function priced(g: Gpu, order: GpuPriority[]): { hourly: number; cloud: "SECURE" | "COMMUNITY" } | null {
  const safetyFirst = order.indexOf("safety") < order.indexOf("price");
  if (safetyFirst) return g.secure ? { hourly: g.secure, cloud: "SECURE" } : null;
  if (g.community && (!g.secure || g.community < g.secure)) return { hourly: g.community, cloud: "COMMUNITY" };
  return g.secure ? { hourly: g.secure, cloud: "SECURE" } : null;
}

/** Every rentable card for this order of priorities, sorted by it. */
export function paidChoices(order: GpuPriority[] = [...GPU_PRIORITIES]): PaidChoice[] {
  const rows = gpus()?.rows ?? [];
  // a list that carries stock: only cards the provider has free right now (an older list without it shows them all)
  const knowsStock = rows.some((g) => g.stock !== undefined);
  const out: PaidChoice[] = [];
  for (const g of rows) {
    if (!g.vram || g.vram < GPU_PAID.minVram) continue;
    if (knowsStock && !g.stock) continue;
    const p = priced(g, order);
    if (!p || p.hourly > GPU_PAID.capHourly) continue;
    const speed = speedOf(g.name);
    out.push({
      id: g.id,
      gpu: g.id,
      label: `${g.name} · ${g.vram} GB`,
      vram: g.vram,
      hourly: p.hourly,
      // a machine whose real price comes back above this is refused and nothing is charged
      maxHourly: Math.round(Math.min(p.hourly * 1.1, GPU_PAID.capHourly * 1.1) * 100) / 100,
      cloud: p.cloud,
      speed,
      stock: g.stock ?? null,
      line: p.cloud === "SECURE" ? "Secure cloud: vetted data centres" : "Community cloud: lowest price, hosts vetted by the provider",
    });
  }
  const key: Record<GpuPriority, (c: PaidChoice) => number> = {
    price: (c) => c.hourly,
    speed: (c) => -c.speed,
    safety: (c) => (c.cloud === "SECURE" ? 0 : 1),
  };
  return out.sort((a, b) => {
    for (const p of order) {
      const d = key[p](a) - key[p](b);
      if (Math.abs(d) > 1e-9) return d;
    }
    return a.hourly - b.hourly;
  });
}

export const paidChoice = (id: string, order?: GpuPriority[]) => paidChoices(order).find((c) => c.id === id) ?? null;
