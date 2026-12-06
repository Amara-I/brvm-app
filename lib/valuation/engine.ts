// Évaluation d'une société : nombre de Graham calibré, consensus des justes valeurs,
// pilier valorisation 0–100 et sous-score qualité / dividende. Pur, sans base.
import { GROWTH_FORMULA_WARNING, isExchangeDisabled, type ValuationConfig } from "./config";
import { guardFamilyFor, valuationGroupFor } from "./classify";
import {
  applyGuard,
  epsGrowthPercent,
  evaluateGuards,
  grahamGrowthValue,
  grahamNumber,
  guardCapPoints,
  median,
  multiplierFor,
  pointsFromRatio,
  selectEps,
  signalFromRatio,
  type KCalibration,
} from "./graham";
import type { FairValue, ValuationCompanyInput, ValuationConfidence, ValuationResult, YearValue } from "./types";

/** Écart max / min des méthodes au-delà duquel la fiabilité n'est plus « haute ». */
export const MAX_METHOD_DISPERSION = 3;
/**
 * Méthode complémentaire écartée si sa valeur s'éloigne du cours de plus de ce facteur
 * (donnée incohérente : PER historique mal saisi, base de titres différente…).
 */
export const OTHER_METHOD_MAX_DEVIATION = 4;

function finite(x: number | null | undefined): x is number {
  return x != null && Number.isFinite(x);
}

