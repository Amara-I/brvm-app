// Type d'instrument d'une ligne `companies` (pur, utilisable côté client).
//
// Le schéma ne distingue pas actions, actions de préférence, certificats de
// dépôt et ETF : l'information vit dans `profileMeta.instrumentType` (absent =
// action ordinaire, cas de toutes les lignes BRVM et NGX existantes). Pas de
// migration. Un ETF (ex. NewGold GLD à la GSE) a une ligne `companies` pour
// porter ses cours (`price_history.company_id`), mais il s'affiche au niveau
// des indices, jamais comme une fiche société (screener, sociétés cotées,
// scores, signaux) : filtrer avec `isIndexLevelInstrument`.

export const INSTRUMENT_TYPES = ["EQUITY", "PREFERENCE", "DEPOSITARY", "ETF"] as const;
export type InstrumentType = (typeof INSTRUMENT_TYPES)[number];

/** Compartiment de cote, tel que publié par la place (GSE : MAIN, GAX, ETF). */
export type ListingBoard = string;

function metaRecord(profileMeta: unknown): Record<string, unknown> {
  return profileMeta && typeof profileMeta === "object" && !Array.isArray(profileMeta)
    ? (profileMeta as Record<string, unknown>)
    : {};
}

export function instrumentTypeOf(profileMeta: unknown): InstrumentType {
  const raw = metaRecord(profileMeta).instrumentType;
  return typeof raw === "string" && (INSTRUMENT_TYPES as readonly string[]).includes(raw)
    ? (raw as InstrumentType)
    : "EQUITY";
}

/** ETF et assimilés : affichés avec les indices, exclus des listes de sociétés. */
export function isIndexLevelInstrument(profileMeta: unknown): boolean {
  return instrumentTypeOf(profileMeta) === "ETF";
}
