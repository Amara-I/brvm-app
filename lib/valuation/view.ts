// Vues compactes du résultat de valorisation pour les listes (screener, marché) — sérialisables.
import type { ValuationWeights } from "./config";
import { computeValuationScore, type ValuationScore } from "./score";
import type { ValuationConfidence, ValuationResult, ValuationSignal } from "./types";

export interface ValuationLite {
  valuationPoints: number | null;
  qualityPoints: number | null;
  contribution: ValuationSignal;
  confidence: ValuationConfidence;
  /** Place désactivée ou aucune juste valeur. */
  unavailable: boolean;
}

export interface ValuationLiteMap {
  weights: ValuationWeights;
  byTicker: Record<string, ValuationLite>;
}

export function toValuationLite(result: ValuationResult): ValuationLite {
  return {
    valuationPoints: result.details.valuationPoints,
    qualityPoints: result.details.qualityPoints,
    contribution: result.contribution_to_score,
    confidence: result.confidence,
    unavailable: result.details.valuationPoints == null,
  };
}

/** Score valorisation d'une ligne à partir des métriques déjà calculées (technique, risque). */
export function valuationScoreForRow(
  lite: ValuationLite | null | undefined,
  metrics: { technicalScore: number; riskAnalysis: { riskScore: number } } | null | undefined,
  weights: ValuationWeights,
): ValuationScore | null {
  if (!lite || lite.unavailable) return null;
  return computeValuationScore(
    {
      valuationPoints: lite.valuationPoints,
      technicalScore: metrics ? metrics.technicalScore : null,
      riskScore: metrics ? metrics.riskAnalysis.riskScore : null,
      qualityPoints: lite.qualityPoints,
    },
    weights,
  );
}
