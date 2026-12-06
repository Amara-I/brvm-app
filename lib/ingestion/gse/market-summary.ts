// Table 47 « Daily Market Summary » de gse.com.gh (JSON DataTables) :
// une ligne par séance avec le volume total, le GSE Composite Index (GSE-CI),
// la capitalisation boursière (millions de GH₵) et le GSE Financial Stocks
// Index (GSE-FSI). ~840 séances depuis 2023. Colonnes vérifiées le 01/12/2026.

import { parseGseDate, parseGseNumber } from "./official-list";

export const GSE_SUMMARY_COLUMNS = [
  "wdt_ID",
  "day",
  "date",
  "volume",
  "gsecompositeindexgseci",
  "marketcapitalizationghmillion",
  "financialstockindex",
] as const;

/** Colonne de tri « date » (tri serveur par date réelle, vérifié). */
export const GSE_SUMMARY_DATE_COLUMN = 2;

/** Codes `market_indices` des niveaux GSE (uniques toutes places confondues). */
export const GSE_INDEX_CODES = {
  composite: "GSE_CI",
  financials: "GSE_FSI",
  /** Capitalisation (millions de GH₵) : statistique de place, pas un indice. */
  marketCap: "GSE_MCAP",
} as const;

export const GSE_INDEX_NAMES: Record<string, string> = {
  GSE_CI: "GSE Composite Index (GSE-CI)",
  GSE_FSI: "GSE Financial Stocks Index (GSE-FSI)",
  GSE_MCAP: "GSE — Capitalisation boursière (GH₵ millions)",
};

/** Codes qui ne sont pas des indices (exclus des listes d'indices en phase 2). */
export const GSE_MARKET_STAT_CODES: ReadonlySet<string> = new Set([GSE_INDEX_CODES.marketCap]);

export function isGseMarketStatCode(code: string): boolean {
  return GSE_MARKET_STAT_CODES.has(code.toUpperCase());
}

export interface GseMarketSummaryRow {
  /** Séance ISO (YYYY-MM-DD). */
  date: string;
  /** Titres échangés sur la séance. */
  volume: number | null;
  gseCi: number | null;
  /** Capitalisation en millions de GH₵. */
  marketCapGhsM: number | null;
  gseFsi: number | null;
}

/** Lignes brutes → lignes typées, triées par date décroissante, une par séance. */
export function parseGseMarketSummaryRows(rows: readonly (readonly string[])[]): GseMarketSummaryRow[] {
  const byDate = new Map<string, GseMarketSummaryRow>();
  for (const r of rows) {
    const date = parseGseDate(r[2] ?? "");
    if (!date) continue;
    const row: GseMarketSummaryRow = {
      date,
      volume: parseGseNumber(r[3]),
      gseCi: positive(parseGseNumber(r[4])),
      marketCapGhsM: positive(parseGseNumber(r[5])),
      gseFsi: positive(parseGseNumber(r[6])),
    };
    if (row.gseCi == null && row.gseFsi == null && row.marketCapGhsM == null) continue;
    // Doublon de date (ressaisie) : la première ligne lue (id le plus récent) gagne.
    if (!byDate.has(date)) byDate.set(date, row);
  }
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function positive(n: number | null): number | null {
  return n != null && n > 0 ? n : null;
}

export interface GseIndexPrint {
  code: string;
  name: string;
  date: string;
  value: number;
  /** Variation vs séance précédente publiée dans la même table (%, 2 décimales). */
  changePercent: number | null;
  /** Volume de la séance (porté par GSE_CI seulement). */
  volume: number | null;
}

function pct(prev: number | null | undefined, next: number): number | null {
  if (prev == null || !(prev > 0)) return null;
  return Math.round(((next - prev) / prev) * 10_000) / 100;
}

/**
 * Niveaux à écrire pour chaque séance de `rows` (triées par date décroissante).
 * La variation se calcule contre la séance précédente de la table ; la plus
 * ancienne ligne lue n'a pas de précédent (variation null).
 */
export function gseIndexPrints(rows: readonly GseMarketSummaryRow[]): GseIndexPrint[] {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const out: GseIndexPrint[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i]!;
    const prev = i > 0 ? sorted[i - 1]! : null;
    const push = (code: string, value: number | null, prevValue: number | null | undefined, volume: number | null) => {
      if (value == null) return;
      out.push({ code, name: GSE_INDEX_NAMES[code] ?? code, date: row.date, value, changePercent: pct(prevValue, value), volume });
    };
    push(GSE_INDEX_CODES.composite, row.gseCi, prev?.gseCi, row.volume != null ? Math.round(row.volume) : null);
    push(GSE_INDEX_CODES.financials, row.gseFsi, prev?.gseFsi, null);
    push(GSE_INDEX_CODES.marketCap, row.marketCapGhsM, prev?.marketCapGhsM, null);
  }
  return out;
}
