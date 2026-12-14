import { describe, expect, it } from "vitest";
import { formatBillions } from "./amounts";

const dec = (v: number, d: number) => v.toFixed(d);
const units = { bn: "Md GH₵", mn: "M GH₵", na: "N/D" };

describe("formatBillions", () => {
  it("milliards au-delà de 1, millions en dessous", () => {
    expect(formatBillions(2.06074, dec, units)).toBe("2.1 Md GH₵");
    expect(formatBillions(184.5, dec, units)).toBe("185 Md GH₵");
    expect(formatBillions(0.0147, dec, units)).toBe("14.7 M GH₵");
    expect(formatBillions(-0.35113, dec, units)).toBe("-351 M GH₵");
    expect(formatBillions(0, dec, units)).toBe("0.0 Md GH₵");
  });
  it("sans unité millions (BRVM) ou valeur absente", () => {
    expect(formatBillions(0.0147, dec, { bn: "Mds FCFA", na: "N/D" })).toBe("0.0 Mds FCFA");
    expect(formatBillions(null, dec, units)).toBe("N/D");
  });
});
