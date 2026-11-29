import { describe, expect, it } from "vitest";
import {
  FORWARD_BASE_YEAR,
  FORWARD_CAGR_CAP_PERCENT,
  FORWARD_CAGR_FLOOR_PERCENT,
  FORWARD_GORDON_K,
  clipGrowthPercent,
  estimateForwardValuation,
  type ForwardValuationInput,
} from "./forward-valuation";

function input(over: Partial<ForwardValuationInput> = {}): ForwardValuationInput {
  return {
    price: 3_575,
    today: "2026-11-29",
    epsByYear: [
      { year: 2022, value: 278.91 },
      { year: 2023, value: 331.75 },
      { year: 2024, value: 393.66 },
      { year: 2025, value: 413.59 },
    ],
    dpsByYear: [
      { year: 2022, value: 150 },
      { year: 2023, value: 157.5 },
      { year: 2024, value: 165.5 },
      { year: 2025, value: 174 },
    ],
    historicalPer: { median: 11.7, n: 5, fromYear: 2021, toYear: 2025 },
    splitAdjusted: true,
    ...over,
  };
}

describe("clipGrowthPercent", () => {
  it("plafonne à −10 % et +15 %", () => {
    expect(clipGrowthPercent(-28.08)).toBe(FORWARD_CAGR_FLOOR_PERCENT);
    expect(clipGrowthPercent(62.28)).toBe(FORWARD_CAGR_CAP_PERCENT);
    expect(clipGrowthPercent(14.03)).toBeCloseTo(14.03);
  });
});

