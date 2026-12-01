// Codes GSE → ticker interne.
//
// - Marqueurs de suspension : la table 39 publie `**ALW**`, `PBC**` pour les
//   titres dont la cotation est suspendue (communiqués GSE PR 351/2023 et
//   401/2023 : défaut de publication des comptes). On retire les `*` et on
//   garde l'information `suspended`.
// - Graphies différentes d'une page à l'autre : `SCB-PREF` (liste des sociétés)
//   = `SCBPREF` (cours). Le ticker interne est celui du flux de cours.

export const GSE_SYMBOL_ALIASES: Readonly<Record<string, string>> = {
  "SCB-PREF": "SCBPREF",
  "SCB PREF": "SCBPREF",
  TOTALENERGIES: "TOTAL",
};

export interface GseCode {
  /** Ticker interne (majuscules, sans marqueur). */
  ticker: string;
  /** Code tel que publié. */
  raw: string;
  /** Cotation suspendue (marqueur `*`). */
  suspended: boolean;
}

export function normalizeGseCode(raw: string): GseCode | null {
  const published = raw.replace(/\u00a0/g, " ").trim();
  const suspended = published.includes("*");
  const cleaned = published.replace(/\*/g, "").trim().toUpperCase();
  if (!cleaned) return null;
  const ticker = GSE_SYMBOL_ALIASES[cleaned] ?? cleaned.replace(/\s+/g, "");
  if (!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(ticker)) return null;
  return { ticker, raw: published, suspended };
}
