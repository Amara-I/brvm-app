import { describe, expect, it } from "vitest";
import {
  DEFAULT_VALUATION_CONFIG,
  GROWTH_FORMULA_WARNING,
  applyGuard,
  calibrateK,
  computeValuationScore,
  evaluateCompany,
  evaluateGuards,
  formatContribution,
  grahamGrowthValue,
  grahamNumber,
  guardFamilyFor,
  mergeValuationConfig,
  multiplierFor,
  pointsFromRatio,
  qualityDividendPoints,
  selectEps,
  signalFromRatio,
  valuationGroupFor,
  type GuardResult,
  type KCalibration,
  type ValuationCompanyInput,
} from "./index";

const CFG = DEFAULT_VALUATION_CONFIG;
const T = CFG.thresholds;

function calib(k: number, exchange = "BRVM", group: "banks" | "insurance" | "others" = "others"): KCalibration {
  return { byKey: { [`${exchange}:${group}`]: { k, peers: 8 }, [`${exchange}:*`]: { k, peers: 20 } } };
}

function company(over: Partial<ValuationCompanyInput> = {}): ValuationCompanyInput {
  return {
    exchange: "BRVM",
    ticker: "TEST",
    name: "Société Test",
    sector: "Industrie",
    price: 1000,
    asOfYear: 2026,
    epsHistory: [
      { year: 2023, value: 90 },
      { year: 2024, value: 100 },
      { year: 2025, value: 110 },
    ],
    netIncomeHistory: [
      { year: 2023, value: 9 },
      { year: 2024, value: 10 },
      { year: 2025, value: 11 },
    ],
    bvps: 500,
    bvpsSource: "equity",
    dividendHistory: [
      { year: 2024, value: 50 },
      { year: 2025, value: 55 },
    ],
    debtToEquityPercent: 40,
    currentRatio: null,
    roePercent: 20,
    otherFairValues: [],
    ...over,
  };
}

describe("nombre de Graham", () => {
  it("cas nominal : √(K × BPA 3 ans × ANPA)", () => {
    const r = evaluateCompany(company(), calib(22.5), CFG);
    // BPA moyen = 100 ; √(22,5 × 100 × 500) = 1060,66
    expect(r.graham_number).toBeCloseTo(1060.6602, 3);
    expect(r.details.epsMode).toBe("avg3y");
    expect(r.details.epsYears).toEqual([2025, 2024, 2023]);
    expect(r.details.priceToGraham).toBeCloseTo(1000 / 1060.66, 3);
    expect(r.valuation_signal).toBe(0);
    expect(r.contribution_to_score).toBe(0);
    expect(r.advisory_only).toBe(true);
    expect(r.details.impliedPe).toBeCloseTo(10.61, 2);
    expect(r.details.impliedPb).toBeCloseTo(2.12, 2);
    expect(r.details.grahamGapPercent).toBeCloseTo(6.07, 2);
  });

  it("BPA négatif → null, raison negative_earnings, signal neutre", () => {
    const r = evaluateCompany(
      company({ epsHistory: [{ year: 2023, value: -5 }, { year: 2024, value: -10 }, { year: 2025, value: 3 }] }),
      calib(22.5),
      CFG,
    );
    expect(r.graham_number).toBeNull();
    expect(r.details.nullReason).toBe("negative_earnings");
    expect(r.valuation_signal).toBe(0);
    expect(r.warnings).toContain("negative_earnings");
  });

  it("ANPA négatif → null, raison negative_book_value", () => {
    const r = evaluateCompany(company({ bvps: -20 }), calib(22.5), CFG);
    expect(r.graham_number).toBeNull();
    expect(r.details.nullReason).toBe("negative_book_value");
    expect(r.details.guard.criteria.find((c) => c.key === "positiveEquity")?.status).toBe("fail");
  });

  it("historique incomplet → repli sur le dernier exercice, fiabilité réduite", () => {
    const r = evaluateCompany(
      company({
        epsHistory: [{ year: 2023, value: 80 }, { year: 2025, value: 120 }],
        otherFairValues: [{ method: "HIST_PE", value: 1100 }],
      }),
      calib(22.5),
      CFG,
    );
    expect(r.details.epsMode).toBe("ttm");
    expect(r.details.epsUsed).toBe(120);
    expect(r.warnings).toContain("eps_ttm_fallback");
    expect(r.confidence).toBe("medium");
  });

  it("comptes périmés (> 2 ans) → indisponible", () => {
    const r = evaluateCompany(
      company({ epsHistory: [{ year: 2021, value: 90 }, { year: 2022, value: 100 }, { year: 2023, value: 110 }] }),
      calib(22.5),
      CFG,
    );
    expect(r.graham_number).toBeNull();
    expect(r.details.nullReason).toBe("stale_accounts");
    expect(r.confidence).toBe("unavailable");
  });

  it("K absent → missing_multiplier", () => {
    expect(grahamNumber(null, 10, 10)).toEqual({ value: null, reason: "missing_multiplier" });
    expect(grahamNumber(22.5, null, 10).reason).toBe("missing_earnings");
    expect(grahamNumber(22.5, 0, 10).reason).toBe("negative_earnings");
    expect(grahamNumber(22.5, 10, 0).reason).toBe("negative_book_value");
  });

  it("selectEps exige 3 exercices consécutifs", () => {
    expect(selectEps([{ year: 2025, value: 3 }, { year: 2024, value: 2 }, { year: 2023, value: 1 }], 2026)).toMatchObject({
      eps: 2,
      mode: "avg3y",
    });
    expect(selectEps([], 2026)).toMatchObject({ eps: null, mode: null });
    expect(selectEps([{ year: 2025, value: null }, { year: 2024, value: 4 }], 2026)).toMatchObject({ eps: 4, mode: "ttm" });
  });
});