describe("estimateForwardValuation", () => {
  it("projette SNTS (après division 10 pour 1) et refuse Gordon si g ≥ 9,5 %", () => {
    const model = estimateForwardValuation(input());
    expect(model.skipReason).toBeNull();
    expect(model.baseYear).toBe(FORWARD_BASE_YEAR);
    expect(model.baseEps).toBeCloseTo(413.59);
    expect(model.baseDps).toBeCloseTo(174);
    expect(model.basePer).toBeCloseTo(8.64, 2);
    expect(model.baseYieldPercent).toBeCloseTo(4.87, 2);
    expect(model.growthRawPercent).toBeCloseTo(14.03, 2);
    expect(model.growthClippedPercent).toBeCloseTo(14.03, 2);
    expect(model.growthFromYear).toBe(2022);
    expect(model.growthToYear).toBe(2025);
    expect(model.payoutPercent).toBeCloseTo(42.1, 1);
    expect(model.dpsMode).toBe("payout");
    expect(model.splitAdjusted).toBe(true);
    expect(model.gordonSkipReason).toBe("growthAboveK");

    const y2026 = model.years.find((row) => row.year === 2026)!;
    expect(y2026.currentYearEstimate).toBe(true);
    expect(y2026.eps).toBeCloseTo(471.63, 1);
    expect(y2026.dps).toBeCloseTo(198.42, 1);
    expect(y2026.forwardPer).toBeCloseTo(7.58, 2);
    expect(y2026.forwardYieldPercent).toBeCloseTo(5.55, 2);

    const y2028 = model.years.find((row) => row.year === 2028)!;
    expect(y2028.eps).toBeCloseTo(613.3, 0);
    expect(y2028.currentYearEstimate).toBe(false);

    const hist = model.fairValues.find((item) => item.method === "HISTORICAL_PE");
    expect(hist?.value).toBeCloseTo(5_518, 0);
    expect(model.fairValues.some((item) => item.method === "GORDON")).toBe(false);
    expect(model.rangeMode).toBe("single");
    expect(model.mid).toBeCloseTo(5_518, 0);
    expect(model.gapToMidPercent).toBeCloseTo(-35.2, 0);
  });

  it("plafonne le TCAM de PALC à −10 % et calcule Gordon à 10 %", () => {
    const model = estimateForwardValuation(
      input({
        price: 7_350,
        splitAdjusted: false,
        epsByYear: [
          { year: 2022, value: 2_696.76 },
          { year: 2023, value: 1_251.8 },
          { year: 2024, value: 1_025.9 },
          { year: 2025, value: 1_003.28 },
        ],
        dpsByYear: [
          { year: 2022, value: 1_213.63 },
          { year: 2025, value: 441.4 },
        ],
        historicalPer: { median: 6.79, n: 5, fromYear: 2021, toYear: 2025 },
      }),
    );
    expect(model.growthRawPercent).toBeCloseTo(-28.08, 1);
    expect(model.growthClippedPercent).toBe(FORWARD_CAGR_FLOOR_PERCENT);
    expect(model.dpsMode).toBe("payout");
    expect(model.gordonSkipReason).toBeNull();
    const y2026 = model.years.find((row) => row.year === 2026)!;
    expect(y2026.eps).toBeCloseTo(902.95, 1);
    expect(y2026.dps).toBeCloseTo(397.26, 1);
    const hist = model.fairValues.find((item) => item.method === "HISTORICAL_PE");
    const gordon = model.fairValues.find((item) => item.method === "GORDON");
    expect(hist?.value).toBeCloseTo(6_131, 0);
    expect(gordon?.value).toBeCloseTo(1_986, 0);
    expect(model.rangeMode).toBe("range");
    expect(model.splitAdjusted).toBe(false);
  });

  it("en cas de distribution > 100 %, projette le dernier DPS au même g (BOAB)", () => {
    const model = estimateForwardValuation(
      input({
        price: 8_150,
        splitAdjusted: false,
        epsByYear: [
          { year: 2022, value: 471.88 },
          { year: 2025, value: 495.8 },
        ],
        dpsByYear: [{ year: 2025, value: 585 }],
        historicalPer: { median: 20.66, n: 5, fromYear: 2021, toYear: 2025 },
      }),
    );
    expect(model.payoutPercent).toBeCloseTo(118, 0);
    expect(model.dpsMode).toBe("lastDpsGrown");
    expect(model.growthClippedPercent).toBeCloseTo(1.66, 2);
    const y2026 = model.years.find((row) => row.year === 2026)!;
    expect(y2026.dps).toBeCloseTo(585 * (1 + model.growthClippedPercent! / 100), 2);
    const gordon = model.fairValues.find((item) => item.method === "GORDON");
    expect(gordon?.value).toBeCloseTo(y2026.dps! / (0.1 - model.growthClippedPercent! / 100), 6);
    expect(gordon?.value).toBeGreaterThan(7_000);
    expect(gordon?.value).toBeLessThan(7_300);
  });

  it("laisse les années projetées en N/D si le BPA 2025 est négatif", () => {
    const model = estimateForwardValuation(
      input({
        epsByYear: [
          { year: 2022, value: 10 },
          { year: 2025, value: -4 },
        ],
        dpsByYear: [{ year: 2025, value: 0 }],
      }),
    );
    expect(model.skipReason).toBe("negativeEps");
    expect(model.baseEps).toBe(-4);
    expect(model.years.filter((row) => row.year >= 2026).every((row) => row.eps == null && row.dps == null)).toBe(true);
    expect(model.fairValues).toEqual([]);
    expect(model.rangeMode).toBe("none");
  });

  it("signale un historique trop mince pour le TCAM s'il manque le BPA de N−3", () => {
    const model = estimateForwardValuation(
      input({
        epsByYear: [
          { year: 2023, value: 300 },
          { year: 2024, value: 350 },
          { year: 2025, value: 413.59 },
        ],
      }),
    );
    expect(model.skipReason).toBe("missingCagr");
    expect(model.baseEps).toBeCloseTo(413.59);
    expect(model.years.find((row) => row.year === 2026)?.eps).toBeNull();
    expect(model.fairValues).toEqual([]);
  });

  it("ne calcule pas de valeur si le cours ou le BPA 2025 manque", () => {
    expect(estimateForwardValuation(input({ price: null })).skipReason).toBe("missingPrice");
    expect(
      estimateForwardValuation(input({ epsByYear: [{ year: 2022, value: 100 }] })).skipReason,
    ).toBe("missingBaseEps");
  });

  it("marque 2026 comme estimation de l'année en cours quand today est en 2026", () => {
    const model = estimateForwardValuation(input({ today: "2026-11-29" }));
    expect(model.years.find((row) => row.year === 2026)?.currentYearEstimate).toBe(true);
    const earlier = estimateForwardValuation(input({ today: "2025-12-31" }));
    expect(earlier.years.find((row) => row.year === 2026)?.currentYearEstimate).toBe(false);
  });

  it("n'invente pas de Gordon à k = 10 %", () => {
    expect(FORWARD_GORDON_K).toBe(0.1);
    const justAbove = estimateForwardValuation(
      input({
        epsByYear: [
          { year: 2022, value: 100 },
          { year: 2025, value: 100 * 1.10 ** 3 },
        ],
        dpsByYear: [{ year: 2025, value: 40 }],
      }),
    );
    expect(justAbove.growthClippedPercent).toBeCloseTo(10, 1);
    expect(justAbove.gordonSkipReason).toBe("growthAboveK");
  });
});