function round(x: number | null, digits = 4): number | null {
  if (!finite(x)) return null;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/**
 * Sous-score qualité / dividende (0–100) : rendement (40 %), régularité sur 5 ans (35 %),
 * stabilité des bénéfices sur 5 ans (25 %). Composantes absentes renormalisées.
 */
export function qualityDividendPoints(input: {
  price: number | null;
  asOfYear: number;
  dividendHistory: readonly YearValue[];
  netIncomeHistory: readonly YearValue[];
}): number | null {
  const parts: Array<{ w: number; v: number }> = [];
  const since = input.asOfYear - 5;
  const divs = input.dividendHistory.filter((d) => d.year >= since && d.year < input.asOfYear + 1);
  const lastPaid = [...input.dividendHistory]
    .filter((d) => finite(d.value) && (d.value as number) > 0)
    .sort((a, b) => b.year - a.year)[0];
  if (finite(input.price) && input.price > 0) {
    const fresh = lastPaid && input.asOfYear - lastPaid.year <= 2 ? (lastPaid.value as number) : 0;
    const yieldPct = (fresh / input.price) * 100;
    // 0 % → 0 ; 8 % et plus → 100.
    parts.push({ w: 0.4, v: Math.min(100, (yieldPct / 8) * 100) });
  }
  if (input.dividendHistory.length > 0) {
    const paidYears = new Set(divs.filter((d) => finite(d.value) && (d.value as number) > 0).map((d) => d.year));
    parts.push({ w: 0.35, v: Math.min(100, (paidYears.size / 5) * 100) });
  }
  const ni = input.netIncomeHistory.filter((r) => r.year >= since && finite(r.value));
  if (ni.length > 0) {
    const losses = ni.filter((r) => (r.value as number) < 0).length;
    parts.push({ w: 0.25, v: Math.max(0, 100 - losses * 34) });
  }
  if (parts.length === 0) return null;
  const totalW = parts.reduce((s, p) => s + p.w, 0);
  return parts.reduce((s, p) => s + p.w * p.v, 0) / totalW;
}

export function evaluateCompany(
  input: ValuationCompanyInput,
  calibration: KCalibration,
  config: ValuationConfig,
): ValuationResult {
  const exchange = input.exchange.trim().toUpperCase();
  const group = valuationGroupFor(input);
  const guardFamily = guardFamilyFor(input);
  const warnings: string[] = [];
  const quality = qualityDividendPoints(input);

  const guard = evaluateGuards({
    family: guardFamily,
    asOfYear: input.asOfYear,
    netIncomeHistory: input.netIncomeHistory,
    bvps: input.bvps,
    debtToEquityPercent: input.debtToEquityPercent,
    currentRatio: input.currentRatio,
    roePercent: input.roePercent,
    cfg: config.guards,
  });

  const base = {
    ticker: input.ticker,
    exchange,
    advisory_only: true as const,
  };

  if (isExchangeDisabled(config, exchange)) {
    return {
      ...base,
      graham_number: null,
      graham_growth_value: null,
      valuation_signal: 0,
      confidence: "unavailable",
      contribution_to_score: 0,
      warnings: ["exchange_unavailable"],
      details: {
        group,
        guardFamily,
        k: null,
        kSource: null,
        kPeers: 0,
        epsUsed: null,
        epsMode: null,
        epsYears: [],
        bvps: null,
        bvpsSource: null,
        nullReason: "exchange_unavailable",
        priceToGraham: null,
        grahamGapPercent: null,
        impliedPe: null,
        impliedPb: null,
        rawSignal: 0,
        guard,
        growthRatePercent: null,
        growthWarning: GROWTH_FORMULA_WARNING,
        fairValues: [],
        consensus: null,
        consensusRatio: null,
        valuationPoints: null,
        qualityPoints: null,
      },
    };
  }

  const eps = selectEps(input.epsHistory, input.asOfYear);
  if (eps.stale) warnings.push("stale_accounts");
  if (eps.mode === "ttm") warnings.push("eps_ttm_fallback");
  if (input.bvpsSource === "pbr") warnings.push("bvps_from_pbr");
  const mult = multiplierFor(calibration, exchange, group);
  if (mult.source === "exchange") warnings.push("k_exchange_fallback");

  let gn = grahamNumber(mult.k, eps.eps, input.bvps);
  if (eps.stale) gn = { value: null, reason: "stale_accounts" };
  const price = finite(input.price) && input.price > 0 ? input.price : null;
  if (price == null) warnings.push("missing_price");
  if (gn.reason) warnings.push(gn.reason);

  const priceToGraham = gn.value != null && price != null ? price / gn.value : null;
  const rawSignal = signalFromRatio(priceToGraham, config.thresholds);
  const signal = applyGuard(rawSignal, guard);
  if (signal !== rawSignal) warnings.push("guard_downgrade");

  // Formule de croissance : uniquement indicative, masquée tant que Y n'est pas configuré.
  const latestEps = [...input.epsHistory]
    .filter((r) => finite(r.value))
    .sort((a, b) => b.year - a.year)[0]?.value ?? null;
  const growthRate = epsGrowthPercent(input.epsHistory);
  const growth = grahamGrowthValue({
    eps: eps.stale ? null : latestEps,
    growthPercent: growthRate,
    referenceYieldPercent: config.growth.referenceYieldPercent[exchange] ?? null,
    capPercent: config.growth.capPercent,
  });
  warnings.push(...growth.warnings);

  // Consensus : médiane des justes valeurs indépendantes (Graham calibré inclus).
  const fairValues: FairValue[] = [];
  if (gn.value != null) fairValues.push({ method: "GRAHAM_CAL", value: gn.value });
  for (const fv of input.otherFairValues) {
    if (!finite(fv.value) || fv.value <= 0 || fv.method === "GRAHAM_CAL") continue;
    if (price != null) {
      const dev = fv.value / price;
      if (dev > OTHER_METHOD_MAX_DEVIATION || dev < 1 / OTHER_METHOD_MAX_DEVIATION) {
        warnings.push("method_outlier_excluded");
        continue;
      }
    }
    fairValues.push(fv);
  }
  const consensus = median(fairValues.map((f) => f.value));
  const consensusRatio = consensus != null && price != null ? price / consensus : null;
  let valuationPoints = pointsFromRatio(consensusRatio);
  if (valuationPoints != null && signal !== rawSignal) {
    valuationPoints = Math.min(valuationPoints, guardCapPoints(signal, config.thresholds));
  }

  // Fiabilité : haute = Graham strict 3 ans + fonds propres publiés + ≥ 2 méthodes cohérentes.
  let confidence: ValuationConfidence = "unavailable";
  if (valuationPoints != null) {
    const values = fairValues.map((f) => f.value);
    const dispersion = values.length > 1 ? Math.max(...values) / Math.min(...values) : Infinity;
    const strict =
      gn.value != null && eps.mode === "avg3y" && input.bvpsSource === "equity" && fairValues.length >= 2;
    confidence = strict && dispersion <= MAX_METHOD_DISPERSION ? "high" : "medium";
    if (fairValues.length >= 2 && dispersion > MAX_METHOD_DISPERSION) warnings.push("methods_dispersed");
  }

  return {
    ...base,
    graham_number: round(gn.value),
    graham_growth_value: round(growth.value),
    valuation_signal: signal,
    confidence,
    contribution_to_score: signal,
    warnings: [...new Set(warnings)],
    details: {
      group,
      guardFamily,
      k: round(mult.k),
      kSource: mult.source,
      kPeers: mult.peers,
      epsUsed: round(eps.eps),
      epsMode: eps.mode,
      epsYears: eps.years,
      bvps: round(input.bvps),
      bvpsSource: input.bvpsSource,
      nullReason: gn.reason,
      priceToGraham: round(priceToGraham),
      grahamGapPercent: gn.value != null && price != null ? round(((gn.value - price) / price) * 100, 2) : null,
      impliedPe: gn.value != null && finite(eps.eps) && eps.eps > 0 ? round(gn.value / eps.eps, 2) : null,
      impliedPb: gn.value != null && finite(input.bvps) && input.bvps > 0 ? round(gn.value / input.bvps, 2) : null,
      rawSignal,
      guard,
      growthRatePercent: round(growth.growthUsed ?? growthRate, 2),
      growthWarning: GROWTH_FORMULA_WARNING,
      fairValues: fairValues.map((f) => ({ method: f.method, value: round(f.value) as number })),
      consensus: round(consensus),
      consensusRatio: round(consensusRatio),
      valuationPoints: round(valuationPoints, 2),
      qualityPoints: round(quality, 2),
    },
  };
}
