// Phase 4.1 : moteur de note et de signal paramétré par place (GSE) — calibrage marché peu liquide.
import { describe, expect, it } from "vitest";
import { clearTechnicalAnalysisCache } from "@/lib/technical-analysis/cache";
import { DEFAULT_VALUATION_CONFIG, calibrateK, evaluateCompany } from "@/lib/valuation";
import { buildSecondaryInputs } from "@/lib/valuation/ngx-inputs";
import { fixtureCompany, fixtureSeries, fixtureSheetInput } from "./__fixtures__";
import { concludeForPolicy, type PolicyFacts } from "./policy";
import { priceStats, type PricePoint } from "./price-stats";
import { computeCompanyMetrics, buildNgxSheet, type CompanyInput } from "./sheet-model";
import { ngxTechnicalAnalysis, ngxTechnicalSignal } from "./technical-signal";

const TODAY = "2026-12-15";

/** Titre GSE complet (comptes) ; `exchange` pilote le calibrage. */
function company(exchange: "GSE" | "NGX", withAccounts = true): CompanyInput {
  const c = withAccounts
    ? fixtureCompany("DEMOGSE", 4.2, {
        netIncome: [30, 34, 33, 41, 52, 60, 71, 88, 96, 118],
        revenue: [210, 230, 245, 270, 330, 390, 450, 560, 640, 780],
        equity: 520,
        shares: 1.7e9,
        dps: [8, 9, 9, 12, 15, 18, 20, 24, 28, 32],
      })
    : fixtureCompany("DEMOGSE", 4.2, {});
  return { ...c, exchange };
}

/** Série de séances : un échange toutes les `every` séances (volume 0 sinon, cours reporté). */
function series(every: number, volume = 40_000): PricePoint[] {
  return fixtureSeries(420, 4, 0.0004, volume).map((p, i) => ({ ...p, volume: i % every === 0 ? volume : 0 }));
}

function sheet(exchange: "GSE" | "NGX", s: PricePoint[], withAccounts = true) {
  const input = fixtureSheetInput();
  const c = company(exchange, withAccounts);
  return buildNgxSheet({ ...input, company: c, universe: [c], universeMetrics: [{ c, m: computeCompanyMetrics(c, TODAY) }], series: s, today: TODAY });
}

describe("note GSE : liquidité calibrée en cédis", () => {
  it("titre actif : tendance et risque présents, aucun drapeau", () => {
    const { score } = sheet("GSE", series(1));
    expect(score.illiquid).toBe(false);
    expect(score.thinTrading).toBe(false);
    expect(score.pillars.momentum.score).not.toBeNull();
    expect(score.pillars.risk.components.map((c) => c.key)).toEqual(expect.arrayContaining(["drawdown", "volatility", "liquidity"]));
  });

  it("même valeur échangée : la courbe GH₵ note la liquidité, la courbe ₦ la plancherait", () => {
    // ~ 4,2 GH₵ × 40 000 titres = 168 000 GH₵ par séance.
    const gse = sheet("GSE", series(1)).score.pillars.risk.components.find((c) => c.key === "liquidity")!;
    const ngx = sheet("NGX", series(1)).score.pillars.risk.components.find((c) => c.key === "liquidity")!;
    expect(gse.points).toBeGreaterThan(55);
    expect(ngx.points).toBeLessThan(10);
  });

  it("moins de la moitié des séances avec échange : tendance écartée, risque réduit à la liquidité, confiance faible", () => {
    const m = sheet("GSE", series(4));
    expect(m.score.illiquid).toBe(true);
    expect(m.score.pillars.momentum.score).toBeNull();
    expect(m.score.pillars.risk.components.map((c) => c.key)).toEqual(["liquidity"]);
    expect(m.score.confidence).toBe("LOW");
    // Les fondamentaux gardent la note ; le titre n'est pas noté 0.
    expect(m.score.overall).not.toBeNull();
    expect(m.score.pillars.growth.score).not.toBeNull();
  });

  it("sans comptes et inactif : pas de note (N/D), jamais 0", () => {
    const m = sheet("GSE", series(5), false);
    expect(m.score.illiquid).toBe(true);
    expect(m.score.overall).toBeNull();
    expect(m.score.band).toBeNull();
  });

  it("entre 50 % et 80 % : confiance plafonnée à moyenne, pas d'écart de tendance", () => {
    const m = sheet("GSE", series(1).map((p, i) => ({ ...p, volume: i % 10 < 3 ? 0 : 40_000 })));
    expect(m.score.thinTrading).toBe(true);
    expect(m.score.illiquid).toBe(false);
    expect(m.score.pillars.momentum.score).not.toBeNull();
    expect(m.score.confidence).not.toBe("HIGH");
  });

  it("volume absent (cache compact) lu comme « sans échange » à la GSE, pas à la NGX", () => {
    const stripped = series(4).map((p) => ({ ...p, volume: p.volume ? p.volume : null }));
    expect(sheet("GSE", stripped).score.illiquid).toBe(true);
    expect(sheet("NGX", stripped).score.illiquid).toBe(false);
  });

  it("NGX : note identique avec ou sans place explicite, aucun garde-fou", () => {
    const s = series(4);
    const explicit = sheet("NGX", s).score;
    const input = fixtureSheetInput();
    const c = { ...company("NGX"), exchange: undefined };
    const implicit = buildNgxSheet({ ...input, company: c, universe: [c], universeMetrics: [{ c, m: computeCompanyMetrics(c, TODAY) }], series: s, today: TODAY }).score;
    expect(explicit.overall).toBe(implicit.overall);
    expect(explicit.illiquid).toBe(false);
    expect(explicit.pillars.momentum.score).not.toBeNull();
  });
});

