import { describe, expect, it } from "vitest";
import { buildFinancialYears, parseNgxProfileMeta } from "./fundamentals";

const gseMeta = {
  issuedShares: 391_863_128,
  gseFundamentals: {
    reportingCurrency: "GHS",
    sharesOutstanding: null,
    years: {
      "2025": { equityBn: 0.991541, equityConfidence: "high", epsNgn: 0.231, revenueBn: 18.549204, netIncomeBn: 0.090672, operatingIncomeBn: null, sourceUrl: "https://gse.com.gh/x.pdf" },
    },
    batch: "gse-phase3",
  },
};

describe("fondamentaux GSE (profile_meta.gseFundamentals)", () => {
  it("lus comme ngxFundamentals ; titres de la liste officielle en repli", () => {
    const meta = parseNgxProfileMeta(gseMeta);
    expect(meta.years[2025].equityBn).toBeCloseTo(0.991541, 9);
    expect(meta.years[2025].netIncomeBn).toBeCloseTo(0.090672, 9);
    expect(meta.sharesOutstanding?.value).toBe(391_863_128);
  });

  it("montants précis de la méta prioritaires sur financial_ratios (arrondi à 0,01 Md)", () => {
    const meta = parseNgxProfileMeta(gseMeta);
    const rows = [{ year: 2025, revenue: 18.55, operatingIncome: null, netIncome: 0.09, isCanonical: true, source: "GSE_OFFICIEL" }];
    const [y] = buildFinancialYears(rows, meta);
    expect(y.netIncomeBn).toBeCloseTo(0.090672, 9);
    expect(y.revenueBn).toBeCloseTo(18.549204, 9);
    expect(y.equityBn).toBeCloseTo(0.991541, 9);
  });

  it("sans méta : valeurs de financial_ratios inchangées", () => {
    const [y] = buildFinancialYears([{ year: 2024, revenue: 1.5, operatingIncome: 0.2, netIncome: 0.1, isCanonical: true, source: "GSE_OFFICIEL" }], parseNgxProfileMeta({}));
    expect(y.netIncomeBn).toBe(0.1);
  });
});
