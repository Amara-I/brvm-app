// Module « Score valorisation » (Graham calibré) — types partagés.
// Logique pure : aucun accès base ici (voir universe.ts / config-db.ts côté serveur).

/** Groupe de calibration du multiplicateur K (même jour, par place). */
export type ValuationGroup = "banks" | "insurance" | "others";

/** Famille de garde-fous défensifs : les ratios de liquidité / dette n'ont pas de sens pour une banque. */
export type GuardFamily = "financial" | "nonFinancial";

/** Signal de valorisation discret (option A : seuils sur cours / valeur Graham). */
export type ValuationSignal = -2 | -1 | 0 | 1 | 2;

/** Fiabilité affichée : Haute / Moyenne / Non disponible. */
export type ValuationConfidence = "high" | "medium" | "unavailable";

export type GrahamNullReason =
  | "negative_earnings"
  | "negative_book_value"
  | "missing_earnings"
  | "missing_book_value"
  | "stale_accounts"
  | "missing_multiplier"
  | "missing_price"
  | "exchange_unavailable";

export type EpsMode = "avg3y" | "ttm";

export type FairValueMethod = "GRAHAM_CAL" | "HIST_PE" | "HIST_PB" | "DIVIDEND";

export interface FairValue {
  method: FairValueMethod;
  value: number;
}

export interface YearValue {
  year: number;
  value: number | null;
}

export interface GuardCriterion {
  key: "noLoss5y" | "positiveEquity" | "debtToEquity" | "currentRatio" | "roe" | "solvency";
  status: "pass" | "fail" | "dormant";
  value: number | null;
  threshold: number | null;
}

export interface GuardResult {
  family: GuardFamily;
  criteria: GuardCriterion[];
  /** Au moins un critère actif en échec → le signal positif perd un cran. */
  failed: boolean;
}

/** Entrées d'une société, toutes sur la même base de titres que le cours. */
export interface ValuationCompanyInput {
  exchange: string;
  ticker: string;
  name: string;
  sector: string;
  price: number | null;
  /** Année de référence (ex. année du dernier cours). Sert à juger la fraîcheur des comptes. */
  asOfYear: number;
  /** BPA par exercice (devise de cotation, base actuelle de titres). */
  epsHistory: YearValue[];
  /** Résultat net par exercice (unité libre, seul le signe compte). */
  netIncomeHistory: YearValue[];
  /** Capitaux propres par action du dernier exercice. */
  bvps: number | null;
  /** « equity » = fonds propres publiés ; « pbr » = déduit du cours / PBR (fiabilité moindre). */
  bvpsSource: "equity" | "pbr" | null;
  /** Dividende par action versé par exercice (base actuelle de titres). */
  dividendHistory: YearValue[];
  debtToEquityPercent: number | null;
  currentRatio: number | null;
  roePercent: number | null;
  /** Autres justes valeurs indépendantes (historique PER / PBR, dividende). */
  otherFairValues: FairValue[];
}

export interface ValuationDetails {
  group: ValuationGroup;
  guardFamily: GuardFamily;
  k: number | null;
  kSource: "group" | "exchange" | null;
  kPeers: number;
  epsUsed: number | null;
  epsMode: EpsMode | null;
  epsYears: number[];
  bvps: number | null;
  bvpsSource: "equity" | "pbr" | null;
  nullReason: GrahamNullReason | null;
  /** Cours / nombre de Graham. */
  priceToGraham: number | null;
  /** Écart de la valeur Graham au cours, en % du cours (positif = décote). */
  grahamGapPercent: number | null;
  impliedPe: number | null;
  impliedPb: number | null;
  rawSignal: ValuationSignal;
  guard: GuardResult;
  growthRatePercent: number | null;
  growthWarning: string;
  fairValues: FairValue[];
  consensus: number | null;
  consensusRatio: number | null;
  /** Pilier valorisation 0–100 (null = indisponible). */
  valuationPoints: number | null;
  /** Sous-score qualité / dividende 0–100 (null = aucune donnée). */
  qualityPoints: number | null;
}

/** Sortie JSON demandée par la spécification + détail pour l'affichage. */
export interface ValuationResult {
  ticker: string;
  exchange: string;
  graham_number: number | null;
  graham_growth_value: number | null;
  valuation_signal: ValuationSignal;
  confidence: ValuationConfidence;
  contribution_to_score: ValuationSignal;
  advisory_only: true;
  warnings: string[];
  details: ValuationDetails;
}
