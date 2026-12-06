// Phase 1.3 — historique des cours GSE (table 39) et des indices (table 47).
//
// Pur (sans réseau ni base) : la lecture paginée est dans `history-load.ts`,
// le SQL contrôlé dans `history-sql.ts`. Mêmes règles que la séance du jour
// (phase 1.2, `buildGseSessionQuotes`) :
// - séance sans échange : volume 0, variation 0, cours = dernier cours traité ;
// - séance retenue si elle compte 25 à 60 titres ;
// - collier GSE (±10 %, ±0,01 GH₵ sous 0,10) : comme `persistPriceQuotes`,
//   un écart hors collier est JOURNALISÉ (ici dans summary.json) et la ligne
//   reste canonique (source unique de ces titres) ; il est à relire, pas jeté.
// Pas de contrôle de fraîcheur (`now: null`) : c'est de l'historique.

import { collarConfigForExchange, filterCanonicalByCollar, type CollarReject } from "../price-collar";
import { reconcilePriceBatch } from "../reconciliation";
import { gseIndexPrints, type GseIndexPrint, type GseMarketSummaryRow } from "./market-summary";
import type { GseDailyRow } from "./official-list";
import { buildGseSessionQuotes, gseRowToSessionQuote, type GseSessionQuote, type GseSessionSummary } from "./session-quotes";

/** Profondeur retenue (décision n° 3 : 5 ans d'abord, tout l'historique ensuite). */
export const GSE_HISTORY_DEFAULT_YEARS = 5;

