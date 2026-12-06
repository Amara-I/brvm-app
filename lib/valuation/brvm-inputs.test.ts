import { describe, expect, it } from "vitest";
import { buildBrvmInputs, type BrvmRawCompany } from "./brvm-inputs";

function raw(over: Partial<BrvmRawCompany> = {}): BrvmRawCompany {
  return {
    ticker: "SNTS",
    name: "Sonatel",
    sector: "Télécommunications",
    shares: 1_000_000_000,
    price: 4100,
    income: [
      { year: 2023, netIncome: 331.75 },
      { year: 2024, netIncome: 393.66 },
      { year: 2025, netIncome: 413.59 },
    ],
    ratios: [
      { year: 2021, per: 15.37, pbRatio: null, roe: null },
      { year: 2022, per: 13.91, pbRatio: null, roe: null },
      { year: 2023, per: 11.7, pbRatio: null, roe: null },
      { year: 2024, per: 9.86, pbRatio: 2.16, roe: 30.88 },
      { year: 2025, per: 9.38, pbRatio: 1.87, roe: 29.56 },
    ],
    currentPbr: 1.87,
    currentRoe: 29.56,
    currentDebtRatio: 28.78,
    dividends: { 2024: 1655, 2025: 1800 },
    ...over,
  };
}

describe("entrées BRVM", () => {
  it("BPA = résultat × 1e9 / titres restatés ; ANPA = résultat / ROE", () => {
    const { inputs, samples } = buildBrvmInputs([raw()], 2026);
    const i = inputs[0];
    expect(i.epsHistory.find((r) => r.year === 2025)?.value).toBeCloseTo(413.59, 2);
    expect(i.bvpsSource).toBe("equity");
    expect(i.bvps).toBeCloseTo((413.59 / 0.2956) * 1e9 / 1e9, 2);
    expect(i.otherFairValues.some((f) => f.method === "HIST_PE")).toBe(true);
    expect(samples[0].group).toBe("others");
    expect(samples[0].peTimesPb).toBeGreaterThan(0);
  });

  it("sans ROE : ANPA déduit du PBR courant (fiabilité moindre)", () => {
    const { inputs } = buildBrvmInputs([raw({ ratios: [], currentRoe: null })], 2026);
    expect(inputs[0].bvpsSource).toBe("pbr");
    expect(inputs[0].bvps).toBeCloseTo(4100 / 1.87, 6);
  });

  it("sans nombre de titres : pas de BPA", () => {
    const { inputs, samples } = buildBrvmInputs([raw({ shares: null, currentPbr: null })], 2026);
    expect(inputs[0].epsHistory).toEqual([]);
    expect(inputs[0].bvps).toBeNull();
    expect(samples[0].peTimesPb).toBeNull();
  });

  it("PER historique aberrant (< 3) ignoré", () => {
    const { inputs } = buildBrvmInputs(
      [raw({ ratios: [2021, 2022, 2023].map((year) => ({ year, per: 0.9, pbRatio: null, roe: null })) })],
      2026,
    );
    expect(inputs[0].otherFairValues.some((f) => f.method === "HIST_PE")).toBe(false);
  });

  it("juste valeur dividende = DPA / rendement médian de la place (secteur < 4 pairs)", () => {
    const companies = [
      raw(),
      raw({ ticker: "A", sector: "Industrie", price: 1000, dividends: { 2025: 50 } }),
      raw({ ticker: "B", sector: "Industrie", price: 1000, dividends: { 2025: 70 } }),
    ];
    const { inputs } = buildBrvmInputs(companies, 2026);
    // Rendement SNTS du fixture (44 %) > 25 % : écarté comme non significatif → médiane de 5 % et 7 %.
    expect(inputs[1].otherFairValues.find((f) => f.method === "DIVIDEND")?.value).toBeCloseTo(50 / 0.06, 6);
  });
});