describe("calibration de K (option A)", () => {
  it("médiane du jour par groupe, repli sur la place sous 6 pairs", () => {
    const samples = [
      ...[10, 11, 12, 9, 8, 13].map((v) => ({ exchange: "NGX", group: "banks" as const, peTimesPb: v })),
      ...[100, 200, 50].map((v) => ({ exchange: "NGX", group: "insurance" as const, peTimesPb: v })),
      { exchange: "NGX", group: "others" as const, peTimesPb: -5 },
      { exchange: "NGX", group: "others" as const, peTimesPb: null },
    ];
    const c = calibrateK(samples, CFG.calibration);
    expect(multiplierFor(c, "NGX", "banks")).toEqual({ k: 10.5, source: "group", peers: 6 });
    const ins = multiplierFor(c, "ngx", "insurance");
    expect(ins.source).toBe("exchange");
    expect(ins.k).toBe(12);
    expect(multiplierFor(c, "BRVM", "banks")).toEqual({ k: null, source: null, peers: 0 });
  });

  it("borne K dans [kMin, kMax]", () => {
    const c = calibrateK(
      Array.from({ length: 6 }, () => ({ exchange: "X", group: "others" as const, peTimesPb: 5000 })),
      CFG.calibration,
    );
    expect(multiplierFor(c, "X", "others").k).toBe(CFG.calibration.kMax);
  });
});

describe("formule de croissance (indicative)", () => {
  it("g > 15 est plafonné à 15", () => {
    const r = grahamGrowthValue({ eps: 10, growthPercent: 40, referenceYieldPercent: 4.4, capPercent: 15 });
    expect(r.growthUsed).toBe(15);
    expect(r.value).toBeCloseTo(10 * (8.5 + 30), 6);
    expect(r.warnings).toContain("growth_capped");
  });

  it("Y = 0 ne divise pas par zéro", () => {
    const r = grahamGrowthValue({ eps: 10, growthPercent: 5, referenceYieldPercent: 0, capPercent: 15 });
    expect(r.value).toBeNull();
    expect(r.warnings).toEqual(["reference_yield_invalid"]);
  });

  it("Y non configuré → formule masquée", () => {
    const r = evaluateCompany(company(), calib(22.5), CFG);
    expect(r.graham_growth_value).toBeNull();
    expect(r.warnings).toContain("reference_yield_missing");
    expect(r.details.growthWarning).toBe(GROWTH_FORMULA_WARNING);
  });

  it("Y configuré → valeur calculée sur le dernier BPA", () => {
    const cfg = mergeValuationConfig([{ key: "growth", value: { referenceYieldPercent: { BRVM: 6 } } }]).config;
    const r = evaluateCompany(company(), calib(22.5), cfg);
    const g = (Math.pow(110 / 90, 1 / 2) - 1) * 100;
    expect(r.graham_growth_value).toBeCloseTo((110 * (8.5 + 2 * g) * 4.4) / 6, 3);
    expect(r.graham_number).toBeCloseTo(1060.6602, 3);
  });

  it("croissance négative ramenée à 0", () => {
    const r = grahamGrowthValue({ eps: 10, growthPercent: -8, referenceYieldPercent: 4.4, capPercent: 15 });
    expect(r.value).toBeCloseTo(85, 6);
    expect(r.warnings).toContain("growth_floored");
  });
});

