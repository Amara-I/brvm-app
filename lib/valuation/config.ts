// Paramètres du « Score valorisation » : valeurs par défaut versionnées dans le code.
// La table `valuation_config` (SQL préparé dans docs/sql/valuation/) peut les surcharger ;
// tant qu'elle est absente ou vide, ces défauts s'appliquent tels quels.
import { z } from "zod";

export const GROWTH_FORMULA_WARNING =
  "Formule de croissance Graham : indicative, non fiable pour la décision finale (cf. L'Investisseur Intelligent, annexe).";

export interface ValuationWeights {
  valuation: number;
  technical: number;
  risk: number;
  quality: number;
}

export interface ValuationThresholds {
  /** cours / Graham < strongUnder → +2 */
  strongUnder: number;
  /** < under → +1 */
  under: number;
  /** ≤ fairMax → 0 */
  fairMax: number;
  /** ≤ overMax → −1, au-delà −2 */
  overMax: number;
}

export interface ValuationConfig {
  version: string;
  weights: ValuationWeights;
  thresholds: ValuationThresholds;
  growth: {
    /** Plafond de g (%) dans V = BPA × (8,5 + 2g) × 4,4 / Y. */
    capPercent: number;
    /** Taux de référence Y (%) par place ; null = formule masquée. */
    referenceYieldPercent: Record<string, number | null>;
  };
  calibration: {
    /** Effectif minimal d'un groupe pour son propre K, sinon K de la place. */
    minPeers: number;
    /** Bornes de sûreté du K (PER × PBR). */
    kMin: number;
    kMax: number;
  };
  guards: {
    lossLookbackYears: number;
    debtToEquityMaxPercent: number;
    /** Ratio de liquidité générale minimal (critère dormant tant que la donnée manque). */
    currentRatioMin: number;
    /** ROE minimal des financières (%) ; null = critère dormant. */
    roeMinPercent: number | null;
  };
  /**
   * Places dont la valorisation est désactivée (affichée « Valorisation indisponible »). Vide par défaut depuis la
   * phase 3 GSE : une société sans comptes reste « indisponible » individuellement (missing_earnings…).
   */
  disabledExchanges: string[];
}

export const DEFAULT_VALUATION_CONFIG: ValuationConfig = {
  version: "defaults-2026-12",
  weights: { valuation: 0.45, technical: 0.2, risk: 0.2, quality: 0.15 },
  thresholds: { strongUnder: 0.8, under: 0.9, fairMax: 1.2, overMax: 1.5 },
  growth: { capPercent: 15, referenceYieldPercent: { BRVM: null, NGX: null, GSE: null } },
  calibration: { minPeers: 6, kMin: 1, kMax: 1000 },
  guards: { lossLookbackYears: 5, debtToEquityMaxPercent: 150, currentRatioMin: 2, roeMinPercent: null },
  disabledExchanges: [],
};

const positive = z.number().finite().positive();

const weightsSchema = z
  .object({
    valuation: z.number().finite().min(0),
    technical: z.number().finite().min(0),
    risk: z.number().finite().min(0),
    quality: z.number().finite().min(0),
  })
  .refine((w) => w.valuation + w.technical + w.risk + w.quality > 0, "somme des poids nulle");

const thresholdsSchema = z
  .object({ strongUnder: positive, under: positive, fairMax: positive, overMax: positive })
  .refine((t) => t.strongUnder <= t.under && t.under <= t.fairMax && t.fairMax <= t.overMax, "seuils non croissants");

const growthSchema = z.object({
  capPercent: z.number().finite().min(0).max(50),
  referenceYieldPercent: z.record(z.string(), z.number().finite().nullable()),
});

const calibrationSchema = z
  .object({ minPeers: z.number().int().min(1), kMin: positive, kMax: positive })
  .refine((c) => c.kMin < c.kMax, "kMin ≥ kMax");

const guardsSchema = z.object({
  lossLookbackYears: z.number().int().min(1).max(15),
  debtToEquityMaxPercent: positive,
  currentRatioMin: positive,
  roeMinPercent: z.number().finite().nullable(),
});

const SECTION_SCHEMAS = {
  weights: weightsSchema,
  thresholds: thresholdsSchema,
  growth: growthSchema,
  calibration: calibrationSchema,
  guards: guardsSchema,
  disabled_exchanges: z.array(z.string()),
} as const;

export type ValuationConfigKey = keyof typeof SECTION_SCHEMAS;

export interface ValuationConfigRow {
  key: string;
  value: unknown;
  version?: string | number | null;
}

/**
 * Fusionne des lignes `valuation_config` (clé → JSON) sur les défauts.
 * Une ligne invalide est ignorée (avertissement renvoyé), jamais fatale.
 * Les sections partielles sont complétées par les défauts avant validation.
 */
export function mergeValuationConfig(
  rows: readonly ValuationConfigRow[],
  base: ValuationConfig = DEFAULT_VALUATION_CONFIG,
): { config: ValuationConfig; warnings: string[] } {
  const config: ValuationConfig = structuredClone(base);
  const warnings: string[] = [];
  const versions: string[] = [];
  for (const row of rows) {
    const key = row.key as ValuationConfigKey;
    if (!(key in SECTION_SCHEMAS)) {
      warnings.push(`clé inconnue ignorée : ${row.key}`);
      continue;
    }
    if (key === "disabled_exchanges") {
      const parsed = SECTION_SCHEMAS.disabled_exchanges.safeParse(row.value);
      if (!parsed.success) {
        warnings.push(`valeur invalide ignorée : ${row.key}`);
        continue;
      }
      config.disabledExchanges = parsed.data.map((c) => c.trim().toUpperCase());
    } else {
      const current = config[key] as object;
      const candidate =
        row.value && typeof row.value === "object" && !Array.isArray(row.value)
          ? key === "growth"
            ? {
                ...config.growth,
                ...(row.value as object),
                referenceYieldPercent: {
                  ...config.growth.referenceYieldPercent,
                  ...((row.value as { referenceYieldPercent?: object }).referenceYieldPercent ?? {}),
                },
              }
            : { ...current, ...(row.value as object) }
          : row.value;
      const parsed = SECTION_SCHEMAS[key].safeParse(candidate);
      if (!parsed.success) {
        warnings.push(`valeur invalide ignorée : ${row.key}`);
        continue;
      }
      (config as unknown as Record<string, unknown>)[key] = parsed.data;
    }
    if (row.version != null) versions.push(String(row.version));
  }
  if (versions.length > 0) config.version = `db:${versions.sort().join("+")}`;
  return { config, warnings };
}

/** Poids normalisés (somme 1). */
export function normalizedWeights(w: ValuationWeights): ValuationWeights {
  const total = w.valuation + w.technical + w.risk + w.quality;
  if (!(total > 0)) return DEFAULT_VALUATION_CONFIG.weights;
  return {
    valuation: w.valuation / total,
    technical: w.technical / total,
    risk: w.risk / total,
    quality: w.quality / total,
  };
}

export function isExchangeDisabled(config: ValuationConfig, exchange: string): boolean {
  return config.disabledExchanges.includes(exchange.trim().toUpperCase());
}
