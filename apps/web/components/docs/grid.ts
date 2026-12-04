/**
 * Column spans that fill every row, so a grid of cards never ends with an empty hole.
 * Wide screens: 3 columns, and 0, 1 or 2 cards are made two columns wide so the cells add up to a multiple of 3
 * (first card, and the last one when a second is needed). Tablets: 2 columns, the last card spans both when the
 * count is odd. One card alone takes the whole row.
 */
export function fillSpans(n: number): string[] {
  const wide = n <= 1 || n % 3 === 0 ? [] : n % 3 === 2 ? [0] : [0, n - 1];
  return Array.from({ length: n }, (_, i) => {
    if (n === 1) return "sm:col-span-2 lg:col-span-3";
    const c: string[] = [];
    const isWide = wide.includes(i);
    if (n % 2 === 1 && i === n - 1) c.push("sm:col-span-2");
    c.push(isWide ? "lg:col-span-2" : "lg:col-span-1");
    return c.join(" ");
  });
}