describe("seuils et score 0–100", () => {
  it.each([
    [0.5, 2],
    [0.7999, 2],
    [0.8, 1],
    [0.8999, 1],
    [0.9, 0],
    [1.2, 0],
    [1.2001, -1],
    [1.5, -1],
    [1.5001, -2],
    [null, 0],
  ])("ratio %s → %s", (ratio, expected) => {
    expect(signalFromRatio(ratio as number | null, T)).toBe(expected);
  });

  it("50 au juste prix, 100 à moitié prix, 0 au double", () => {
    expect(pointsFromRatio(1)).toBe(50);
    expect(pointsFromRatio(0.5)).toBe(100);
    expect(pointsFromRatio(2)).toBe(0);
    expect(pointsFromRatio(0.1)).toBe(100);
    expect(pointsFromRatio(null)).toBeNull();
  });
});

describe("garde-fous défensifs", () => {
  const failed: GuardResult = { family: "nonFinancial", criteria: [], failed: true };
  it("un échec fait perdre un cran sans rendre le signal négatif", () => {
    expect(applyGuard(2, failed)).toBe(1);
    expect(applyGuard(1, failed)).toBe(0);
    expect(applyGuard(0, failed)).toBe(0);
    expect(applyGuard(-2, failed)).toBe(-2);
  });

  it("banques : ni dette / fonds propres ni liquidité générale ; solvabilité dormante", () => {
    const g = evaluateGuards({
      family: "financial",
      asOfYear: 2026,
      netIncomeHistory: [{ year: 2025, value: 5 }],
      bvps: 10,
      debtToEquityPercent: 900,
      currentRatio: 0.1,
      roePercent: 15,
      cfg: CFG.guards,
    });
    expect(g.failed).toBe(false);
    expect(g.criteria.map((c) => c.key)).toEqual(["noLoss5y", "positiveEquity", "roe", "solvency"]);
    expect(g.criteria.find((c) => c.key === "roe")?.status).toBe("dormant");
  });

  it("données absentes → critère dormant, pas un échec", () => {
    const g = evaluateGuards({
      family: "nonFinancial",
      asOfYear: 2026,
      netIncomeHistory: [],
      bvps: null,
      debtToEquityPercent: null,
      currentRatio: null,
      roePercent: null,
      cfg: CFG.guards,
    });
    expect(g.failed).toBe(false);
    expect(g.criteria.every((c) => c.status === "dormant")).toBe(true);
  });

  it("perte récente → rétrogradation et plafond du pilier", () => {
    const r = evaluateCompany(
      company({ price: 500, netIncomeHistory: [{ year: 2022, value: -1 }, { year: 2025, value: 11 }] }),
      calib(22.5),
      CFG,
    );
    expect(r.details.rawSignal).toBe(2);
    expect(r.valuation_signal).toBe(1);
    expect(r.warnings).toContain("guard_downgrade");
    expect(r.details.valuationPoints).toBeLessThanOrEqual(pointsFromRatio(0.8)! + 0.01);
  });

  it("dette / fonds propres > 150 % pour une industrielle", () => {
    const r = evaluateCompany(company({ price: 500, debtToEquityPercent: 220 }), calib(22.5), CFG);
    expect(r.details.guard.failed).toBe(true);
    expect(r.valuation_signal).toBe(1);
  });
});

describe("classement", () => {
  it("groupes de K et familles de garde-fous", () => {
    expect(valuationGroupFor({ ticker: "SGBC", name: "SGB CI", sector: "Banques" })).toBe("banks");
    expect(valuationGroupFor({ ticker: "GTCO", name: "GUARANTY TRUST HOLDING", sector: "FINANCIAL SERVICES" })).toBe("banks");
    expect(valuationGroupFor({ ticker: "AIICO", name: "AIICO INSURANCE PLC.", sector: "FINANCIAL SERVICES" })).toBe("insurance");
    expect(valuationGroupFor({ ticker: "UCAP", name: "UNITED CAPITAL PLC", sector: "FINANCIAL SERVICES" })).toBe("others");
    expect(guardFamilyFor({ ticker: "UCAP", name: "UNITED CAPITAL PLC", sector: "FINANCIAL SERVICES" })).toBe("financial");
    expect(guardFamilyFor({ ticker: "SNTS", name: "Sonatel", sector: "Télécommunications" })).toBe("nonFinancial");
  });
});

