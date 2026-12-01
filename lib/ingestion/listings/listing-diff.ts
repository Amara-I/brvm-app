// Comparaison « liste officielle du jour » ↔ « sociétés en base », pour une
// place (ajout t435u). Pur : aucun accès réseau ni base, testable sur fixtures.
//
// Quatre familles d'événements :
// - `added`     : symbole officiel inconnu en base → nouvelle cotation / IPO ;
// - `renamed`   : symbole inconnu dont la raison sociale correspond à une
//                 société en base absente de la liste → changement de symbole
//                 probable (cas BBGC / BBGCI). Jamais créé automatiquement ;
// - `missing`   : société active en base absente de la liste → radiation ou
//                 suspension possible (jugé seulement si la liste est complète) ;
// - `reappeared`: société signalée absente (ou inactive) revenue dans la liste.

export interface OfficialListing {
  /** Ticker interne (alias déjà appliqués). */
  ticker: string;
  /** Raison sociale publiée par la source (peut être vide). */
  name: string;
}

export interface KnownListing {
  ticker: string;
  name: string;
  isActive: boolean;
  /** `profileMeta.listingWatch` courant (absences déjà comptées). */
  watch?: ListingWatchState | null;
}

/** État persistant dans `companies.profile_meta.listingWatch` (pas de nouvelle table). */
export interface ListingWatchState {
  /** Première séance où le titre manquait (YYYY-MM-DD). */
  missingSince?: string | null;
  /** Séances consécutives sans le titre. */
  missingSessions?: number;
  /** Dernière séance où le titre figurait dans la liste officielle. */
  lastSeen?: string | null;
  /** Seuil d'alerte « radiation probable » déjà notifié. */
  delistAlerted?: boolean;
  /** Changement de symbole suspecté (nouveau symbole officiel). */
  suspectedNewSymbol?: string | null;
  /** Société inactive en base revue dans la liste officielle : déjà signalée. */
  inactiveNotified?: boolean;
  /** Dernière séance comptée (idempotence d'un cron relancé le même jour). */
  lastChecked?: string | null;
}

export interface RenameCandidate {
  from: string;
  to: string;
  name: string;
  similarity: number;
}

export interface ListingDiff {
  added: OfficialListing[];
  renamed: RenameCandidate[];
  missing: KnownListing[];
  reappeared: KnownListing[];
  /** Liste jugée trop courte pour conclure à des absences. */
  coverageTooLow: boolean;
  officialCount: number;
  activeCount: number;
}

export interface ListingDiffOptions {
  /** Part minimale (liste officielle / actifs en base) pour juger des absences. */
  minCoverageRatio?: number;
  /** Similarité minimale des raisons sociales pour un changement de symbole. */
  renameThreshold?: number;
}

const COUNTRY_WORDS: Array<[RegExp, string]> = [
  [/\bCOTE D ?IVOIRE\b/g, "CI"],
  [/\bIVORY COAST\b/g, "CI"],
  [/\bBURKINA FASO\b/g, "BF"],
  [/\bSENEGAL\b/g, "SN"],
  [/\bBENIN\b/g, "BJ"],
  [/\bNIGERIA\b/g, "NG"],
  [/\bGHANA\b/g, "GH"],
];

const STOP_WORDS = new Set([
  "PLC",
  "LTD",
  "LIMITED",
  "SA",
  "THE",
  "DE",
  "DU",
  "LA",
  "LE",
  "ET",
  "AND",
  "OF",
  "COMPANY",
  "CO",
  "GROUP",
  "GROUPE",
  "HOLDING",
  "HOLDINGS",
  "INCORPORATED",
  "INCORPORATION",
  "INC",
  "CORPORATION",
  "CORP",
]);

/** Raison sociale normalisée (accents, ponctuation, pays, formes juridiques). */
export function normalizeListingName(name: string): string {
  let out = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ");
  for (const [re, code] of COUNTRY_WORDS) out = out.replace(re, code);
  return out.replace(/\s+/g, " ").trim();
}

function tokens(name: string): Set<string> {
  return new Set(
    normalizeListingName(name)
      .split(" ")
      .filter((t) => t.length > 1 && !STOP_WORDS.has(t)),
  );
}

/** Similarité de Jaccard sur les mots significatifs (0–1). */
export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

export function diffListings(
  official: readonly OfficialListing[],
  known: readonly KnownListing[],
  options: ListingDiffOptions = {},
): ListingDiff {
  const minCoverage = options.minCoverageRatio ?? 0.8;
  const renameThreshold = options.renameThreshold ?? 0.6;
  const officialByTicker = new Map<string, OfficialListing>();
  for (const row of official) {
    const ticker = row.ticker.trim().toUpperCase();
    if (ticker && !officialByTicker.has(ticker)) officialByTicker.set(ticker, { ...row, ticker });
  }
  const knownByTicker = new Map(known.map((row) => [row.ticker.toUpperCase(), row]));
  const active = known.filter((row) => row.isActive);
  const coverageTooLow = active.length > 0 && officialByTicker.size < Math.ceil(active.length * minCoverage);

  const absentKnown = active.filter((row) => !officialByTicker.has(row.ticker.toUpperCase()));
  const unknown = [...officialByTicker.values()].filter((row) => !knownByTicker.has(row.ticker));

  const renamed: RenameCandidate[] = [];
  const claimed = new Set<string>();
  const added: OfficialListing[] = [];
  for (const row of unknown) {
    let best: RenameCandidate | null = null;
    for (const old of absentKnown) {
      if (claimed.has(old.ticker)) continue;
      const similarity = row.name ? nameSimilarity(row.name, old.name) : 0;
      if (similarity >= renameThreshold && (!best || similarity > best.similarity)) {
        best = { from: old.ticker, to: row.ticker, name: row.name || old.name, similarity: Math.round(similarity * 100) / 100 };
      }
    }
    if (best) {
      renamed.push(best);
      claimed.add(best.from);
    } else {
      added.push(row);
    }
  }

  const missing = coverageTooLow ? [] : absentKnown.filter((row) => !claimed.has(row.ticker));
  const reappeared = known.filter((row) => {
    if (!officialByTicker.has(row.ticker.toUpperCase())) return false;
    return !row.isActive || (row.watch?.missingSessions ?? 0) > 0;
  });

  return {
    added,
    renamed,
    missing,
    reappeared,
    coverageTooLow,
    officialCount: officialByTicker.size,
    activeCount: active.length,
  };
}
