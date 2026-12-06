// Données de valorisation transmises à la fiche société (sérialisables).
import type { ValuationWeights } from "./config";
import type { ValuationResult } from "./types";

export type CompanyValuationProp = {
  /** null = valorisation indisponible (données insuffisantes, place désactivée, calcul en échec). */
  result: ValuationResult | null;
  asOf: string | null;
  weights: ValuationWeights;
  referenceYieldConfigured: boolean;
};
