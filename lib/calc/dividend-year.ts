/**
 * Dernier exercice de dividende enregistré (montant 0 compris = « pas de dividende »)
 * parmi `atOrBefore` et l'exercice précédent. null si aucune ligne : N/D.
 */
export function latestDividendYear(dividends: Record<number, number>, atOrBefore: number | undefined): number | null {
  if (atOrBefore == null || !Number.isFinite(atOrBefore)) return null;
  for (const year of [atOrBefore, atOrBefore - 1]) {
    const amount = dividends[year];
    if (amount != null && Number.isFinite(amount) && amount >= 0) return year;
  }
  return null;
}