describe("consensus, fiabilité et place indisponible", () => {
  it("médiane des justes valeurs, fiabilité haute si cohérentes", () => {
    const r = evaluateCompany(
      company({ otherFairValues: [{ method: "HIST_PE", value: 1200 }, { method: "DIVIDEND", value: 900 }] }),
      calib(22.5),
      CFG,
    );
    expect(r.details.consensus).toBeCloseTo(1060.6602, 3);
    expect(r.confidence).toBe("high");
  });

  it("ANPA déduit du PBR → fiabilité moyenne", () => {
    const r = evaluateCompany(
      company({ bvpsSource: "pbr", otherFairValues: [{ method: "HIST_PE", value: 1200 }] }),
      calib(22.5),
      CFG,
    );
    expect(r.confidence).toBe("medium");
  });

  it("GSE active par défaut (phase 3) : nombre de Graham calculé quand les comptes existent", () => {
    const r = evaluateCompany(company({ exchange: "GSE" }), calib(22.5, "GSE"), CFG);
    expect(r.graham_number).not.toBeNull();
    expect(r.warnings).not.toContain("exchange_unavailable");
  });

  it("place désactivée par la configuration : valorisation indisponible", () => {
    const r = evaluateCompany(company({ exchange: "GSE" }), calib(22.5, "GSE"), { ...CFG, disabledExchanges: ["GSE"] });
    expect(r.confidence).toBe("unavailable");
    expect(r.graham_number).toBeNull();
    expect(r.details.valuationPoints).toBeNull();
    expect(r.warnings).toEqual(["exchange_unavailable"]);
  });

  it("aucune juste valeur → pilier null", () => {
    const r = evaluateCompany(company({ bvps: null, bvpsSource: null }), calib(22.5), CFG);
    expect(r.details.valuationPoints).toBeNull();
    expect(r.confidence).toBe("unavailable");
  });
});

describe("score valorisation 45/20/20/15", () => {
  it("pondère les quatre piliers", () => {
    const s = computeValuationScore(
      { valuationPoints: 80, technicalScore: 60, riskScore: 30, qualityPoints: 40 },
      CFG.weights,
    )!;
    expect(s.score).toBe(Math.round(0.45 * 80 + 0.2 * 60 + 0.2 * 70 + 0.15 * 40));
    expect(s.breakdown.valuation).toBeCloseTo(36, 6);
    expect(s.signal.label).toBe("ACHAT");
  });

  it("piliers manquants renormalisés ; valorisation absente → pas de score", () => {
    const s = computeValuationScore({ valuationPoints: 100, technicalScore: null, riskScore: null, qualityPoints: null }, CFG.weights)!;
    expect(s.score).toBe(100);
    expect(computeValuationScore({ valuationPoints: null, technicalScore: 70, riskScore: 20, qualityPoints: 50 }, CFG.weights)).toBeNull();
  });

  it("qualité / dividende", () => {
    expect(
      qualityDividendPoints({
        price: 1000,
        asOfYear: 2026,
        dividendHistory: [2021, 2022, 2023, 2024, 2025].map((year) => ({ year, value: 80 })),
        netIncomeHistory: [{ year: 2025, value: 1 }],
      }),
    ).toBeCloseTo(100, 6);
    expect(qualityDividendPoints({ price: null, asOfYear: 2026, dividendHistory: [], netIncomeHistory: [] })).toBeNull();
  });

  it("libellé de contribution", () => {
    expect(formatContribution(1)).toBe("+1");
    expect(formatContribution(-2)).toBe("-2");
    expect(formatContribution(0)).toBe("0");
  });
});

describe("configuration", () => {
  it("défauts conformes à la décision (45/20/20/15, option A, g ≤ 15, aucune place désactivée)", () => {
    expect(CFG.weights).toEqual({ valuation: 0.45, technical: 0.2, risk: 0.2, quality: 0.15 });
    expect(CFG.thresholds).toEqual({ strongUnder: 0.8, under: 0.9, fairMax: 1.2, overMax: 1.5 });
    expect(CFG.growth.capPercent).toBe(15);
    expect(CFG.disabledExchanges).toEqual([]);
  });

  it("lignes invalides ignorées, partielles complétées", () => {
    const { config, warnings } = mergeValuationConfig([
      { key: "weights", value: { valuation: 0.5 }, version: 2 },
      { key: "thresholds", value: { strongUnder: 2, under: 1 } },
      { key: "inconnue", value: 1 },
      { key: "disabled_exchanges", value: ["gse", "ngx"] },
    ]);
    expect(config.weights.valuation).toBe(0.5);
    expect(config.weights.technical).toBe(0.2);
    expect(config.thresholds).toEqual(CFG.thresholds);
    expect(config.disabledExchanges).toEqual(["GSE", "NGX"]);
    expect(config.version).toBe("db:2");
    expect(warnings).toHaveLength(2);
    // Les défauts ne sont jamais mutés.
    expect(DEFAULT_VALUATION_CONFIG.weights.valuation).toBe(0.45);
  });
});

describe("méthodes complémentaires aberrantes", () => {
  it("une juste valeur à plus de 4× (ou moins de ¼) du cours est écartée", () => {
    const r = evaluateCompany(
      company({ otherFairValues: [{ method: "HIST_PE", value: 100 }, { method: "DIVIDEND", value: 5000 }] }),
      calib(22.5),
      CFG,
    );
    expect(r.details.fairValues.map((f) => f.method)).toEqual(["GRAHAM_CAL"]);
    expect(r.warnings).toContain("method_outlier_excluded");
  });
});
