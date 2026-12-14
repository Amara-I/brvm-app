import { describe, expect, it } from "vitest";
import { fixtureCompany } from "@/lib/ngx/__fixtures__";
import { computeCompanyMetrics } from "@/lib/ngx/sheet-model";
import { buildSecondaryInputs } from "./ngx-inputs";
import { DEFAULT_VALUATION_CONFIG, calibrateK, evaluateCompany } from "./index";

const TODAY = "2026-06-30";

describe("entrées NGX", () => {
  it("BPA sur la base de titres actuelle, ANPA cohérent avec le PBR par capitalisation", () => {
    const c = fixtureCompany("ABC", 50, { netIncome: [80, 90, 100], equity: 400, shares: 2e9, epsByYear: { 2025: 60 } });
    const m = computeCompanyMetrics(c, TODAY);
    const { inputs, samples } = buildSecondaryInputs([{ c, m }], "NGX", 2026);
    // 100 Md₦ / 2 Md titres = 50 ₦ (le BPA publié de 60 ₦, sur une autre base, n'est pas utilisé).
    expect(inputs[0].epsHistory.find((r) => r.year === 2025)?.value).toBeCloseTo(50, 6);
    expect(inputs[0].bvps).toBeCloseTo(200, 6);
    expect(samples[0].peTimesPb).toBeCloseTo((50 / 50) * (50 / 200), 6);
  });

  it("assureurs et banques dans leur groupe de K", () => {
    const ins = fixtureCompany("AIICO", 3, { netIncome: [1, 2, 3], equity: 30, sector: "FINANCIAL SERVICES" });
    ins.name = "AIICO INSURANCE PLC.";
    const bank = fixtureCompany("ZENITHBANK", 100, { netIncome: [1, 2, 3], equity: 30, sector: "FINANCIAL SERVICES" });
    bank.name = "ZENITH BANK PLC";
    const { samples } = buildSecondaryInputs(
      [ins, bank].map((c) => ({ c, m: computeCompanyMetrics(c, TODAY) })),
      "NGX",
      2026,
    );
    expect(samples.map((s) => s.group)).toEqual(["insurance", "banks"]);
  });

  it("GSE désactivée par la configuration : résultat indisponible", () => {
    const c = fixtureCompany("GCB", 10, { netIncome: [1, 2, 3], equity: 30 });
    const { inputs, samples } = buildSecondaryInputs([{ c, m: computeCompanyMetrics(c, TODAY) }], "GSE", 2026);
    const cfg = { ...DEFAULT_VALUATION_CONFIG, disabledExchanges: ["GSE"] };
    const r = evaluateCompany(inputs[0], calibrateK(samples, cfg.calibration), cfg);
    expect(r.confidence).toBe("unavailable");
    expect(r.details.nullReason).toBe("exchange_unavailable");
  });

  it("GSE sans comptes : indisponible pour la société seulement (pas de BPA)", () => {
    const c = fixtureCompany("CLYD", 0.03, { netIncome: [] });
    const { inputs, samples } = buildSecondaryInputs([{ c, m: computeCompanyMetrics(c, TODAY) }], "GSE", 2026);
    const r = evaluateCompany(inputs[0], calibrateK(samples, DEFAULT_VALUATION_CONFIG.calibration), DEFAULT_VALUATION_CONFIG);
    expect(r.graham_number).toBeNull();
    expect(r.details.nullReason).not.toBe("exchange_unavailable");
  });

  it("GSE : banques sans « bank » isolé dans le nom (CalBank, Ecobank Ghana, SG Ghana) dans le groupe banques", () => {
    const mk = (t: string, name: string) => {
      const c = fixtureCompany(t, 10, { netIncome: [1, 2, 3], equity: 30, sector: "FINANCIAL SERVICES" });
      c.name = name;
      return c;
    };
    const { samples } = buildSecondaryInputs(
      [mk("CAL", "CalBank PLC"), mk("EGH", "Ecobank Ghana PLC"), mk("SOGEGH", "Societe Generale Ghana Limited"), mk("EGL", "Enterprise Group PLC")].map((c) => ({ c, m: computeCompanyMetrics(c, TODAY) })),
      "GSE",
      2026,
    );
    expect(samples.map((s) => s.group)).toEqual(["banks", "banks", "banks", "insurance"]);
  });
});
