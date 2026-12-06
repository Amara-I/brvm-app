// Journal d'audit des calculs (logs serveur). Données de marché uniquement : aucune donnée personnelle.
import type { ValuationCompanyInput, ValuationResult } from "./types";

export interface ValuationAuditContext {
  configVersion: string;
  asOf: string;
}

function silent(): boolean {
  return process.env.VITEST === "true" || process.env.NODE_ENV === "test" || process.env.VALUATION_AUDIT_LOG === "off";
}

/** Une ligne JSON par société : entrées, K, méthode, résultat. Grep : `valuation.audit`. */
export function logValuationAudit(
  input: ValuationCompanyInput,
  result: ValuationResult,
  ctx: ValuationAuditContext,
): void {
  if (silent()) return;
  const line = {
    evt: "valuation.audit",
    asOf: ctx.asOf,
    config: ctx.configVersion,
    exchange: result.exchange,
    ticker: result.ticker,
    inputs: {
      price: input.price,
      eps: input.epsHistory.filter((r) => r.value != null).slice(-5),
      bvps: input.bvps,
      bvpsSource: input.bvpsSource,
      de: input.debtToEquityPercent,
      cr: input.currentRatio,
      roe: input.roePercent,
      others: input.otherFairValues,
    },
    k: result.details.k,
    kSource: result.details.kSource,
    epsMode: result.details.epsMode,
    gn: result.graham_number,
    ratio: result.details.priceToGraham,
    signal: result.valuation_signal,
    rawSignal: result.details.rawSignal,
    consensus: result.details.consensus,
    points: result.details.valuationPoints,
    confidence: result.confidence,
    warnings: result.warnings,
  };
  console.info(JSON.stringify(line));
}

/** Résumé de calibration (une ligne par calcul d'univers). */
export function logCalibrationAudit(payload: Record<string, unknown>): void {
  if (silent()) return;
  console.info(JSON.stringify({ evt: "valuation.calibration", ...payload }));
}
