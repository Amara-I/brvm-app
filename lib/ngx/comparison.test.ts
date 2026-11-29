import { describe, expect, it } from "vitest";
import { fixtureCompany } from "./__fixtures__";
import { computeCompanyMetrics } from "./sheet-model";
import {
  NGX_DEFAULT_COLOR,
  NGX_FLAG,
  buildNgxComparisonDataset,
  comparisonYearsFromPrices,
  countPositiveYears,
  defaultNgxComparisonTickers,
  dividendsByYear,
  selectNgxSectorPeers,
  toNgxComparisonCompany,
  yearlyClosesFromChartMeta,
  yearlyClosesFromRawMap,
} from "./comparison";

const TODAY = "2026-11-27";

function row(
  ticker: string,
  close: number | null,
  opts: Parameters<typeof fixtureCompany>[2] & { color?: string } = {},
) {
  const company = fixtureCompany(ticker, close, opts);
  if (opts.color) company.color = opts.color;
  return { c: company, m: computeCompanyMetrics(company, TODAY) };
}

describe("selectNgxSectorPeers", () => {
  it("ne garde que le même groupe sectoriel (banques séparées des assureurs)", () => {
    const universe = [
      row("GTCO", 80, { sector: "FINANCIAL SERVICES", sectorSlug: "financial-services", shares: 2e10, netIncome: [200], revenue: [800], equity: 400 }),
      row("ZENITHBANK", 60, { sector: "FINANCIAL SERVICES", sectorSlug: "financial-services", shares: 3e10, netIncome: [250], revenue: [900], equity: 500 }),
      row("UBA", 40, { sector: "FINANCIAL SERVICES", sectorSlug: "financial-services", shares: 1e10, netIncome: [80], revenue: [400], equity: 200 }),
      row("AIICO", 2, { sector: "FINANCIAL SERVICES", sectorSlug: "financial-services", shares: 5e9, netIncome: [5], revenue: [40], equity: 20 }),
      row("DANGCEM", 500, { sector: "INDUSTRIAL GOODS", sectorSlug: "industrial-goods", shares: 1.7e10, netIncome: [400], revenue: [2000], equity: 1500 }),
      row("MTNN", 250, { sector: "ICT", sectorSlug: "ict", shares: 2e10, netIncome: [300], revenue: [1800], equity: 900 }),
    ];
    const banks = selectNgxSectorPeers(universe, "GTCO").map((p) => p.c.ticker);
    expect(banks).toEqual(["ZENITHBANK", "UBA"]);
    expect(banks).not.toContain("AIICO");
    expect(banks).not.toContain("DANGCEM");
    expect(banks).not.toContain("GTCO");

    const insurers = selectNgxSectorPeers(universe, "AIICO").map((p) => p.c.ticker);
    expect(insurers).toEqual([]);
    // Un seul assureur dans l'univers : pas de pair, et surtout aucun banquier.
    expect(selectNgxSectorPeers(universe, "AIICO")).toHaveLength(0);

    const cement = selectNgxSectorPeers(universe, "DANGCEM").map((p) => p.c.ticker);
    expect(cement).toEqual([]);
  });

  it("trie les pairs par capitalisation décroissante, puis par ticker", () => {
    const universe = [
      row("GTCO", 10, { sector: "FINANCIAL SERVICES", sectorSlug: "financial-services", shares: 1e9, netIncome: [1], revenue: [10], equity: 5 }),
      row("UBA", 20, { sector: "FINANCIAL SERVICES", sectorSlug: "financial-services", shares: 1e9, netIncome: [1], revenue: [10], equity: 5 }),
      row("ZENITHBANK", 20, { sector: "FINANCIAL SERVICES", sectorSlug: "financial-services", shares: 1e9, netIncome: [1], revenue: [10], equity: 5 }),
    ];
    // Même capi UBA et ZENITHBANK (20 × 1e9) : tie-break alphabétique.
    expect(selectNgxSectorPeers(universe, "GTCO").map((p) => p.c.ticker)).toEqual(["UBA", "ZENITHBANK"]);
  });

  it("titre inconnu → aucun pair", () => {
    expect(selectNgxSectorPeers([row("GTCO", 80, { shares: 1e9 })], "ABSENT")).toEqual([]);
  });
});

describe("defaultNgxComparisonTickers", () => {
  it("prend le titre puis jusqu'à 2 pairs avec un historique d'au moins 2 ans", () => {
    const peers: Array<{ ticker: string; prices: Record<number, number> }> = [
      { ticker: "THIN", prices: { 2025: 3 } },
      { ticker: "ZENITHBANK", prices: { 2024: 50, 2025: 60 } },
      { ticker: "UBA", prices: { 2024: 30, 2025: 40 } },
    ];
    expect(defaultNgxComparisonTickers("GTCO", peers)).toEqual(["GTCO", "ZENITHBANK", "UBA"]);
  });

  it("complète avec un titre peu couvert s'il n'y a pas assez d'historiques", () => {
    const peers = [{ ticker: "THIN", prices: { 2025: 3 } }];
    expect(defaultNgxComparisonTickers("GTCO", peers)).toEqual(["GTCO", "THIN"]);
  });
});

