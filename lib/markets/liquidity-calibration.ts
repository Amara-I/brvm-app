// Calibrage de la liquidité par place secondaire (phase 4.1 du plan GSE, décision n° 5).
//
// Le moteur de note et de signal est commun à la NGX et à la GSE. Seuls les seuils de liquidité
// dépendent de la place : valeur échangée en devise locale (₦, GH₵), part de séances avec échange
// et garde-fous propres au marché étroit de la GSE (≈ 25 à 30 % des lignes sans échange).
// Module pur, sans import : utilisable côté client et par les tests.
//
// NGX : valeurs historiques, inchangées (aucun garde-fou supplémentaire, rien ne bouge).
// GSE : calibrage sur 39 titres réels (séance du 15/12/2026), voir docs/gse-analyse.md.

type Curve = ReadonlyArray<readonly [number, number]>;

export interface LiquidityBands {
  /** Valeur moyenne échangée par séance (60 séances, devise de la place) au-dessus de laquelle le titre est liquide. */
  ok: number;
  /** En dessous : titre peu liquide (critère négatif). */
  low: number;
  /** Part de séances avec échange à partir de laquelle le titre est « actif ». */
  tradedRatioOk: number;
  /** En dessous de cette part de séances avec échange, le titre est jugé illiquide. */
  noTradeIlliquidBelow: number;
}

export interface LiquidityCalibration {
  bands: LiquidityBands;
  /** Valeur moyenne échangée par séance (devise de la place) → points 0–100 du critère « liquidité » du pilier risque. */
  scoreCurve: Curve;
  /**
   * Garde-fous des marchés étroits. Part de séances avec échange sur les 60 dernières :
   * - sous `neutralizeBelow` : le cours est surtout un cours reporté. Signal technique neutralisé
   *   (Conserver, confiance faible), tendance et volatilité écartées de la note (seule la liquidité garde le pilier risque) ;
   * - sous `capConfidenceBelow` : pas de confiance élevée, pas de signal fort, note au mieux de confiance moyenne.
   * `null` = pas de garde-fou (NGX).
   */
  guard: LiquidityGuard | null;
  /**
   * Le cache compact des séries (`chart_series`) n'écrit pas les volumes à 0 : relu, un volume absent y veut dire
   * « aucun échange » (GSE : la base n'a aucun volume nul-absent, 0 = séance sans échange). Pour ces places, les
   * listes (écran de tri, détail de ligne) rétablissent le 0 afin de lire la même liquidité que la fiche.
   */
  nullVolumeMeansNoTrade: boolean;
}

export interface LiquidityGuard {
  neutralizeBelow: number;
  capConfidenceBelow: number;
}

/** Fenêtre de mesure de la part de séances avec échange (séances). Alignée sur `priceStats`. */
export const TRADED_RATIO_WINDOW = 60;
/** Nombre minimal de séances avec volume connu pour mesurer cette part. */
export const TRADED_RATIO_MIN_SESSIONS = 20;

const NGX_CALIBRATION: LiquidityCalibration = {
  bands: { ok: 100_000_000, low: 10_000_000, tradedRatioOk: 0.8, noTradeIlliquidBelow: 0.5 },
  scoreCurve: [[1e6, 5], [1e7, 25], [5e7, 50], [1e8, 75], [5e8, 95], [2e9, 100]],
  guard: null,
  nullVolumeMeansNoTrade: false,
};

const GSE_CALIBRATION: LiquidityCalibration = {
  // Valeur moyenne par séance sur 60 séances : médiane des titres ≈ 25 000 GH₵, MTNGH ≈ 11 M GH₵.
  bands: { ok: 100_000, low: 10_000, tradedRatioOk: 0.8, noTradeIlliquidBelow: 0.5 },
  scoreCurve: [[1e3, 5], [1e4, 25], [5e4, 50], [2e5, 70], [1e6, 88], [5e6, 100]],
  guard: { neutralizeBelow: 0.5, capConfidenceBelow: 0.8 },
  nullVolumeMeansNoTrade: true,
};

const BY_MARKET: Readonly<Record<string, LiquidityCalibration>> = {
  NGX: NGX_CALIBRATION,
  GSE: GSE_CALIBRATION,
};

/** Calibrage de la place ; place absente ou inconnue = NGX (comportement historique). */
export function liquidityCalibration(market?: string | null): LiquidityCalibration {
  return BY_MARKET[String(market ?? "NGX").toUpperCase()] ?? NGX_CALIBRATION;
}

/** Niveau de garde-fou d'une part de séances avec échange (null = inconnue, jamais d'invention). */
export type TradedGuardLevel = "neutralized" | "capped" | "ok";

export function guardLevelOf(guard: LiquidityGuard | null | undefined, tradedRatio: number | null | undefined): TradedGuardLevel {
  if (!guard || tradedRatio == null || !Number.isFinite(tradedRatio)) return "ok";
  if (tradedRatio < guard.neutralizeBelow) return "neutralized";
  if (tradedRatio < guard.capConfidenceBelow) return "capped";
  return "ok";
}

export function tradedGuardLevel(market: string | null | undefined, tradedRatio: number | null | undefined): TradedGuardLevel {
  return guardLevelOf(liquidityCalibration(market).guard, tradedRatio);
}

/** Rétablit le volume 0 (« sans échange ») des séries relues depuis le cache compact, pour les places concernées. */
export function restoreNoTradeVolumes<T extends { volume?: number | null }>(market: string | null | undefined, points: readonly T[]): T[] {
  if (!liquidityCalibration(market).nullVolumeMeansNoTrade) return [...points];
  return points.map((p) => (p.volume == null ? { ...p, volume: 0 } : p));
}
