// Calcul serveur de la valorisation de tout l'univers BRVM (le K du jour exige toute la place).
// Mis en cache 10 min (invalidé avec le jeu de données marché). Toute erreur → null (« indisponible »).
import { cachedLoader } from "@/lib/cache/market-cache";
import { getCompaniesFullDataset } from "@/lib/api/companies-full-dataset";
import { loadCorporateActions } from "@/lib/corporate-actions/load";
import { restateSharesOutstanding } from "@/lib/corporate-actions/adjust";
import { mergeIncomeRowsBySource } from "@/lib/fundamental/income-merge";
import { collapseCanonicalRatios } from "@/lib/fundamental/ratio-history";
import { prisma } from "@/lib/prisma";
import { logCalibrationAudit, logValuationAudit } from "./audit";
import { buildBrvmInputs, type BrvmRawCompany } from "./brvm-inputs";
import { DEFAULT_VALUATION_CONFIG, type ValuationWeights } from "./config";
import type { CompanyValuationProp } from "./sheet";
import { loadValuationConfig } from "./config-db";
import { evaluateCompany } from "./engine";
import { calibrateK } from "./graham";
import type { ValuationResult } from "./types";
import { toValuationLite, type ValuationLiteMap } from "./view";

export interface ValuationSnapshot {
  exchange: string;
  asOf: string;
  configVersion: string;
  weights: ValuationWeights;
  referenceYieldConfigured: boolean;
  calibration: Array<{ key: string; k: number; peers: number }>;
  results: Record<string, ValuationResult>;
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function latestPrice(prices: Record<number, number>): number | null {
  const years = Object.keys(prices)
    .map(Number)
    .filter((y) => (prices[y] ?? 0) > 0)
    .sort((a, b) => b - a);
  return years.length > 0 ? prices[years[0]] : null;
}

async function loadBrvmValuationUncached(): Promise<ValuationSnapshot> {
  const [config, dataset, rows, actions] = await Promise.all([
    loadValuationConfig(),
    getCompaniesFullDataset(),
    prisma.company.findMany({
      where: { isActive: true, exchange: "BRVM" },
      select: {
        id: true,
        ticker: true,
        profileMeta: true,
        financialRatios: {
          where: { isCanonical: true },
          select: {
            year: true,
            source: true,
            per: true,
            pbRatio: true,
            roe: true,
            netMargin: true,
            debtRatio: true,
            revenueGrowth: true,
            fcf: true,
            revenue: true,
            netIncome: true,
            operatingIncome: true,
          },
        },
      },
    }),
    loadCorporateActions().catch(() => []),
  ]);
  const byTicker = new Map(rows.map((r) => [r.ticker, r]));
  const today = new Date().toISOString().slice(0, 10);
  const asOfYear = Number(today.slice(0, 4));

  const raws: BrvmRawCompany[] = [];
  for (const co of dataset.companies) {
    const row = byTicker.get(co.ticker);
    const meta = (row?.profileMeta ?? null) as { sharesOutstanding?: number | null } | null;
    const tickerActions = actions.filter((a) => a.ticker === co.ticker);
    const income = mergeIncomeRowsBySource(
      (row?.financialRatios ?? []).map((r) => ({
        year: r.year,
        source: r.source,
        revenue: r.revenue,
        netIncome: r.netIncome,
        operatingIncome: r.operatingIncome,
      })),
    );
    const ratios = collapseCanonicalRatios(
      (row?.financialRatios ?? []).map((r) => ({
        year: r.year,
        source: r.source,
        per: num(r.per),
        pbRatio: num(r.pbRatio),
        roe: num(r.roe),
        netMargin: num(r.netMargin),
        debtRatio: num(r.debtRatio),
        revenueGrowth: num(r.revenueGrowth),
        fcf: num(r.fcf),
      })),
    );
    raws.push({
      ticker: co.ticker,
      name: co.name,
      sector: co.sector,
      shares: restateSharesOutstanding(num(meta?.sharesOutstanding), tickerActions),
      price: latestPrice(co.prices),
      income: income.map((i) => ({ year: i.year, netIncome: i.netIncome })),
      ratios,
      currentPbr: co.pbRatio,
      currentRoe: co.roe,
      currentDebtRatio: co.debtRatio,
      dividends: co.dividends,
    });
  }

  const { inputs, samples } = buildBrvmInputs(raws, asOfYear);
  const calibration = calibrateK(samples, config.calibration);
  const results: Record<string, ValuationResult> = {};
  for (const input of inputs) {
    const result = evaluateCompany(input, calibration, config);
    results[input.ticker] = result;
    logValuationAudit(input, result, { configVersion: config.version, asOf: today });
  }
  const calibrationList = Object.entries(calibration.byKey).map(([key, v]) => ({ key, k: v.k, peers: v.peers }));
  logCalibrationAudit({ exchange: "BRVM", asOf: today, config: config.version, calibration: calibrationList, n: inputs.length });
  return {
    exchange: "BRVM",
    asOf: today,
    configVersion: config.version,
    weights: config.weights,
    referenceYieldConfigured: config.growth.referenceYieldPercent.BRVM != null,
    calibration: calibrationList,
    results,
  };
}

const loadBrvmValuationCached = cachedLoader(loadBrvmValuationUncached, ["valuation-brvm-v1"], {
  revalidate: 600,
  tags: ["companies-full", "valuation"],
});

/** Instantané de valorisation BRVM, ou null si le calcul échoue (affiché « Valorisation indisponible »). */
export async function getBrvmValuation(): Promise<ValuationSnapshot | null> {
  try {
    return await loadBrvmValuationCached();
  } catch (err) {
    console.warn("[valuation] calcul BRVM indisponible :", err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Version compacte pour les listes. */
export async function getBrvmValuationLite(): Promise<ValuationLiteMap | null> {
  const snap = await getBrvmValuation();
  if (!snap) return null;
  const byTicker: ValuationLiteMap["byTicker"] = {};
  for (const [ticker, result] of Object.entries(snap.results)) byTicker[ticker] = toValuationLite(result);
  return { weights: snap.weights, byTicker };
}

/** Valorisation d'un titre BRVM pour sa fiche (jamais d'exception). */
export async function getBrvmCompanyValuation(ticker: string): Promise<CompanyValuationProp> {
  const snap = await getBrvmValuation();
  return {
    result: snap?.results[ticker.toUpperCase()] ?? null,
    asOf: snap?.asOf ?? null,
    weights: snap?.weights ?? DEFAULT_VALUATION_CONFIG.weights,
    referenceYieldConfigured: snap?.referenceYieldConfigured ?? false,
  };
}
