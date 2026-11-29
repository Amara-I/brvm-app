// Valorisation prévisionnelle : projection mécanique 2026–2028 à partir des
// comptes publiés. Aucune donnée n'est inventée : une entrée manquante ou
// hors seuil reste N/D, avec une raison. Ce n'est ni un objectif de cours
// ni un conseil en investissement.

import { cagrPercent, dividendYieldPercent, median, payoutPercent } from "@/lib/ngx/valuation";
import {
  valuationRangeMode,
  type HistoricalPerMedian,
  type ValuationRangeMode,
} from "@/lib/fundamental/valuation-methods";

/** Plafond et plancher du TCAM de BPA retenu (en %). */
export const FORWARD_CAGR_FLOOR_PERCENT = -10;
export const FORWARD_CAGR_CAP_PERCENT = 15;

/** Taux d'actualisation Gordon, en décimal (10 %). */
export const FORWARD_GORDON_K = 0.1;

/** Gordon n'est calculé que si g < k − cette marge (0,5 point → g < 9,5 %). */
export const FORWARD_GORDON_MIN_SPREAD = 0.005;

export const FORWARD_BASE_YEAR = 2025;
export const FORWARD_YEARS = [2026, 2027, 2028] as const;
export const FORWARD_CAGR_SPAN = 3;

function finite(n: number | null | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

export function clipGrowthPercent(rawPercent: number): number {
  return Math.min(FORWARD_CAGR_CAP_PERCENT, Math.max(FORWARD_CAGR_FLOOR_PERCENT, rawPercent));
}

export type ForwardSkipReason = "missingPrice" | "missingBaseEps" | "negativeEps" | "missingCagr";

export type GordonSkipReason = "growthAboveK" | "missingDps" | "missingGrowth";

export type ForwardDpsMode = "payout" | "lastDpsGrown" | "none";

export type ForwardFairValueMethod = "HISTORICAL_PE" | "GORDON";

export interface ForwardYearPoint {
  year: number;
  value: number | null;
}

export interface ForwardValuationInput {
  price: number | null;
  /** YYYY-MM-DD. Sert à marquer l'année civile en cours. */
  today: string;
  epsByYear: readonly ForwardYearPoint[];
  dpsByYear: readonly ForwardYearPoint[];
  historicalPer: HistoricalPerMedian | null;
  /** true si les montants par action ont déjà été ajustés d'une division. */
  splitAdjusted?: boolean;
  baseYear?: number;
}

export interface ForwardYearRow {
  year: number;
  /** true si l'année de la colonne est l'année civile de `today`. */
  currentYearEstimate: boolean;
  eps: number | null;
  dps: number | null;
  forwardPer: number | null;
  forwardYieldPercent: number | null;
}

export interface ForwardFairValue {
  method: ForwardFairValueMethod;
  value: number;
  priceGapPercent: number;
}

export interface ForwardValuation {
  baseYear: number;
  baseEps: number | null;
  baseDps: number | null;
  basePer: number | null;
  baseYieldPercent: number | null;
  growthRawPercent: number | null;
  growthClippedPercent: number | null;
  growthFromYear: number | null;
  growthToYear: number | null;
  payoutPercent: number | null;
  dpsMode: ForwardDpsMode;
  historicalPer: HistoricalPerMedian | null;
  gordonK: number;
  splitAdjusted: boolean;
  calendarYear: number | null;
  years: ForwardYearRow[];
  fairValues: ForwardFairValue[];
  rangeMode: ValuationRangeMode;
  low: number | null;
  high: number | null;
  mid: number | null;
  gapToMidPercent: number | null;
  skipReason: ForwardSkipReason | null;
  gordonSkipReason: GordonSkipReason | null;
}

function calendarYearOf(today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(today)) return null;
  const year = Number(today.slice(0, 4));
  return Number.isInteger(year) ? year : null;
}

