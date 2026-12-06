// Cache serveur partagé (Next.js data cache) pour les chargements marché lourds.
// Une invalidation par étiquette suit chaque ingestion des cours, si bien que
// le cache ne masque jamais longtemps une séance fraîchement importée.

import { revalidateTag, unstable_cache } from "next/cache";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

/** Étiquette des données de la vue d'ensemble / du screener NGX. */
export const NGX_MARKET_TAG = "ngx-market";
/** Durée de vie (s) avant relecture en arrière-plan. */
export const NGX_MARKET_REVALIDATE_S = 600;

function isMissingNextCache(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /incrementalCache missing|static generation store missing/i.test(message);
}

/**
 * `unstable_cache` avec repli transparent hors runtime Next.js (scripts tsx,
 * vitest) : la fonction est alors simplement appelée sans cache.
 */
export function cachedLoader<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  keyParts: string[],
  options: { revalidate: number; tags: string[] }
): (...args: A) => Promise<R> {
  const cached = unstable_cache(fn, keyParts, options);
  return async (...args: A) => {
    try {
      return await cached(...args);
    } catch (err) {
      if (isMissingNextCache(err)) return fn(...args);
      throw err;
    }
  };
}

/**
 * Étiquette du cache d'une place secondaire (vue d'ensemble, screener, univers,
 * annuaire, dividendes). NGX garde `ngx-market` ; GSE → `gse-market`.
 */
export function secondaryMarketTag(code: string): string {
  return `${code.trim().toLowerCase()}-market`;
}

/**
 * `cachedLoader` par place secondaire : une entrée de cache (clé + étiquette)
 * par place, créée à la demande. La place est le premier argument.
 */
export function marketCachedLoader<A extends unknown[], R>(
  fn: (market: SecondaryMarketCode, ...args: A) => Promise<R>,
  key: string,
): (market: SecondaryMarketCode, ...args: A) => Promise<R> {
  const byMarket = new Map<string, (...args: A) => Promise<R>>();
  return (market, ...args) => {
    let loader = byMarket.get(market);
    if (!loader) {
      loader = cachedLoader((...inner: A) => fn(market, ...inner), [key, market], {
        revalidate: NGX_MARKET_REVALIDATE_S,
        tags: [secondaryMarketTag(market)],
      });
      byMarket.set(market, loader);
    }
    return loader(...args);
  };
}

/** Invalide le cache d'une place secondaire. Sans effet hors runtime Next.js. */
export function revalidateSecondaryMarketCache(code: string): void {
  try {
    revalidateTag(secondaryMarketTag(code));
  } catch (err) {
    if (!isMissingNextCache(err)) throw err;
  }
}

/** Invalide le cache NGX (après ingestion des cours). Sans effet hors runtime Next.js. */
export function revalidateNgxMarketCache(): void {
  try {
    revalidateTag(NGX_MARKET_TAG);
  } catch (err) {
    if (!isMissingNextCache(err)) throw err;
  }
}

/** Étiquette des fiches d'indice (séries, variations du jour des composantes). */
export const MARKET_INDICES_TAG = "market-indices";
/** 1 h : les niveaux d'indice ne changent qu'une fois par séance. */
export const MARKET_INDICES_REVALIDATE_S = 3600;

/** Invalide le cache des fiches d'indice (après ingestion). Sans effet hors runtime Next.js. */
export function revalidateMarketIndicesCache(): void {
  try {
    revalidateTag(MARKET_INDICES_TAG);
  } catch (err) {
    if (!isMissingNextCache(err)) throw err;
  }
}
