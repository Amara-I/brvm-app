import { describe, expect, it } from "vitest";
import { XOF_PER_EUR, indicativeFcfa } from "@/lib/markets/fx";
import { amountToFcfa, eurCrossToFcfaDisplay, eurCrossToFcfaExact } from "./fx";
import { portfolioCurrencyOf, splitByCurrency } from "@/lib/portfolio/currency";

describe("conversion FCFA indicative par devise (GHS, NGN)", () => {
  it("GH₵ → FCFA : montant × 655,957 / (GH₵ par EUR), jamais arrondi à l'exact", () => {
    const ghsPerEur = 12.5;
    expect(amountToFcfa(10, "GHS", ghsPerEur)).toBeCloseTo((10 * XOF_PER_EUR) / ghsPerEur);
    expect(eurCrossToFcfaExact(10, ghsPerEur)).toBeCloseTo(524.7656);
    expect(eurCrossToFcfaDisplay(10, ghsPerEur)).toBe(indicativeFcfa(10, ghsPerEur));
    expect(eurCrossToFcfaDisplay(10, ghsPerEur)).toBe(525);
  });
  it("le taux d'une devise ne sert jamais à une autre : taux absent → null (ligne exclue), FCFA inchangé", () => {
    expect(amountToFcfa(10, "GHS", null)).toBeNull();
    expect(amountToFcfa(1000, "NGN", null)).toBeNull();
    expect(amountToFcfa(1234, "XOF", null)).toBe(1234);
    expect(amountToFcfa(Number.NaN, "GHS", 12)).toBeNull();
  });
  it("portefeuille : une ligne GSE est en GHS, séparée du FCFA et du naira", () => {
    expect(portfolioCurrencyOf({ exchange: "GSE", currency: "GHS" })).toBe("GHS");
    expect(portfolioCurrencyOf({ exchange: "GSE" })).toBe("GHS");
    const split = splitByCurrency(
      [
        { id: "a", exchange: "BRVM" },
        { id: "b", exchange: "NGX" },
        { id: "c", exchange: "GSE" },
      ],
      (row) => portfolioCurrencyOf(row),
    );
    expect(split.XOF.map((r) => r.id)).toEqual(["a"]);
    expect(split.NGN.map((r) => r.id)).toEqual(["b"]);
    expect(split.GHS.map((r) => r.id)).toEqual(["c"]);
  });
});