function pickYear(rows: readonly ForwardYearPoint[], year: number): number | null {
  const found = rows.find((row) => row.year === year);
  return found && finite(found.value) ? found.value : null;
}

function emptyYears(baseYear: number, calendarYear: number | null, baseEps: number | null, baseDps: number | null): ForwardYearRow[] {
  const published: ForwardYearRow = {
    year: baseYear,
    currentYearEstimate: false,
    eps: baseEps,
    dps: baseDps,
    forwardPer: null,
    forwardYieldPercent: null,
  };
  const forwards = FORWARD_YEARS.map((year) => ({
    year,
    currentYearEstimate: calendarYear === year,
    eps: null,
    dps: null,
    forwardPer: null,
    forwardYieldPercent: null,
  }));
  return [published, ...forwards];
}

function emptyResult(input: ForwardValuationInput, over: Partial<ForwardValuation>): ForwardValuation {
  const baseYear = input.baseYear ?? FORWARD_BASE_YEAR;
  const calendarYear = calendarYearOf(input.today);
  const baseEps = over.baseEps ?? pickYear(input.epsByYear, baseYear);
  const baseDps = over.baseDps ?? pickYear(input.dpsByYear, baseYear);
  const price = finite(input.price) && input.price > 0 ? input.price : null;
  return {
    baseYear,
    baseEps,
    baseDps,
    basePer: price != null && finite(baseEps) && baseEps > 0 ? price / baseEps : null,
    baseYieldPercent: dividendYieldPercent(baseDps, price),
    growthRawPercent: null,
    growthClippedPercent: null,
    growthFromYear: null,
    growthToYear: null,
    payoutPercent: null,
    dpsMode: "none",
    historicalPer: input.historicalPer,
    gordonK: FORWARD_GORDON_K,
    splitAdjusted: input.splitAdjusted === true,
    calendarYear,
    years: emptyYears(baseYear, calendarYear, baseEps, baseDps),
    fairValues: [],
    rangeMode: "none",
    low: null,
    high: null,
    mid: null,
    gapToMidPercent: null,
    skipReason: null,
    gordonSkipReason: null,
    ...over,
  };
}

/**
 * Projection 2025 publié + 2026/2027/2028.
 * TCAM 3 ans du BPA, plafonné à [−10 %, +15 %]. Dividende : taux de
 * distribution 2025 s'il est dans (0, 100 %], sinon dernier DPS cultivé au
 * même g. Valeur indicative : BPA 2026 × PER médian historique, et Gordon
 * à 10 % seulement si g < 9,5 %.
 */