describe("comparisonYearsFromPrices et dividendes", () => {
  it("remplit les années civiles manquantes, sans inventer de cours", () => {
    expect(comparisonYearsFromPrices([{ 2020: 10, 2023: 14 }, { 2021: 8 }])).toEqual([2020, 2021, 2022, 2023]);
    expect(comparisonYearsFromPrices([{ 2022: 0 }, {}])).toEqual([]);
  });

  it("enregistre un dividende à 0 et privilégie la ligne canonique", () => {
    expect(
      dividendsByYear([
        { year: 2024, amount: 0, exDate: null, paymentDate: null, isCanonical: true, source: "NGX" },
        { year: 2025, amount: 1.5, exDate: null, paymentDate: null, isCanonical: false, source: "MANUEL" },
        { year: 2025, amount: 2, exDate: null, paymentDate: null, isCanonical: true, source: "NGX" },
      ]),
    ).toEqual({ 2024: 0, 2025: 2 });
  });
});

describe("toNgxComparisonCompany / buildNgxComparisonDataset", () => {
  it("mappe les unités NGX, le drapeau et laisse N/D (0 / null) quand une donnée manque", () => {
    const company = fixtureCompany("GTCO", 80, {
      sector: "FINANCIAL SERVICES",
      sectorSlug: "financial-services",
      dps: [0, 2],
    });
    company.name = "GTCO Security Name";
    company.color = "#113355";
    // Pas de titres ni de comptes : PER, capi, ROE restent non publiés.
    company.profileMeta = { board: "Premium Board" };
    company.ratios = [];
    const metrics = computeCompanyMetrics(company, TODAY);
    const mapped = toNgxComparisonCompany({
      company,
      metrics,
      prices: { 2024: 70, 2025: 80 },
    });
    expect(mapped.ticker).toBe("GTCO");
    expect(mapped.name).toBe("GTCO");
    expect(mapped.country).toBe("Nigeria");
    expect(mapped.countryFlag).toBe(NGX_FLAG);
    expect(mapped.sector).toBe("BANKING");
    expect(mapped.color).toBe("#113355");
    expect(mapped.per).toBe(0);
    expect(mapped.mktcap).toBe(0);
    expect(mapped.roe).toBeNull();
    expect(mapped.pbRatio).toBeNull();
    expect(mapped.fcf).toBeNull();
    expect(mapped.prices).toEqual({ 2024: 70, 2025: 80 });
    expect(mapped.dividends).toEqual({ 2024: 0, 2025: 2 });
  });

  it("applique la couleur par défaut et assemble titre + pairs du secteur, historique d'abord", () => {
    const gtco = row("GTCO", 80, {
      sector: "FINANCIAL SERVICES",
      sectorSlug: "financial-services",
      shares: 2e10,
      netIncome: [200],
      revenue: [800],
      equity: 400,
    });
    const zenith = row("ZENITHBANK", 60, {
      sector: "FINANCIAL SERVICES",
      sectorSlug: "financial-services",
      shares: 3e10,
      netIncome: [250],
      revenue: [900],
      equity: 500,
      color: "#00AA00",
    });
    const thin = row("UNITYBNK", 2, {
      sector: "FINANCIAL SERVICES",
      sectorSlug: "financial-services",
      shares: 1e9,
      netIncome: [1],
      revenue: [8],
      equity: 3,
    });
    const aiico = row("AIICO", 2, {
      sector: "FINANCIAL SERVICES",
      sectorSlug: "financial-services",
      shares: 5e9,
      netIncome: [5],
      revenue: [40],
      equity: 20,
    });
    const dataset = buildNgxComparisonDataset({
      company: gtco.c,
      universeMetrics: [gtco, zenith, thin, aiico],
      yearPricesByTicker: {
        GTCO: { 2023: 50, 2024: 70, 2025: 80 },
        ZENITHBANK: { 2023: 40, 2024: 55, 2025: 60 },
        UNITYBNK: { 2025: 2 },
        AIICO: { 2024: 1, 2025: 2 },
      },
    });
    expect(dataset.company.color).toBe(NGX_DEFAULT_COLOR);
    expect(dataset.peers.map((c) => c.ticker)).toEqual(["GTCO", "ZENITHBANK", "UNITYBNK"]);
    expect(dataset.peers.map((c) => c.ticker)).not.toContain("AIICO");
    expect(dataset.years).toEqual([2023, 2024, 2025]);
    expect(dataset.metrics.currentPrice).toBe(80);
    expect(countPositiveYears(dataset.peers.find((c) => c.ticker === "UNITYBNK")!.prices)).toBe(1);
    expect(defaultNgxComparisonTickers(
      dataset.company.ticker,
      dataset.peers.filter((c) => c.ticker !== "GTCO").map((c) => ({ ticker: c.ticker, prices: c.prices })),
    )).toEqual(["GTCO", "ZENITHBANK", "UNITYBNK"]);
  });
});

describe("yearlyClosesFromChartMeta", () => {
  it("lit yearlyCloses et n'invente aucune année manquante", () => {
    expect(yearlyClosesFromChartMeta({ yearlyCloses: { "2022": 10, "2024": 14, "2023": 0 } }, [])).toEqual({
      2022: 10,
      2024: 14,
    });
    expect(yearlyClosesFromChartMeta(null, [])).toEqual({});
    expect(yearlyClosesFromRawMap({ "2021": 5 }, [])).toEqual({ 2021: 5 });
  });
});
