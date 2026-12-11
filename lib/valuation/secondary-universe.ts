// Valorisation d'une place secondaire (NGX, GSE). Une place désactivée par `valuation_config` → « Valorisation indisponible ».
import { cachedLoader } from "@/lib/cache/market-cache";
import { loadNgxUniverse } from "@/lib/markets/ngx-sheet";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { computeCompanyMetrics } from "@/lib/ngx/sheet-model";
import { logCalibrationAudit, logValuationAudit } from "./audit";
import type { ValuationSnapshot } from "./brvm-universe";
import { DEFAULT_VALUATION_CONFIG, isExchangeDisabled } from "./config";
import { loadValuationConfig } from "./config-db";
import { evaluateCompany } from "./engine";
import { calibrateK } from "./graham";
import { buildSecondaryInputs } from "./ngx-inputs";
import type { CompanyValuationProp } from "./sheet";
import type { ValuationResult } from "./types";
import { toValuationLite, type ValuationLiteMap } from "./view";

async function loadSecondaryValuationUncached(market: SecondaryMarketCode): Promise<ValuationSnapshot> {
  const config = await loadValuationConfig();
  const today = new Date().toISOString().slice(0, 10);
  const base = {
    exchange: market,
    asOf: today,
    configVersion: config.version,
    weights: config.weights,
    referenceYieldConfigured: config.growth.referenceYieldPercent[market] != null,
  };
  if (isExchangeDisabled(config, market)) return { ...base, calibration: [], results: {} };

  const { universe } = await loadNgxUniverse(market);
  const metrics = universe.map((c) => ({ c, m: computeCompanyMetrics(c, today) }));
  const { inputs, samples } = buildSecondaryInputs(metrics, market, Number(today.slice(0, 4)));
  const calibration = calibrateK(samples, config.calibration);
  const results: Record<string, ValuationResult> = {};
  for (const input of inputs) {
    const result = evaluateCompany(input, calibration, config);
    results[input.ticker] = result;
    logValuationAudit(input, result, { configVersion: config.version, asOf: today });
  }
  const calibrationList = Object.entries(calibration.byKey).map(([key, v]) => ({ key, k: v.k, peers: v.peers }));
  logCalibrationAudit({ exchange: market, asOf: today, config: config.version, calibration: calibrationList, n: inputs.length });
  return { ...base, calibration: calibrationList, results };
}

const byMarket = new Map<string, (market: SecondaryMarketCode) => Promise<ValuationSnapshot>>();

function cachedFor(market: SecondaryMarketCode) {
  let loader = byMarket.get(market);
  if (!loader) {
    loader = cachedLoader(loadSecondaryValuationUncached, ["valuation-secondary-v1", market], {
      revalidate: 600,
      tags: [`${market.toLowerCase()}-market`, "valuation"],
    });
    byMarket.set(market, loader);
  }
  return loader;
}

export async function getSecondaryValuation(market: SecondaryMarketCode): Promise<ValuationSnapshot | null> {
  try {
    return await cachedFor(market)(market);
  } catch (err) {
    console.warn(`[valuation] calcul ${market} indisponible :`, err instanceof Error ? err.message : String(err));
    return null;
  }
}

export async function getSecondaryValuationLite(market: SecondaryMarketCode): Promise<ValuationLiteMap | null> {
  const snap = await getSecondaryValuation(market);
  if (!snap) return null;
  const byTicker: ValuationLiteMap["byTicker"] = {};
  for (const [ticker, result] of Object.entries(snap.results)) byTicker[ticker] = toValuationLite(result);
  return { weights: snap.weights, byTicker };
}

/**
 * Fiche d'une place secondaire. Place désactivée (`disabled_exchanges`) : résultat « indisponible » explicite
 * (raison exchange_unavailable), pour que la fiche l'affiche plutôt que de masquer la section.
 */
export async function getSecondaryCompanyValuation(
  market: SecondaryMarketCode,
  ticker: string,
): Promise<CompanyValuationProp> {
  const snap = await getSecondaryValuation(market);
  let result = snap?.results[ticker.toUpperCase()] ?? null;
  if (!result && snap && Object.keys(snap.results).length === 0) {
    result = unavailableResult(market, ticker);
  }
  return {
    result,
    asOf: snap?.asOf ?? null,
    weights: snap?.weights ?? DEFAULT_VALUATION_CONFIG.weights,
    referenceYieldConfigured: snap?.referenceYieldConfigured ?? false,
  };
}

function unavailableResult(market: string, ticker: string): ValuationResult {
  return evaluateCompany(
    {
      exchange: market,
      ticker: ticker.toUpperCase(),
      name: ticker,
      sector: "",
      price: null,
      asOfYear: new Date().getUTCFullYear(),
      epsHistory: [],
      netIncomeHistory: [],
      bvps: null,
      bvpsSource: null,
      dividendHistory: [],
      debtToEquityPercent: null,
      currentRatio: null,
      roePercent: null,
      otherFairValues: [],
    },
    { byKey: {} },
    { ...DEFAULT_VALUATION_CONFIG, disabledExchanges: [market.toUpperCase()] },
  );
}