export function estimateForwardValuation(input: ForwardValuationInput): ForwardValuation {
  const baseYear = input.baseYear ?? FORWARD_BASE_YEAR;
  const calendarYear = calendarYearOf(input.today);
  const price = finite(input.price) && input.price > 0 ? input.price : null;
  const baseEps = pickYear(input.epsByYear, baseYear);
  const baseDps = pickYear(input.dpsByYear, baseYear);
  const splitAdjusted = input.splitAdjusted === true;
  const historicalPer = input.historicalPer;

  const base = (): Partial<ForwardValuation> => ({
    baseYear,
    baseEps,
    baseDps,
    basePer: price != null && finite(baseEps) && baseEps > 0 ? price / baseEps : null,
    baseYieldPercent: dividendYieldPercent(baseDps, price),
    historicalPer,
    splitAdjusted,
    calendarYear,
  });

  if (price == null) {
    return emptyResult(input, { ...base(), skipReason: "missingPrice" });
  }
  if (!finite(baseEps)) {
    return emptyResult(input, { ...base(), skipReason: "missingBaseEps" });
  }
  if (baseEps <= 0) {
    return emptyResult(input, { ...base(), skipReason: "negativeEps" });
  }

  const fromYear = baseYear - FORWARD_CAGR_SPAN;
  const startEps = pickYear(input.epsByYear, fromYear);
  const growthRawPercent = cagrPercent(startEps, baseEps, FORWARD_CAGR_SPAN);
  if (growthRawPercent == null) {
    return emptyResult(input, {
      ...base(),
      growthFromYear: finite(startEps) ? fromYear : null,
      growthToYear: baseYear,
      skipReason: "missingCagr",
    });
  }
  const growthClippedPercent = clipGrowthPercent(growthRawPercent);
  const g = growthClippedPercent / 100;

  const payout = finite(baseDps) ? payoutPercent(baseDps, baseEps) : null;
  let dpsMode: ForwardDpsMode = "none";
  if (finite(payout) && payout > 0 && payout <= 100) dpsMode = "payout";
  else if (finite(baseDps) && baseDps >= 0) dpsMode = "lastDpsGrown";

  const published: ForwardYearRow = {
    year: baseYear,
    currentYearEstimate: false,
    eps: baseEps,
    dps: baseDps,
    forwardPer: price / baseEps,
    forwardYieldPercent: dividendYieldPercent(baseDps, price),
  };

  const forwards: ForwardYearRow[] = FORWARD_YEARS.map((year, index) => {
    const steps = index + 1;
    const eps = baseEps * (1 + g) ** steps;
    let dps: number | null = null;
    if (dpsMode === "payout" && payout != null) dps = eps * (payout / 100);
    else if (dpsMode === "lastDpsGrown" && finite(baseDps)) dps = baseDps * (1 + g) ** steps;
    return {
      year,
      currentYearEstimate: calendarYear === year,
      eps,
      dps,
      forwardPer: eps > 0 ? price / eps : null,
      forwardYieldPercent: dividendYieldPercent(dps, price),
    };
  });

  const eps2026 = forwards[0]?.eps ?? null;
  const dps2026 = forwards[0]?.dps ?? null;
  const fairValues: ForwardFairValue[] = [];

  if (historicalPer != null && historicalPer.median > 0 && finite(eps2026) && eps2026 > 0) {
    const value = historicalPer.median * eps2026;
    if (value > 0) {
      fairValues.push({
        method: "HISTORICAL_PE",
        value,
        priceGapPercent: ((price - value) / value) * 100,
      });
    }
  }

  let gordonSkipReason: GordonSkipReason | null = null;
  if (!finite(growthClippedPercent)) gordonSkipReason = "missingGrowth";
  else if (g >= FORWARD_GORDON_K - FORWARD_GORDON_MIN_SPREAD) gordonSkipReason = "growthAboveK";
  else if (!finite(dps2026) || dps2026 <= 0) gordonSkipReason = "missingDps";
  else {
    const value = dps2026 / (FORWARD_GORDON_K - g);
    if (value > 0) {
      fairValues.push({
        method: "GORDON",
        value,
        priceGapPercent: ((price - value) / value) * 100,
      });
    } else {
      gordonSkipReason = "missingDps";
    }
  }

  const values = fairValues.map((item) => item.value);
  const low = values.length > 0 ? Math.min(...values) : null;
  const high = values.length > 0 ? Math.max(...values) : null;
  const mid = values.length > 0 ? median(values) : null;
  const rangeMode = valuationRangeMode(fairValues.length);

  return {
    baseYear,
    baseEps,
    baseDps,
    basePer: price / baseEps,
    baseYieldPercent: dividendYieldPercent(baseDps, price),
    growthRawPercent,
    growthClippedPercent,
    growthFromYear: fromYear,
    growthToYear: baseYear,
    payoutPercent: payout,
    dpsMode,
    historicalPer,
    gordonK: FORWARD_GORDON_K,
    splitAdjusted,
    calendarYear,
    years: [published, ...forwards],
    fairValues,
    rangeMode,
    low,
    high,
    mid,
    gapToMidPercent: mid != null && mid > 0 ? ((price - mid) / mid) * 100 : null,
    skipReason: null,
    gordonSkipReason,
  };
}
