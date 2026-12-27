// Univers de titres de BourseBot (BRVM + NGX) : filtrage, tri, classements et
// comparaison, AVEC les droits du lecteur. Module pur (aucun accès base) :
// les lignes viennent de lib/boursebot/data.ts, mêmes calculs que le Screener.
//
// Droits : un visiteur (viewer.gated) ne reçoit que les champs publics
// (cours, variation, perf. 1 an, capitalisation, rendement, secteur). Score,
// signal, confiance, PER/PBR/ROE, perf. 5 ans et lecture par type de portefeuille
// sont réservés aux membres : ils ne sont ni renvoyés, ni utilisés pour filtrer
// ou trier pour un visiteur (un tri par score caché trahirait le score).
import type { Viewer } from "@/lib/entitlements/viewer";
import type { PortfolioTypeId } from "@/lib/portfolio-types/constants";
import { isPrimaryMarket, marketCurrencyLabel, type LiveMarketCode } from "@/lib/markets/registry";
import { companyLink } from "./links";

export type Exchange = LiveMarketCode;
export type SignalLabel = "ACHAT FORT" | "ACHAT" | "CONSERVER" | "ALLÉGER" | "VENDRE";
export const SIGNAL_LABELS: readonly SignalLabel[] = ["ACHAT FORT", "ACHAT", "CONSERVER", "ALLÉGER", "VENDRE"];

export interface ScreenRow {
  ticker: string;
  name: string;
  exchange: Exchange;
  sector: string | null;
  country: string | null;
  price: number | null;
  dayChangePercent: number | null;
  perf1yPercent: number | null;
  /** Membres : perf. 5 ans (BRVM) ou 3 mois (NGX, `perf3mPercent`). */
  perf5yPercent: number | null;
  perf3mPercent: number | null;
  /** Milliards de la devise de la place (FCFA ou NGN). */
  marketCapBn: number | null;
  yieldPercent: number | null;
  per: number | null;
  pbr: number | null;
  roePercent: number | null;
  score: number | null;
  signal: SignalLabel | null;
  signalConfidence: string | null;
  signalStage: string | null;
  /** BRVM : scores par horizon (court / moyen / long). */
  horizons: { court: number; moyen: number; long: number } | null;
  /** NGX : note par type de portefeuille (même calcul que le Screener NGX). */
  policies: Partial<Record<PortfolioTypeId, number | null>> | null;
  hasFundamentals: boolean;
  sessionDate: string | null;
  source: string | null;
}

export interface ScreenUniverse {
  exchange: Exchange;
  rows: ScreenRow[];
  /** Date de la dernière séance lue (YYYY-MM-DD) ou null. */
  asOf: string | null;
}

export const SORT_KEYS = [
  "score",
  "yield",
  "per",
  "pbr",
  "roe",
  "perf1y",
  "perf5y",
  "dayChange",
  "marketCap",
  "portfolioFit",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];

/** Clés de tri et critères réservés aux membres. */
export const MEMBER_SORT_KEYS: ReadonlySet<SortKey> = new Set(["score", "per", "pbr", "roe", "perf5y", "portfolioFit"]);

export interface ScreenCriteria {
  exchange?: Exchange | "ALL";
  sector?: string;
  country?: string;
  minYield?: number;
  maxYield?: number;
  minMarketCapBn?: number;
  minPerf1y?: number;
  maxPerf1y?: number;
  minDayChange?: number;
  maxDayChange?: number;
  // Membres
  minScore?: number;
  maxScore?: number;
  signals?: SignalLabel[];
  minPer?: number;
  maxPer?: number;
  maxPbr?: number;
  minRoe?: number;
  portfolioType?: PortfolioTypeId;
  sortBy?: SortKey;
  order?: "asc" | "desc";
  limit?: number;
}

const MEMBER_CRITERIA = ["minScore", "maxScore", "signals", "minPer", "maxPer", "maxPbr", "minRoe", "portfolioType"] as const;

export const MEMBERS_ONLY_SCREEN_NOTE_FR =
  "Score, signal, PER/PBR/ROE, perf. 5 ans et lecture par type de portefeuille sont réservés aux membres : créer un compte gratuit sur /inscription ou se connecter sur /connexion.";

