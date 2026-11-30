// Devise d'une ligne de portefeuille : celle de la place du titre.
// Les montants d'une ligne (PRU, prix des opérations, objectif, stop) sont
// saisis et stockés dans cette devise — FCFA (BRVM) ou ₦ (NGX). Jamais mélangés
// dans un même total ; la conversion en FCFA n'est qu'indicative.

import { LIVE_MARKET_CODES, MARKET_REGISTRY, PRIMARY_MARKET_CODE, isLiveMarketCode } from "@/lib/markets/registry";
import type { ListingCurrency } from "@/lib/markets/listing-scope";

/** Devises des places live (XOF, NGN ; GHS quand la GSE sera live). */
export type PortfolioCurrency = ListingCurrency;

export function portfolioCurrencyOf(company: {
  exchange?: string | null;
  currency?: string | null;
}): PortfolioCurrency {
  // Devise explicite d'une place secondaire d'abord, puis la place du titre.
  for (const code of LIVE_MARKET_CODES) {
    const market = MARKET_REGISTRY[code];
    if (!market.primary && company.currency === market.currency.code) return market.currency.code;
  }
  if (isLiveMarketCode(company.exchange)) return MARKET_REGISTRY[company.exchange].currency.code;
  return MARKET_REGISTRY[PRIMARY_MARKET_CODE].currency.code;
}

/** Sépare des lignes par devise (ordre conservé). */
export function splitByCurrency<T>(
  items: T[],
  currencyOf: (item: T) => PortfolioCurrency
): Record<PortfolioCurrency, T[]> {
  const out = Object.fromEntries(
    LIVE_MARKET_CODES.map((code) => [MARKET_REGISTRY[code].currency.code, [] as T[]]),
  ) as Record<PortfolioCurrency, T[]>;
  for (const item of items) out[currencyOf(item)].push(item);
  return out;
}