describe("conclusion Trading par place", () => {
  const facts = (market: string | undefined, avgValue: number, ratio: number): PolicyFacts => {
    const stats = { ...priceStats(series(1)), avgDailyValueNgn: avgValue, tradedSessionsRatio: ratio };
    return {
      revenueCagrPercent: null,
      growthSpanYears: 0,
      netIncomeCagrPercent: null,
      latestNetIncomeBn: null,
      roePercent: null,
      profitableYears: 0,
      knownYears: 0,
      valuationVerdict: "UNKNOWN",
      dividendYieldPercent: null,
      dividendYearsPaid: null,
      dividendWindow: 5,
      payoutPercent: null,
      dividendGrowthPercent: null,
      price: stats,
      market,
    };
  };
  const liquidityOf = (f: PolicyFacts) => concludeForPolicy("TRADING", f).criteria.find((c) => c.key === "liquidity")!;

  it("seuils en cédis à la GSE, en nairas à la NGX", () => {
    expect(liquidityOf(facts("GSE", 250_000, 0.95)).status).toBe("OK");
    expect(liquidityOf(facts("NGX", 250_000, 0.95)).status).toBe("KO");
    expect(liquidityOf(facts("GSE", 50_000, 0.7)).status).toBe("NEUTRAL");
    expect(liquidityOf(facts("GSE", 2_000, 0.9)).status).toBe("KO");
    expect(liquidityOf(facts("GSE", 250_000, 0.95)).threshold).toBe(100_000);
  });

  it("place absente = NGX (comportement historique)", () => {
    expect(liquidityOf(facts(undefined, 150_000_000, 0.9)).status).toBe("OK");
  });

  it("GSE : un titre non échangeable n'est jamais « favorable » au trading", () => {
    const f = facts("GSE", 500, 0.1);
    f.price = { ...f.price, return3mPercent: 12, sma50: 90, sma200: 80, lastClose: 100, volatilityPercent: 30 };
    const gse = concludeForPolicy("TRADING", f);
    expect(gse.criteria.find((c) => c.key === "liquidity")!.status).toBe("KO");
    expect(gse.verdict).not.toBe("FAVORABLE");
    // Même série à la NGX (sans garde-fou) : le verdict n'est pas plafonné par la liquidité.
    const ngx = concludeForPolicy("TRADING", { ...f, market: "NGX", price: { ...f.price, avgDailyValueNgn: 500 } });
    expect(ngx.verdict).toBe("FAVORABLE");
  });
});

describe("signal technique GSE", () => {
  it("prix en cédis, signal neutralisé sur un titre quasi inactif", () => {
    clearTechnicalAnalysisCache();
    const s = series(4);
    const analysis = ngxTechnicalAnalysis(s, "GSE");
    expect(analysis.currency).toBe("GHS");
    const sig = ngxTechnicalSignal(s, "GSE")!;
    expect(sig.guard).toBe("neutralized");
    expect(sig.illiquid).toBe(true);
    expect(sig.signal.label).toBe("CONSERVER");
    expect(sig.confidence).toBe("Faible");
    expect(sig.tradedShare).toBeCloseTo(0.25, 1);
  });

  it("volume absent du cache : même lecture que la fiche (sans échange)", () => {
    clearTechnicalAnalysisCache();
    const stripped = series(4).map((p) => ({ ...p, volume: p.volume ? p.volume : null }));
    expect(ngxTechnicalSignal(stripped, "GSE")!.guard).toBe("neutralized");
    expect(ngxTechnicalSignal(stripped, "NGX")!.guard).toBeNull();
  });

  it("titre actif : même signal qu'à la NGX", () => {
    clearTechnicalAnalysisCache();
    const s = series(1);
    const gse = ngxTechnicalSignal(s, "GSE")!;
    const ngx = ngxTechnicalSignal(s, "NGX")!;
    expect(gse.guard).toBeNull();
    expect(gse.signal.label).toBe(ngx.signal.label);
    expect(gse.confidence).toBe(ngx.confidence);
  });
});

describe("valorisation Graham GSE : repli « indisponible » par société", () => {
  it("société avec comptes : valeur calculée ; société sans comptes : indisponible, sans toucher aux autres", () => {
    const withAccounts = company("GSE");
    const without = { ...company("GSE", false), ticker: "NOACC" };
    const universe = [withAccounts, without].map((c) => ({ c, m: computeCompanyMetrics(c, TODAY) }));
    const { inputs, samples } = buildSecondaryInputs(universe, "GSE", 2026);
    const calibration = calibrateK(samples, DEFAULT_VALUATION_CONFIG.calibration);
    const results = Object.fromEntries(inputs.map((i) => [i.ticker, evaluateCompany(i, calibration, DEFAULT_VALUATION_CONFIG)]));
    expect(results.NOACC!.confidence).toBe("unavailable");
    expect(results.NOACC!.graham_number).toBeNull();
    expect(results.NOACC!.details.nullReason).not.toBe("exchange_unavailable");
    expect(results.DEMOGSE!.details.nullReason ?? null).not.toBe("exchange_unavailable");
  });
});
