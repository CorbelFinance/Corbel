import { describe, expect, it } from "vitest";
import { health, level, loanAlert, type Loan } from "../lib/loanWatch";

// the liquidation alert: health maths, the steps, and each step said once per fall
const loan = (h: number): Loan => ({ market: "0x1", symbol: "TSLA", collateral: 2, debt: 300, price: 250, lltv: 0.625, health: h, liqPrice: 240 });

describe("liquidation alert", () => {
  it("computes health and the liquidation price from collateral, oracle price, LLTV and debt", () => {
    const h = health(2, 250, 0.625, 300);
    expect(h.health).toBeCloseTo(1.0417, 3);
    expect(h.liqPrice).toBeCloseTo(240, 6);
    expect(health(2, 250, 0.625, 0).health).toBe(Infinity);
  });
  it("puts health in steps: fine, warn under 1.10, danger under 1.03", () => {
    expect([level(1.5), level(1.09), level(1.02)]).toEqual([0, 1, 2]);
  });
  it("speaks once per step on the way down and re-arms above 1.15", () => {
    const warn = loanAlert(loan(1.08), 0);
    expect(warn?.said).toBe(1);
    expect(warn?.text).toMatch(/Getting close to liquidation: your TSLA loan has health 1\.08.*liquidation at \$240/);
    expect(loanAlert(loan(1.07), 1)).toBeNull();
    expect(loanAlert(loan(1.02), 1)?.said).toBe(2);
    expect(loanAlert(loan(1.02), 2)).toBeNull();
    expect(loanAlert(loan(1.12), 2)).toBeNull();
    expect(loanAlert(loan(1.2), 2)).toEqual({ text: "", said: 0 });
    expect(loanAlert(loan(1.08), 0)?.said).toBe(1);
  });
});
