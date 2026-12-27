/**
 * Code ISIN affiché pour une société.
 *
 * `companies.isin` est UNIQUE sur toutes les places. Un même titre coté sur deux
 * places porte le même ISIN : ETI (Ecobank Transnational) est coté à la fois sur sa place d origine
 * (ETIT, TG0000000132) et sur une autre place. La colonne ne peut donc pas recevoir cet ISIN
 * une seconde fois ; il est alors rangé dans `profile_meta.isin`.
 * La colonne reste prioritaire ; le repli ne sert que si elle est vide.
 */
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

export function displayIsin(isin: string | null | undefined, profileMeta: unknown): string | null {
  if (isin && isin.trim()) return isin;
  if (!profileMeta || typeof profileMeta !== "object" || Array.isArray(profileMeta)) return null;
  const fallback = (profileMeta as Record<string, unknown>).isin;
  if (typeof fallback !== "string") return null;
  const value = fallback.trim().toUpperCase();
  return ISIN_RE.test(value) ? value : null;
}