/** Critères de membre demandés par un visiteur (pour le lui signaler, sans rien filtrer). */
export function gatedCriteriaRequested(criteria: ScreenCriteria): string[] {
  const out: string[] = MEMBER_CRITERIA.filter((k) => {
    const v = criteria[k];
    return Array.isArray(v) ? v.length > 0 : v != null;
  });
  if (criteria.sortBy && MEMBER_SORT_KEYS.has(criteria.sortBy)) out.push(`sortBy:${criteria.sortBy}`);
  return out;
}

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .trim();
}

function matchesText(value: string | null, query: string | undefined): boolean {
  if (!query) return true;
  if (!value) return false;
  return fold(value).includes(fold(query));
}

function inRange(value: number | null, min?: number, max?: number): boolean {
  if (min == null && max == null) return true;
  if (value == null || !Number.isFinite(value)) return false;
  if (min != null && value < min) return false;
  if (max != null && value > max) return false;
  return true;
}

const BUY: ReadonlySet<SignalLabel> = new Set(["ACHAT FORT", "ACHAT"]);
const SELLISH: ReadonlySet<SignalLabel> = new Set(["ALLÉGER", "VENDRE"]);

/**
 * Lecture par type de portefeuille (membres) :
 * - NGX : note du type calculée par le Screener NGX (lib/ngx/score.ts) ;
 * - BRVM : Croissance → score horizon long, Trading → score horizon court,
 *   Croissance Max → score global, Rente → rendement du dividende.
 */
export function portfolioFit(row: ScreenRow, type: PortfolioTypeId): number | null {
  if (!isPrimaryMarket(row.exchange)) return row.policies?.[type] ?? null;
  switch (type) {
    case "CROISSANCE":
      return row.horizons?.long ?? null;
    case "TRADING":
      return row.horizons?.court ?? null;
    case "CROISSANCE_MAX":
      return row.score;
    case "RENTE":
      return row.yieldPercent;
  }
}

export const PORTFOLIO_METHOD_FR: Record<PortfolioTypeId, string> = {
  CROISSANCE:
    "Croissance : NGX / GSE = note Croissance du Screener NGX ; BRVM = score horizon long. Signaux ALLÉGER / VENDRE exclus.",
  RENTE:
    "Rente : NGX / GSE = note Rente du Screener NGX ; BRVM = rendement du dividende (≥ 3 %). Signal VENDRE exclu. Ne pas juger sur le seul rendement : vérifier la régularité des dividendes sur la fiche.",
  TRADING:
    "Trading : signaux ACHAT / ACHAT FORT uniquement ; NGX / GSE = note Trading du Screener NGX ; BRVM = score horizon court. Vérifier la liquidité.",
  CROISSANCE_MAX:
    "Croissance Max : NGX / GSE = note Croissance Max du Screener NGX ; BRVM = score global. Chaque ligne doit recevoir un rôle (croissance, rente ou trading).",
};

function sortValue(row: ScreenRow, key: SortKey, type?: PortfolioTypeId): number | null {
  switch (key) {
    case "score":
      return row.score;
    case "yield":
      return row.yieldPercent;
    case "per":
      return row.per;
    case "pbr":
      return row.pbr;
    case "roe":
      return row.roePercent;
    case "perf1y":
      return row.perf1yPercent;
    case "perf5y":
      return row.perf5yPercent;
    case "dayChange":
      return row.dayChangePercent;
    case "marketCap":
      return row.marketCapBn;
    case "portfolioFit":
      return type ? portfolioFit(row, type) : row.score;
  }
}

function defaultOrder(key: SortKey): "asc" | "desc" {
  return key === "per" || key === "pbr" ? "asc" : "desc";
}

export function currencyOf(exchange: Exchange): ReturnType<typeof marketCurrencyLabel<Exchange>> {
  return marketCurrencyLabel(exchange);
}

