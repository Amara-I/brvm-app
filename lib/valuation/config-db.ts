// Chargement serveur des paramètres depuis `valuation_config`.
// Table absente, vide, base injoignable ou ligne invalide → défauts du code, jamais d'erreur.
import { prisma } from "@/lib/prisma";
import { DEFAULT_VALUATION_CONFIG, mergeValuationConfig, type ValuationConfig, type ValuationConfigRow } from "./config";

const TTL_MS = 5 * 60 * 1000;
let cache: { at: number; config: ValuationConfig } | null = null;

export function clearValuationConfigCache(): void {
  cache = null;
}

export async function loadValuationConfig(): Promise<ValuationConfig> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.config;
  let config = DEFAULT_VALUATION_CONFIG;
  try {
    const rows = await prisma.$queryRaw<ValuationConfigRow[]>`
      SELECT key, value, version FROM valuation_config
      WHERE is_active = true AND scope = 'global'
      ORDER BY key`;
    const merged = mergeValuationConfig(rows);
    for (const w of merged.warnings) console.warn(`[valuation] config : ${w}`);
    config = merged.config;
  } catch {
    // Migration non appliquée (relation absente) ou base injoignable : défauts.
    config = DEFAULT_VALUATION_CONFIG;
  }
  cache = { at: Date.now(), config };
  return config;
}
