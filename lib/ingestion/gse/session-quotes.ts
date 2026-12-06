// Table 39 → cotations à persister (pure, testée sur fixtures réelles).
//
// Garde-fous de liquidité (décision n° 5) : sur la GSE ~31 % des lignes
// récentes n'ont aucun échange. Une séance sans échange (volume nul) n'est
// PAS un mouvement de cours : on garde le dernier cours traité (VWAP de la
// veille), variation 0, volume 0. `volume = 0` en base EST le drapeau
// « sans échange » (aucune migration) ; le résumé de liquidité par titre est
// en plus rangé dans `companies.profile_meta.liquidity` (cf. liquidity.ts).
//
// Fenêtre : la table est lue par la fin (séances les plus récentes). Quand la
// page lue est pleine, la séance la plus ancienne est probablement tronquée :
// elle est écartée. Une séance retenue doit compter 25 à 60 titres (plan 1.2)
// et dater de moins de 10 jours (sauf relecture d'historique, phase 1.3).

import type { RawPriceQuote } from "../types";
import type { GseDailyRow } from "./official-list";

/** Bornes du nombre de titres d'une séance complète (42 cotés au 01/12/2026). */
export const GSE_SESSION_MIN_ROWS = 25;
export const GSE_SESSION_MAX_ROWS = 60;
/** Âge maximal (jours calendaires) de la séance la plus récente lue. */
export const GSE_MAX_SESSION_AGE_DAYS = 10;

export interface GseSessionQuote extends RawPriceQuote {
  source: "GSE_OFFICIEL";
  /** Aucun échange sur la séance (volume nul) : cours reporté, pas un mouvement. */
  noTrade: boolean;
  /** Cotation suspendue (marqueur `*` de la GSE). */
  suspended: boolean;
  /** Dernier cours d'échange publié (≠ clôture VWAP). */
  lastTradePrice: number | null;
  openPrice: number | null;
  bid: number | null;
  offer: number | null;
  valueTraded: number | null;
}

export interface GseSessionSummary {
  date: string;
  rows: number;
  quotes: number;
  noTrade: number;
  suspended: number;
  /** Lignes sans aucun cours exploitable (écartées). */
  unpriced: string[];
}

export interface BuildGseQuotesResult {
  quotes: GseSessionQuote[];
  sessions: GseSessionSummary[];
  /** Séances écartées (tronquée en bout de fenêtre, taille hors bornes, trop ancienne). */
  droppedSessions: Array<{ date: string; rows: number; reason: string }>;
  latestSession: string | null;
  warnings: string[];
}

export interface BuildGseQuotesOptions {
  /** Nombre de lignes demandées : si la page est pleine, la séance la plus ancienne est écartée. */
  requestedRows?: number;
  /** Nombre de lignes brutes reçues (avant filtrage des lignes sans date). */
  receivedRows?: number;
  fetchedAt?: string;
  /** Contrôle de fraîcheur ; désactivé pour l'historique (phase 1.3). */
  now?: Date | null;
  /** Séances maximales retenues (les plus récentes). */
  maxSessions?: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function daysBetween(fromIso: string, to: Date): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.round((b - a) / 86_400_000);
}

/** Une ligne → cotation (null si aucun cours positif publié). */
export function gseRowToSessionQuote(row: GseDailyRow, fetchedAt: string): GseSessionQuote | null {
  const traded = row.volume != null && row.volume > 0;
  const prev = row.prevCloseVwap != null && row.prevCloseVwap > 0 ? row.prevCloseVwap : null;
  const vwap = row.closeVwap != null && row.closeVwap > 0 ? row.closeVwap : null;
  // Sans échange : dernier cours traité (VWAP reporté), jamais un cours « inventé ».
  const close = traded ? (vwap ?? prev) : (prev ?? vwap);
  if (close == null) return null;
  const changePercent = !traded ? 0 : prev ? round2(((close - prev) / prev) * 100) : null;
  return {
    ticker: row.ticker,
    closePrice: close,
    volume: traded ? Math.round(row.volume!) : 0,
    source: "GSE_OFFICIEL",
    date: row.date,
    fetchedAt,
    changePercent,
    prevClose: prev,
    noTrade: !traded,
    suspended: row.suspended,
    lastTradePrice: row.last != null && row.last > 0 ? row.last : null,
    openPrice: row.open != null && row.open > 0 ? row.open : null,
    bid: row.bid != null && row.bid > 0 ? row.bid : null,
    offer: row.offer != null && row.offer > 0 ? row.offer : null,
    valueTraded: row.value,
  };
}