/** `2026-12-03` − 5 ans → `2021-12-03` (29/02 → 28/02). */
export function gseHistoryFrom(latestIso: string, years = GSE_HISTORY_DEFAULT_YEARS): string {
  const [y, m, d] = latestIso.split("-").map(Number) as [number, number, number];
  const year = y - years;
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${year}-${String(m).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`;
}

/** Jours ouvrés (lun-ven) entre deux dates ISO incluses. */
export function weekdaysBetween(fromIso: string, toIso: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${toIso}T00:00:00Z`);
  for (let t = Date.parse(`${fromIso}T00:00:00Z`); t <= end; t += 86_400_000) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

export interface GseDuplicateResolution {
  ticker: string;
  date: string;
  candidates: number[];
  kept: number;
  previous: number | null;
  next: number | null;
}

function effectiveClose(row: GseDailyRow): number | null {
  return gseRowToSessionQuote(row, "")?.closePrice ?? null;
}

function logDistance(a: number, b: number | null): number {
  return b != null && a > 0 && b > 0 ? Math.abs(Math.log(a / b)) : 0;
}

/**
 * Doublons (même titre, même séance) de la table 39 : la GSE a ressaisi des
 * séances entières avec une mauvaise année (ex. séance de septembre 2025
 * saisie au 24/09/2024 : MTNGH 4,12 au lieu de 2,20). La règle « première
 * ligne lue » de la séance du jour garderait la ressaisie. Pour l'historique,
 * on garde le candidat le plus cohérent avec les cours voisins du même titre
 * (lignes sans doublon, séance précédente et suivante) ; à égalité, le premier lu.
 */
export function resolveGseDuplicates(rows: readonly GseDailyRow[]): { rows: GseDailyRow[]; resolutions: GseDuplicateResolution[] } {
  const groups = new Map<string, GseDailyRow[]>();
  for (const row of rows) {
    const key = `${row.ticker}|${row.date}`;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const series = new Map<string, Array<{ date: string; close: number }>>();
  for (const list of groups.values()) {
    if (list.length !== 1) continue;
    const close = effectiveClose(list[0]!);
    if (close == null) continue;
    const s = series.get(list[0]!.ticker) ?? [];
    s.push({ date: list[0]!.date, close });
    series.set(list[0]!.ticker, s);
  }
  for (const s of series.values()) s.sort((a, b) => a.date.localeCompare(b.date));

  const out: GseDailyRow[] = [];
  const resolutions: GseDuplicateResolution[] = [];
  for (const list of groups.values()) {
    if (list.length === 1) {
      out.push(list[0]!);
      continue;
    }
    const { ticker, date } = list[0]!;
    const s = series.get(ticker) ?? [];
    let previous: number | null = null;
    let next: number | null = null;
    for (const p of s) {
      if (p.date < date) previous = p.close;
      else if (p.date > date) {
        next = p.close;
        break;
      }
    }
    let best = list[0]!;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const cand of list) {
      const close = effectiveClose(cand);
      if (close == null) continue;
      const score = logDistance(close, previous) + logDistance(close, next);
      if (score < bestScore - 1e-12) {
        best = cand;
        bestScore = score;
      }
    }
    out.push(best);
    resolutions.push({
      ticker,
      date,
      candidates: list.map((r) => effectiveClose(r) ?? 0),
      kept: effectiveClose(best) ?? 0,
      previous,
      next,
    });
  }
  return { rows: out, resolutions };
}

export interface GseCopiedSession {
  /** Séance écartée (copie). */
  date: string;
  /** Séance d'origine dont elle reprend les échanges. */
  copyOf: string;
  /** Lignes échangées identiques (titre, cours, volume) / lignes échangées de la séance. */
  matched: number;
  traded: number;
  /** Titres dont le cours s'écarte (> 5 %) des deux séances voisines : copie vs origine. */
  misfit: number;
  originMisfit: number;
}

/**
 * Séances recopiées : la table 39 contient des séances entières ressaisies à
 * une autre date (ex. 05/06/2025 = copie exacte du 17/03/2025, 09/01/2023 =
 * copie du 05/01/2024). Deux vraies séances n'ont jamais les mêmes volumes
 * échangés sur la plupart des titres : on compare (titre, cours, volume) des
 * lignes échangées. Entre la copie et l'origine, on écarte celle dont les cours
 * cadrent le moins avec les séances voisines.
 */
export function findGseCopiedSessions(
  rows: readonly GseDailyRow[],
  minTraded = 5,
  minShare = 0.8,
): { copies: GseCopiedSession[]; ambiguous: Array<{ dates: [string, string]; matched: number; misfit: number }> } {
  const traded = new Map<string, Set<string>>();
  const index = new Map<string, string[]>();
  const series = new Map<string, Array<{ date: string; close: number }>>();
  for (const r of rows) {
    const close = effectiveClose(r);
    if (close != null) {
      const list = series.get(r.ticker);
      if (list) list.push({ date: r.date, close });
      else series.set(r.ticker, [{ date: r.date, close }]);
    }
    if (!(r.volume != null && r.volume > 0 && close != null)) continue;
    const key = `${r.ticker}|${close}|${r.volume}`;
    const set = traded.get(r.date) ?? new Set<string>();
    set.add(key);
    traded.set(r.date, set);
    const dates = index.get(key);
    if (dates) dates.push(r.date);
    else index.set(key, [r.date]);
  }
  for (const list of series.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  const misfit = (date: string): number => {
    let n = 0;
    for (const list of series.values()) {
      const i = list.findIndex((p) => p.date === date);
      if (i <= 0 || i + 1 >= list.length) continue;
      const [a, c, b] = [list[i - 1]!.close, list[i]!.close, list[i + 1]!.close];
      if (Math.abs(c - a) > 0.011 && Math.abs(Math.log(c / a)) > 0.05 && Math.abs(Math.log(c / b)) > 0.05) n++;
    }
    return n;
  };

  const seen = new Set<string>();
  const out: GseCopiedSession[] = [];
  const ambiguous: Array<{ dates: [string, string]; matched: number; misfit: number }> = [];
  for (const [date, keys] of [...traded.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (keys.size < minTraded) continue;
    const counts = new Map<string, number>();
    for (const key of keys) for (const other of index.get(key) ?? []) if (other !== date) counts.set(other, (counts.get(other) ?? 0) + 1);
    for (const [other, matched] of counts) {
      const otherSize = traded.get(other)?.size ?? 0;
      if (matched < minTraded || matched < minShare * keys.size || matched < minShare * otherSize) continue;
      const pair = [date, other].sort().join("|");
      if (seen.has(pair)) continue;
      seen.add(pair);
      const mDate = misfit(date);
      const mOther = misfit(other);
      if (mDate === mOther) {
        // Indécidable (cours voisins aussi plausibles des deux côtés) : on garde les deux, signalé.
        ambiguous.push({ dates: [date, other].sort() as [string, string], matched, misfit: mDate });
        continue;
      }
      const [copy, origin, mc, mo] = mDate > mOther ? [date, other, mDate, mOther] : [other, date, mOther, mDate];
      if (out.some((c) => c.date === copy)) continue;
      out.push({ date: copy, copyOf: origin, matched, traded: traded.get(copy)?.size ?? 0, misfit: mc, originMisfit: mo });
    }
  }
  return { copies: out.sort((a, b) => a.date.localeCompare(b.date)), ambiguous };
}

export interface GseSpike {
  ticker: string;
  date: string;
  /** Cours `window` séances avant. */
  previous: number;
  close: number;
  /** Cours `window` séances après. */
  next: number;
  /** 1 = pic d'une séance, 2 = cours aberrant sur deux séances consécutives. */
  window: number;
  noTrade: boolean;
}

/**
 * Pics isolés : cours qui s'écarte de plus de 20 % (et de plus de 0,01 GH₵) de
 * deux références concordantes (± 5 %) prises 1 ou 2 séances avant et après.
 * Sur la GSE (collier ±10 %), un tel aller-retour est une ligne mal datée
 * (séance d'une autre année ressaisie), pas un mouvement de marché.
 * Signalés pour relecture, jamais corrigés en silence.
 */
export function findGseRoundTripSpikes(quotes: readonly GseSessionQuote[], threshold = 0.2): GseSpike[] {
  const byTicker = new Map<string, GseSessionQuote[]>();
  for (const q of quotes) {
    const list = byTicker.get(q.ticker);
    if (list) list.push(q);
    else byTicker.set(q.ticker, [q]);
  }
  const limit = Math.log(1 + threshold);
  const agree = Math.log(1.05);
  const out: GseSpike[] = [];
  for (const list of byTicker.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i + 1 < list.length; i++) {
      const c = list[i]!.closePrice;
      for (const k of [1, 2]) {
        if (i - k < 0 || i + k >= list.length) continue;
        const p = list[i - k]!.closePrice;
        const n = list[i + k]!.closePrice;
        if (!(p > 0 && n > 0 && c > 0)) continue;
        if (Math.abs(Math.log(p / n)) <= agree && Math.abs(Math.log(c / p)) > limit && Math.abs(Math.log(c / n)) > limit && Math.abs(c - p) > 0.011) {
          out.push({ ticker: list[i]!.ticker, date: list[i]!.date, previous: p, close: c, next: n, window: k, noTrade: list[i]!.noTrade });
          break;
        }
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker));
}

/**
 * Lignes orphelines : cotation isolée à plus de `gap` séances de toute autre
 * cotation du même titre (ex. ALLGH au 12/02/2024 alors que le titre n'est
 * coté qu'à partir du 13/05/2024 : reste de la copie du 12/02/2025).
 */
export function findGseOrphanQuotes(
  quotes: readonly GseSessionQuote[],
  sessionDates: readonly string[],
  gap = 20,
): Array<{ ticker: string; date: string; closePrice: number; gapBefore: number | null; gapAfter: number | null }> {
  const pos = new Map(sessionDates.map((d, i) => [d, i]));
  const byTicker = new Map<string, GseSessionQuote[]>();
  for (const q of quotes) {
    const list = byTicker.get(q.ticker);
    if (list) list.push(q);
    else byTicker.set(q.ticker, [q]);
  }
  const out: Array<{ ticker: string; date: string; closePrice: number; gapBefore: number | null; gapAfter: number | null }> = [];
  for (const list of byTicker.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < list.length; i++) {
      const at = pos.get(list[i]!.date);
      if (at == null) continue;
      const before = i > 0 ? at - (pos.get(list[i - 1]!.date) ?? at) : null;
      const after = i + 1 < list.length ? (pos.get(list[i + 1]!.date) ?? at) - at : null;
      if ((before == null || before > gap) && (after == null || after > gap)) {
        out.push({ ticker: list[i]!.ticker, date: list[i]!.date, closePrice: list[i]!.closePrice, gapBefore: before, gapAfter: after });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker));
}

export interface GseTickerCoverage {
  ticker: string;
  first: string;
  last: string;
  rows: number;
  noTrade: number;
  suspended: number;
  /** Séances retenues entre `first` et `last` où le titre est absent. */
  missingSessions: number;
  /** Quelques dates manquantes (au plus 10), pour relecture. */
  missingSample: string[];
}

export interface GseHistoryResult {
  from: string;
  to: string;
  quotes: GseSessionQuote[];
  sessions: GseSessionSummary[];
  droppedSessions: Array<{ date: string; rows: number; reason: string }>;
  /** Jours ouvrés sans séance publiée (fériés ghanéens ou trous de la source). */
  missingWeekdays: string[];
  coverage: GseTickerCoverage[];
  /** Tickers présents dans la source mais absents du référentiel (non écrits). */
  unknownTickers: Array<{ ticker: string; rows: number; first: string; last: string }>;
  /** Écarts hors collier (journalisés, lignes conservées). */
  collarOutliers: CollarReject[];
  /** Séances recopiées à une autre date (écartées). */
  copiedSessions: GseCopiedSession[];
  /** Paires de séances identiques sans origine décidable (gardées, à relire). */
  ambiguousCopies: Array<{ dates: [string, string]; matched: number; misfit: number }>;
  /** Doublons titre/séance arbitrés (ressaisies mal datées). */
  duplicates: GseDuplicateResolution[];
  /** Lignes orphelines écartées. */
  orphans: ReturnType<typeof findGseOrphanQuotes>;
  /** Pics isolés (à relire) ; écartés du lot sauf `dropSpikes: false`. */
  spikes: GseSpike[];
  warnings: string[];
}

export interface BuildGseHistoryOptions {
  from: string;
  to: string;
  /** Tickers du référentiel (companies.exchange = 'GSE') ; sans liste, tout est gardé. */
  knownTickers?: ReadonlySet<string>;
  fetchedAt?: string;
  /** Séances écartées après relecture (date ISO + motif). */
  excludeSessions?: ReadonlyArray<{ date: string; reason: string }>;
  /** Écarter les pics isolés (défaut : oui). */
  dropSpikes?: boolean;
}

export function buildGseHistory(rows: readonly GseDailyRow[], opts: BuildGseHistoryOptions): GseHistoryResult {
  // Arbitrage des doublons sur toute la lecture (les voisins hors fenêtre aident aux bords).
  const dedup = resolveGseDuplicates(rows);
  const copyScan = findGseCopiedSessions(dedup.rows);
  const copiedSessions = copyScan.copies;
  const copied = new Set(copiedSessions.map((c) => c.date));
  // Séances écartées après relecture (ressaisies partielles que la détection automatique ne tranche pas).
  const excluded = new Map((opts.excludeSessions ?? []).map((x) => [x.date, x.reason]));
  const inRange = dedup.rows.filter((r) => r.date >= opts.from && r.date <= opts.to && !copied.has(r.date) && !excluded.has(r.date));
  const built = buildGseSessionQuotes(inRange, { now: null, fetchedAt: opts.fetchedAt });
  for (const c of copiedSessions) {
    if (c.date < opts.from || c.date > opts.to) continue;
    built.droppedSessions.push({
      date: c.date,
      rows: dedup.rows.filter((r) => r.date === c.date).length,
      reason: `copie de la séance du ${c.copyOf} (${c.matched}/${c.traded} échanges identiques)`,
    });
  }
  for (const [date, reason] of excluded) {
    if (date < opts.from || date > opts.to || copied.has(date)) continue;
    built.droppedSessions.push({ date, rows: dedup.rows.filter((r) => r.date === date).length, reason: `écartée après relecture : ${reason}` });
  }

  const unknown = new Map<string, { ticker: string; rows: number; first: string; last: string }>();
  const quotes: GseSessionQuote[] = [];
  for (const q of built.quotes) {
    if (opts.knownTickers && !opts.knownTickers.has(q.ticker)) {
      const u = unknown.get(q.ticker) ?? { ticker: q.ticker, rows: 0, first: q.date, last: q.date };
      u.rows++;
      if (q.date < u.first) u.first = q.date;
      if (q.date > u.last) u.last = q.date;
      unknown.set(q.ticker, u);
      continue;
    }
    quotes.push(q);
  }
  quotes.sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker));

  // Lignes orphelines (titre pas encore coté / déjà radié) : écartées, listées.
  const orphans = findGseOrphanQuotes(
    quotes,
    built.sessions.map((x) => x.date).sort(),
  );
  if (orphans.length > 0) {
    const drop = new Set(orphans.map((x) => `${x.ticker}|${x.date}`));
    for (let i = quotes.length - 1; i >= 0; i--) if (drop.has(`${quotes[i]!.ticker}|${quotes[i]!.date}`)) quotes.splice(i, 1);
  }

  // Pics isolés (ligne mal datée sans doublon) : écartés du lot, listés pour relecture.
  const spikes = findGseRoundTripSpikes(quotes);
  if (opts.dropSpikes !== false && spikes.length > 0) {
    const drop = new Set(spikes.map((x) => `${x.ticker}|${x.date}`));
    for (let i = quotes.length - 1; i >= 0; i--) if (drop.has(`${quotes[i]!.ticker}|${quotes[i]!.date}`)) quotes.splice(i, 1);
  }

  // Collier : même filtre que l'ingestion (référence non avancée sur un écart),
  // appliqué titre par titre (le filtre parcourt les cotations brutes à chaque ligne).
  const byTickerRaw = new Map<string, GseSessionQuote[]>();
  for (const q of quotes) {
    const list = byTickerRaw.get(q.ticker);
    if (list) list.push(q);
    else byTickerRaw.set(q.ticker, [q]);
  }
  const collarConfig = collarConfigForExchange("GSE");
  const collarOutliers: CollarReject[] = [];
  for (const list of byTickerRaw.values()) {
    const raw = list.map(({ ticker, closePrice, volume, source, date, fetchedAt, changePercent, prevClose }) => ({
      ticker,
      closePrice,
      volume,
      source,
      date,
      fetchedAt,
      changePercent,
      prevClose,
    }));
    const { reconciled } = reconcilePriceBatch(raw);
    collarOutliers.push(...filterCanonicalByCollar(reconciled, { previousByTicker: new Map(), rawQuotes: raw, config: collarConfig }).rejected);
  }
  collarOutliers.sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker));

  const sessionDates = built.sessions.map((s) => s.date).sort();
  const sessionSet = new Set(sessionDates);
  const firstSession = sessionDates[0] ?? opts.from;
  const lastSession = sessionDates[sessionDates.length - 1] ?? opts.to;
  const missingWeekdays = weekdaysBetween(firstSession, lastSession).filter(
    (d) => !sessionSet.has(d) && !built.droppedSessions.some((x) => x.date === d),
  );

  const byTicker = new Map<string, GseSessionQuote[]>();
  for (const q of quotes) {
    const list = byTicker.get(q.ticker);
    if (list) list.push(q);
    else byTicker.set(q.ticker, [q]);
  }
  const coverage: GseTickerCoverage[] = [];
  for (const [ticker, list] of [...byTicker.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const first = list[0]!.date;
    const last = list[list.length - 1]!.date;
    const have = new Set(list.map((q) => q.date));
    const missing = sessionDates.filter((d) => d >= first && d <= last && !have.has(d));
    coverage.push({
      ticker,
      first,
      last,
      rows: list.length,
      noTrade: list.filter((q) => q.noTrade).length,
      suspended: list.filter((q) => q.suspended).length,
      missingSessions: missing.length,
      missingSample: missing.slice(0, 10),
    });
  }

  return {
    from: opts.from,
    to: opts.to,
    quotes,
    sessions: built.sessions.sort((a, b) => a.date.localeCompare(b.date)),
    droppedSessions: built.droppedSessions,
    missingWeekdays,
    coverage,
    unknownTickers: [...unknown.values()].sort((a, b) => b.rows - a.rows),
    collarOutliers,
    copiedSessions: copiedSessions.filter((c) => c.date >= opts.from && c.date <= opts.to),
    ambiguousCopies: copyScan.ambiguous.filter((a) => a.dates.some((d) => d >= opts.from && d <= opts.to)),
    duplicates: dedup.resolutions.filter((d) => d.date >= opts.from && d.date <= opts.to).sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker)),
    orphans,
    spikes,
    warnings: built.warnings,
  };
}

/** Niveaux d'indices de la fenêtre (variation calculée sur la séance précédente publiée). */
export function buildGseIndexHistory(rows: readonly GseMarketSummaryRow[], opts: { from: string; to: string }): GseIndexPrint[] {
  // On garde la séance précédant `from` pour calculer la variation du premier jour, puis on la retire.
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const firstIdx = sorted.findIndex((r) => r.date >= opts.from);
  if (firstIdx < 0) return [];
  const window = sorted.slice(Math.max(0, firstIdx - 1)).filter((r) => r.date <= opts.to);
  return gseIndexPrints(window).filter((p) => p.date >= opts.from);
}

/** Estimation de volume en base (octets/ligne `price_history` mesurés, index compris). */
export const PRICE_HISTORY_BYTES_PER_ROW = 455;
export const INDEX_VALUE_BYTES_PER_ROW = 300;