function r(value: number | null | undefined, digits = 2): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Ligne renvoyée au modèle : champs publics, plus les champs de membre si autorisé. */
export function presentScreenRow(row: ScreenRow, viewer: Viewer, type?: PortfolioTypeId) {
  const base = {
    ticker: row.ticker,
    name: row.name,
    exchange: row.exchange,
    currency: currencyOf(row.exchange),
    sector: row.sector ?? "N/D",
    ...(row.country ? { country: row.country } : {}),
    price: r(row.price),
    dayChangePercent: r(row.dayChangePercent),
    perf1yPercent: r(row.perf1yPercent, 1),
    marketCapBn: r(row.marketCapBn, 1),
    yieldPercent: r(row.yieldPercent),
    sessionDate: row.sessionDate ?? "N/D",
    href: companyLink(row.ticker, row.exchange),
  };
  if (viewer.gated) return base;
  return {
    ...base,
    score: r(row.score, 0),
    signal: row.signal ?? "N/D",
    signalConfidence: row.signalConfidence ?? "N/D",
    ...(row.signalStage ? { signalStage: row.signalStage } : {}),
    per: r(row.per, 1),
    pbr: r(row.pbr, 2),
    roePercent: r(row.roePercent, 1),
    ...(isPrimaryMarket(row.exchange) ? { perf5yPercent: r(row.perf5yPercent, 1) } : { perf3mPercent: r(row.perf3mPercent, 1) }),
    ...(type ? { portfolioFit: r(portfolioFit(row, type), 1) } : {}),
    ...(row.hasFundamentals ? {} : { fundamentals: "N/D (lecture graphique seule)" }),
  };
}

export type PresentedScreenRow = ReturnType<typeof presentScreenRow>;

/**
 * Filtre et trie l'univers. Pour un visiteur, les critères de membre sont
 * ignorés et listés dans `blockedCriteria` (l'outil renvoie alors une invitation
 * à créer un compte plutôt qu'un classement partiel).
 */
export function screenRows(rows: ScreenRow[], criteria: ScreenCriteria, viewer: Viewer) {
  const member = !viewer.gated;
  const blockedCriteria = member ? [] : gatedCriteriaRequested(criteria);
  const type = member ? criteria.portfolioType : undefined;

  let minYield = criteria.minYield;
  let signals = member && criteria.signals?.length ? new Set(criteria.signals) : null;
  let excluded: ReadonlySet<SignalLabel> | null = null;
  if (type === "RENTE" && minYield == null) minYield = 3;
  if (type === "RENTE") excluded = new Set<SignalLabel>(["VENDRE"]);
  if (type === "CROISSANCE") excluded = SELLISH;
  if (type === "TRADING" && !signals) signals = new Set(BUY);

  const filtered = rows.filter((row) => {
    if (criteria.exchange && criteria.exchange !== "ALL" && row.exchange !== criteria.exchange) return false;
    if (!matchesText(row.sector, criteria.sector)) return false;
    if (!matchesText(row.country, criteria.country)) return false;
    if (!inRange(row.yieldPercent, minYield, criteria.maxYield)) return false;
    if (!inRange(row.marketCapBn, criteria.minMarketCapBn)) return false;
    if (!inRange(row.perf1yPercent, criteria.minPerf1y, criteria.maxPerf1y)) return false;
    if (!inRange(row.dayChangePercent, criteria.minDayChange, criteria.maxDayChange)) return false;
    if (!member) return true;
    if (!inRange(row.score, criteria.minScore, criteria.maxScore)) return false;
    if (signals && (!row.signal || !signals.has(row.signal))) return false;
    if (excluded && row.signal && excluded.has(row.signal)) return false;
    if (!inRange(row.per, criteria.minPer, criteria.maxPer)) return false;
    if (!inRange(row.pbr, undefined, criteria.maxPbr)) return false;
    if (!inRange(row.roePercent, criteria.minRoe)) return false;
    if (type && portfolioFit(row, type) == null) return false;
    return true;
  });

  let sortBy: SortKey = criteria.sortBy ?? (type ? "portfolioFit" : member ? "score" : "marketCap");
  if (!member && MEMBER_SORT_KEYS.has(sortBy)) sortBy = "marketCap";
  const order = criteria.order ?? defaultOrder(sortBy);
  const sign = order === "asc" ? 1 : -1;
  const sorted = filtered
    .map((row) => ({ row, v: sortValue(row, sortBy, type) }))
    .sort((a, b) => {
      // Valeur inconnue : toujours en fin de liste, quel que soit le sens.
      if (a.v == null && b.v == null) return (b.row.marketCapBn ?? 0) - (a.row.marketCapBn ?? 0);
      if (a.v == null) return 1;
      if (b.v == null) return -1;
      return (a.v - b.v) * sign || (b.row.marketCapBn ?? 0) - (a.row.marketCapBn ?? 0);
    })
    .map((x) => x.row);

  const limit = Math.min(Math.max(criteria.limit ?? 8, 1), 15);
  return {
    total: filtered.length,
    sortBy,
    order,
    portfolioType: type ?? null,
    blockedCriteria,
    rows: sorted.slice(0, limit),
  };
}