export function buildGseSessionQuotes(rows: readonly GseDailyRow[], options: BuildGseQuotesOptions = {}): BuildGseQuotesResult {
  const fetchedAt = options.fetchedAt ?? new Date().toISOString();
  const warnings: string[] = [];
  const bySession = new Map<string, GseDailyRow[]>();
  for (const row of rows) {
    const list = bySession.get(row.date) ?? [];
    // Doublon (même titre, même séance) : la première ligne lue gagne.
    if (!list.some((r) => r.ticker === row.ticker)) list.push(row);
    bySession.set(row.date, list);
  }
  let dates = [...bySession.keys()].sort().reverse();
  const droppedSessions: BuildGseQuotesResult["droppedSessions"] = [];

  const pageFull =
    options.requestedRows != null && (options.receivedRows ?? rows.length) >= options.requestedRows && dates.length > 1;
  if (pageFull) {
    const oldest = dates[dates.length - 1]!;
    droppedSessions.push({ date: oldest, rows: bySession.get(oldest)!.length, reason: "séance en bout de page (probablement tronquée)" });
    dates = dates.slice(0, -1);
  }

  const kept: string[] = [];
  for (const date of dates) {
    const n = bySession.get(date)!.length;
    if (n < GSE_SESSION_MIN_ROWS || n > GSE_SESSION_MAX_ROWS) {
      droppedSessions.push({ date, rows: n, reason: `${n} titre(s), attendu ${GSE_SESSION_MIN_ROWS}-${GSE_SESSION_MAX_ROWS}` });
      continue;
    }
    kept.push(date);
  }
  const selected = options.maxSessions != null ? kept.slice(0, options.maxSessions) : kept;
  const latestSession = selected[0] ?? null;

  if (latestSession && options.now) {
    const age = daysBetween(latestSession, options.now);
    if (age > GSE_MAX_SESSION_AGE_DAYS) {
      warnings.push(`GSE : dernière séance ${latestSession} vieille de ${age} jours (> ${GSE_MAX_SESSION_AGE_DAYS}) — rien n'est écrit`);
      return { quotes: [], sessions: [], droppedSessions, latestSession, warnings };
    }
  }

  const quotes: GseSessionQuote[] = [];
  const sessions: GseSessionSummary[] = [];
  for (const date of selected) {
    const summary: GseSessionSummary = { date, rows: 0, quotes: 0, noTrade: 0, suspended: 0, unpriced: [] };
    for (const row of bySession.get(date)!) {
      summary.rows++;
      const quote = gseRowToSessionQuote(row, fetchedAt);
      if (!quote) {
        summary.unpriced.push(row.ticker);
        continue;
      }
      quotes.push(quote);
      summary.quotes++;
      if (quote.noTrade) summary.noTrade++;
      if (quote.suspended) summary.suspended++;
    }
    sessions.push(summary);
  }
  if (droppedSessions.some((d) => !d.reason.startsWith("séance en bout"))) {
    warnings.push(
      `GSE : séance(s) écartée(s) ${droppedSessions
        .filter((d) => !d.reason.startsWith("séance en bout"))
        .map((d) => `${d.date} (${d.reason})`)
        .join(", ")}`,
    );
  }
  return { quotes, sessions, droppedSessions, latestSession, warnings };
}
