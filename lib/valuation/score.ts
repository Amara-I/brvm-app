// « Score valorisation » : 45 % valorisation, 20 % technique, 20 % risque, 15 % qualité / dividende.
// Le score historique reste inchangé et demeure la référence des alertes et de BourseBot.
import { signalFromComposite, type TradeSignal } from "@/lib/calc/calc-metrics";
import { normalizedWeights, type ValuationWeights } from "./config";

export interface ValuationScoreInput {
  /** Pilier valorisation 0–100 ; null = valorisation indisponible → pas de score. */
  valuationPoints: number | null;
  /** Score technique 0–100 (le même que le score historique). */
  technicalScore: number | null;
  /** Score de risque 0–100 (élevé = risqué), inversé dans le calcul. */
  riskScore: number | null;
  /** Sous-score qualité / dividende 0–100. */
  qualityPoints: number | null;
}

export interface ValuationScore {
  score: number;
  signal: TradeSignal;
  /** Contributions pondérées (points sur 100) par pilier, après renormalisation. */
  breakdown: { valuation: number; technical: number | null; risk: number | null; quality: number | null };
}

function finite(x: number | null | undefined): x is number {
  return x != null && Number.isFinite(x);
}

function clamp100(x: number): number {
  return Math.min(100, Math.max(0, x));
}

export function computeValuationScore(input: ValuationScoreInput, weights: ValuationWeights): ValuationScore | null {
  if (!finite(input.valuationPoints)) return null;
  const w = normalizedWeights(weights);
  const pillars: Array<{ key: keyof ValuationScore["breakdown"]; w: number; v: number | null }> = [
    { key: "valuation", w: w.valuation, v: clamp100(input.valuationPoints) },
    { key: "technical", w: w.technical, v: finite(input.technicalScore) ? clamp100(input.technicalScore) : null },
    { key: "risk", w: w.risk, v: finite(input.riskScore) ? clamp100(100 - input.riskScore) : null },
    { key: "quality", w: w.quality, v: finite(input.qualityPoints) ? clamp100(input.qualityPoints) : null },
  ];
  const present = pillars.filter((p) => p.v != null && p.w > 0);
  const totalW = present.reduce((s, p) => s + p.w, 0);
  if (!(totalW > 0)) return null;
  const breakdown: ValuationScore["breakdown"] = { valuation: 0, technical: null, risk: null, quality: null };
  let score = 0;
  for (const p of present) {
    const contribution = ((p.w / totalW) * (p.v as number));
    breakdown[p.key] = Math.round(contribution * 10) / 10;
    score += contribution;
  }
  const rounded = Math.round(clamp100(score));
  return { score: rounded, signal: signalFromComposite(rounded, finite(input.riskScore) ? input.riskScore : 50), breakdown };
}

/** Libellé de la contribution Graham : « +1 (sous-évalué) ». */
export function contributionKey(signal: number): "strongUnder" | "under" | "fair" | "over" | "strongOver" {
  if (signal >= 2) return "strongUnder";
  if (signal === 1) return "under";
  if (signal === 0) return "fair";
  if (signal === -1) return "over";
  return "strongOver";
}

export function formatContribution(signal: number): string {
  return signal > 0 ? `+${signal}` : String(signal);
}
