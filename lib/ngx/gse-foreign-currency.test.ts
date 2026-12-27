import { describe, expect, it } from "vitest";
import { ngnPerReportingUnit, parseNgxProfileMeta, quotePerReportingUnit } from "./fundamentals";
import { computeCompanyMetrics, type CompanyInput } from "./sheet-model";

const usdMeta = (quoteFx?: unknown) => ({
  gseFundamentals: {
    reportingCurrency: "USD",
    sharesOutstanding: { value: 1_000_000_000, asOf: "2025-12-31", sourceUrl: null },
    years: {
      "2025": { revenueBn: 1, netIncomeBn: 0.1, equityBn: 0.5, equityConfidence: "high", epsNgn: 0.1, sourceUrl: "https://example.com/a.pdf" },
    },
    ...(quoteFx ? { quoteFx } : {}),
  },
});

function company(profileMeta: unknown, exchange: string): CompanyInput {
  return {
    ticker: "TEST",
    name: "Test",
    sectorSlug: "mining",
    sectorName: "Mining",
    board: null,
    isin: null,
    description: null,
    listedSince: null,
    profileMeta,
    close: 2.4,
    exchange,
    ratios: [],
    dividends: [],
  } as unknown as CompanyInput;
}

describe("comptes GSE publiés dans une autre devise", () => {
  it("lit la devise USD et le taux GH₵ par unité", () => {
    const meta = parseNgxProfileMeta(usdMeta({ quotePerUnit: 12, asOf: "2026-12-27", sourceUrl: null }));
    expect(meta.reportingCurrency).toBe("USD");
    expect(meta.quoteFx?.quotePerUnit).toBe(12);
    expect(quotePerReportingUnit(meta, "GSE")).toBe(12);
  });

  it("sans taux en cedis, les multiples restent N/D et un taux en nairas n'est pas utilisé", () => {
    const meta = parseNgxProfileMeta({ gseFundamentals: { ...usdMeta().gseFundamentals, fx: { ngnPerUsd: 1500 } } });
    expect(quotePerReportingUnit(meta, "GSE")).toBeNull();
    const m = computeCompanyMetrics(company(meta && { gseFundamentals: { ...usdMeta().gseFundamentals, fx: { ngnPerUsd: 1500 } } }, "GSE"), "2026-12-27");
    expect(m.per).toBeNull();
    expect(m.pbr).toBeNull();
  });

  it("convertit le résultat et les capitaux propres en GH₵ avant le PER et le PBR", () => {
    const meta = usdMeta({ quotePerUnit: 12, asOf: "2026-12-27" });
    const m = computeCompanyMetrics(company(meta, "GSE"), "2026-12-27");
    // capitalisation = 2,4 GH₵ × 1 Md titres = 2,4 Md GH₵ ; résultat 0,1 Md US$ × 12 = 1,2 Md GH₵ ; capitaux propres 0,5 × 12 = 6 Md GH₵
    expect(m.marketCapBn).toBeCloseTo(2.4, 9);
    expect(m.per).toBeCloseTo(2, 6);
    expect(m.pbr).toBeCloseTo(0.4, 6);
  });

  it("comptes GSE en cedis : aucun changement", () => {
    const meta = parseNgxProfileMeta({ gseFundamentals: { reportingCurrency: "GHS", years: {} } });
    expect(quotePerReportingUnit(meta, "GSE")).toBe(1);
    expect(quotePerReportingUnit(parseNgxProfileMeta({}), "GSE")).toBe(1);
  });

  it("NGX inchangée : USD converti au taux CBN, CAD non converti", () => {
    expect(ngnPerReportingUnit({ reportingCurrency: "USD", fx: { ngnPerUsd: 1500, asOf: null, sourceUrl: null } })).toBe(1500);
    expect(quotePerReportingUnit({ reportingCurrency: "USD", fx: { ngnPerUsd: 1500, asOf: null, sourceUrl: null } }, "NGX")).toBe(1500);
    expect(quotePerReportingUnit({ reportingCurrency: undefined, fx: null }, undefined)).toBe(1);
  });
});