export const RANKING_KINDS = [
  "topScores",
  "bottomScores",
  "buySignals",
  "sellSignals",
  "signalDistribution",
  "topGainers",
  "topLosers",
  "topPerf1y",
  "worstPerf1y",
  "topYield",
  "largestCaps",
] as const;
export type RankingKind = (typeof RANKING_KINDS)[number];

export const MEMBER_RANKINGS: ReadonlySet<RankingKind> = new Set([
  "topScores",
  "bottomScores",
  "buySignals",
  "sellSignals",
  "signalDistribution",
]);

/** Titres d'un secteur (texte partiel, sans accent). */
export function bySector(rows: ScreenRow[], sector: string | undefined): ScreenRow[] {
  return sector ? rows.filter((row) => matchesText(row.sector, sector)) : rows;
}

/** Répartition des signaux (membres). */
export function signalDistribution(rows: ScreenRow[]): Record<SignalLabel | "N/D", number> {
  const out = { "ACHAT FORT": 0, ACHAT: 0, CONSERVER: 0, "ALLÉGER": 0, VENDRE: 0, "N/D": 0 } as Record<SignalLabel | "N/D", number>;
  for (const row of rows) out[row.signal ?? "N/D"] += 1;
  return out;
}

/** Critères équivalents d'un classement (réutilise `screenRows`). */
export function rankingCriteria(kind: RankingKind, limit: number): ScreenCriteria {
  switch (kind) {
    case "topScores":
      return { sortBy: "score", order: "desc", limit };
    case "bottomScores":
      return { sortBy: "score", order: "asc", limit };
    case "buySignals":
      return { signals: ["ACHAT FORT", "ACHAT"], sortBy: "score", order: "desc", limit };
    case "sellSignals":
      return { signals: ["VENDRE", "ALLÉGER"], sortBy: "score", order: "asc", limit };
    case "signalDistribution":
      return { limit };
    case "topGainers":
      return { sortBy: "dayChange", order: "desc", limit };
    case "topLosers":
      return { sortBy: "dayChange", order: "asc", limit };
    case "topPerf1y":
      return { sortBy: "perf1y", order: "desc", limit };
    case "worstPerf1y":
      return { sortBy: "perf1y", order: "asc", limit };
    case "topYield":
      return { sortBy: "yield", order: "desc", minYield: 0.01, limit };
    case "largestCaps":
      return { sortBy: "marketCap", order: "desc", limit };
  }
}

/** Retrouve des titres par ticker exact ou par nom (sans accent, insensible à la casse). */
export function findRows(rows: ScreenRow[], queries: string[]): { found: ScreenRow[]; missing: string[] } {
  const found: ScreenRow[] = [];
  const missing: string[] = [];
  for (const q of queries) {
    const key = fold(q);
    const hit =
      rows.find((row) => fold(row.ticker) === key) ??
      rows.find((row) => fold(row.name) === key) ??
      rows.find((row) => fold(row.name).includes(key)) ??
      rows.find((row) => key.length >= 4 && key.split(/\s+/).every((w) => fold(row.name).includes(w)));
    if (hit && !found.includes(hit)) found.push(hit);
    else if (!hit) missing.push(q);
  }
  return { found, missing };
}
