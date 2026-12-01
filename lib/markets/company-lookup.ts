// Clé métier d'une société cotée = (place, ticker) — phase 0.2 du plan GSE.
//
// Depuis la migration `20261201090100_gse_schema_contract`, `companies.ticker`
// n'est plus unique : ETI et TOTAL existent à la NGX et à la GSE. Toute lecture
// par ticker doit donc préciser la place, ou à défaut se limiter aux places
// live dans l'ordre du registre (BRVM, puis NGX), jamais « n'importe laquelle ».
//
// Module pur (pas d'import Prisma runtime) : utilisable dans les tests et côté client.

import type { ChartSeriesKind, ExchangeCode, Prisma } from "@prisma/client";
import { LIVE_MARKET_CODES, MARKET_CODES, parseLiveMarket, usesBareSymbolKeys, type LiveMarketCode } from "./registry";

/** Ticker normalisé (espaces retirés, majuscules). */
export function normalizeTicker(raw: string): string {
  return raw.trim().toUpperCase();
}

/** `where` unique Prisma d'une société : `uniq_company_exchange_ticker`. */
export function companyUniqueWhere(exchange: ExchangeCode, ticker: string): Prisma.CompanyWhereUniqueInput {
  return { uniq_company_exchange_ticker: { exchange, ticker: normalizeTicker(ticker) } };
}

/** `where` unique Prisma d'une série `chart_series` : (place, type, symbole, fenêtre). */
export function chartSeriesUniqueWhere(
  exchange: ExchangeCode,
  kind: ChartSeriesKind,
  symbol: string,
  rangeKey: string,
): Prisma.ChartSeriesWhereUniqueInput {
  return {
    uniq_chart_series_exchange_kind_symbol_range: { exchange, kind, symbol: normalizeTicker(symbol), rangeKey },
  };
}

/**
 * Filtre `where` d'une société par ticker : place demandée si elle est live,
 * sinon toutes les places live. À combiner avec `LIVE_FIRST_ORDER` pour un
 * résultat déterministe (BRVM avant NGX) quand la place n'est pas fournie.
 */
export function liveTickerWhere(
  ticker: string,
  exchange?: LiveMarketCode | null,
): { ticker: string; exchange: LiveMarketCode | { in: LiveMarketCode[] } } {
  return { ticker: normalizeTicker(ticker), exchange: exchange ?? { in: [...LIVE_MARKET_CODES] } };
}

/**
 * Tri Prisma qui suit l'ordre de l'enum Postgres `exchange_code` (BRVM, NGX,
 * GSE), identique à l'ordre du registre : la place primaire gagne en cas de
 * doublon de ticker entre places.
 */
export const LIVE_FIRST_ORDER = { exchange: "asc" } as const satisfies Prisma.CompanyOrderByWithRelationInput;

/**
 * Place optionnelle reçue d'un client (query string, corps JSON). Valeur
 * absente → null (comportement historique : places live). Valeur présente mais
 * non live (GSE tant qu'elle est cachée, faute de frappe) → "invalid".
 */
export function parseOptionalLiveExchange(raw: unknown): LiveMarketCode | null | "invalid" {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") return "invalid";
  return parseLiveMarket(raw) ?? "invalid";
}

/** Rang d'une place dans le registre (BRVM = 0). Places inconnues en dernier. */
export function marketRank(exchange: string): number {
  const i = (MARKET_CODES as readonly string[]).indexOf(exchange);
  return i < 0 ? MARKET_CODES.length : i;
}

/** Choisit une ligne parmi des homonymes : place demandée, sinon ordre du registre. */
export function pickListing<T extends { exchange: string }>(rows: readonly T[], exchange?: string | null): T | null {
  if (rows.length === 0) return null;
  if (exchange) return rows.find((row) => row.exchange === exchange) ?? null;
  return [...rows].sort((a, b) => marketRank(a.exchange) - marketRank(b.exchange))[0] ?? null;
}

/** Clé mémoire (place, symbole) : « NGX:ETI », « GSE:ETI ». */
export function listingMapKey(exchange: string, ticker: string): string {
  return `${exchange}:${normalizeTicker(ticker)}`;
}

/**
 * Ticker enregistré dans `chart_analyses.ticker` (table sans colonne place).
 * BRVM et NGX gardent le ticker nu (analyses existantes inchangées) ; toute
 * autre place est préfixée (« GSE:ETI ») pour ne jamais rouvrir l'analyse
 * d'un homonyme NGX.
 */
export function chartAnalysisTicker(exchange: string | null | undefined, symbol: string): string {
  const ticker = normalizeTicker(symbol);
  return usesBareSymbolKeys(exchange) ? ticker : `${exchange}:${ticker}`;
}
