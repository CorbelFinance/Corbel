import { describe, expect, it } from "vitest";
import { leafOf, proofOf, rootOf, verify } from "@/lib/receipts";

const spends = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, wallet: `0x${String(i).padStart(40, "a")}`, kind: i % 2 ? "model" : "media", usd: 0.0123 * (i + 1), at: 1_796_000_000_000 + i }));

describe("receipts", () => {
  const leaves = spends.map(leafOf);
  const root = rootOf(leaves)!;

  it("proves every spend against the batch root, odd counts included", () => {
    for (let i = 0; i < leaves.length; i++) expect(verify(leaves[i]!, proofOf(leaves, i), root)).toBe(true);
  });

  it("a changed amount or wallet no longer proves", () => {
    const bad = leafOf({ ...spends[2]!, usd: spends[2]!.usd + 0.000001 });
    expect(verify(bad, proofOf(leaves, 2), root)).toBe(false);
    const other = leafOf({ ...spends[2]!, wallet: spends[3]!.wallet });
    expect(verify(other, proofOf(leaves, 2), root)).toBe(false);
  });

  it("one spend is its own root; no spend has none", () => {
    expect(rootOf([leaves[0]!])).toBe(leaves[0]);
    expect(proofOf([leaves[0]!], 0)).toEqual([]);
    expect(rootOf([])).toBeNull();
  });
});
