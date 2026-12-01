// Périmètre de place. Les pages et jobs BRVM passent par ce filtre :
// une société NGX ne doit pas apparaître dans le screener, le méga-menu,
// le marché BRVM, l'export ou les sélecteurs de portefeuille.
// Les places et leurs devises viennent du registre (`lib/markets/registry.ts`).

import {
  LIVE_MARKET_CODES,
  PRIMARY_MARKET_CODE,
  isLiveMarketCode,
  marketCurrencyCode,
  type LiveMarketCode,
} from "./registry";

export const LISTING_EXCHANGES = LIVE_MARKET_CODES;
export type ListingExchange = LiveMarketCode;

export const DEFAULT_LISTING_EXCHANGE: ListingExchange = PRIMARY_MARKET_CODE;

export function isListingExchange(value: string | null | undefined): value is ListingExchange {
  return isLiveMarketCode(value);
}

/** Fragment Prisma `where`. Défaut BRVM. */
export function onExchange(exchange: ListingExchange = DEFAULT_LISTING_EXCHANGE): {
  exchange: ListingExchange;
} {
  return { exchange };
}

/** Fragment Prisma `where` : toutes les places live (`{ in: [...] }`). */
export function onLiveExchanges(): { in: ListingExchange[] } {
  return { in: [...LISTING_EXCHANGES] };
}

/** Clé métier (place, symbole). Le ticker seul reste unique tant qu'il n'y a pas de collision. */
export function listingKey(exchange: ListingExchange, ticker: string): string {
  return `${exchange}:${ticker.trim().toUpperCase()}`;
}

/** Devise ISO d'une place live. */
export type ListingCurrency = ReturnType<typeof marketCurrencyCode<ListingExchange>>;

export function currencyForExchange(exchange: ListingExchange): ListingCurrency {
  return marketCurrencyCode(exchange);
}
