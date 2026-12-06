// Places « secondaires » (phase 0.3 du plan GSE) : toutes les places live hors
// place primaire. Elles partagent un seul moteur (ex-pile NGX : `lib/ngx/*`,
// `lib/markets/ngx-*`, `components/ngx/*`) et les mêmes routes génériques
// `/marches/[code]/…`. Ce module est pur (aucun accès base) : utilisable côté client.
//
// Textes : les clés `ngx.*` sont le gabarit commun. Une place peut surcharger
// une clé dans son propre espace (`gse.*`, même chemin) ; à défaut, le texte
// commun s'affiche. `scopeMarketT` fait ce routage sans changer les appels.

import type { TFunc } from "@/lib/i18n/create-i18n";
import type { EurCrossCurrency } from "@/lib/markets/fx";
import { readPath } from "@/lib/i18n/translate";
import {
  LIVE_MARKET_CODES,
  MARKET_REGISTRY,
  type LiveMarketCode,
  type MarketDefinition,
  type MarketFeatures,
} from "./registry";

/** Places live servies par le moteur secondaire (aujourd'hui NGX ; GSE à la bascule 2.1). */
export type SecondaryMarketCode = {
  [K in LiveMarketCode]: (typeof MARKET_REGISTRY)[K]["primary"] extends true ? never : K;
}[LiveMarketCode];

/** Gabarit commun des textes du moteur secondaire. */
export const SECONDARY_COPY_BASE = "ngx" as const;

export function secondaryMarketCodes(): SecondaryMarketCode[] {
  return LIVE_MARKET_CODES.filter(
    (code): code is SecondaryMarketCode => !MARKET_REGISTRY[code].primary && MARKET_REGISTRY[code].routable,
  );
}

export function isSecondaryMarketCode(value: string | null | undefined): value is SecondaryMarketCode {
  return value != null && (secondaryMarketCodes() as readonly string[]).includes(value);
}

/** Segment d'URL (`ngx`, `gse`, casse ignorée) → place secondaire live et routable, sinon null. */
export function parseSecondaryMarketSlug(slug: string | null | undefined): SecondaryMarketCode | null {
  const wanted = String(slug ?? "").trim().toLowerCase();
  if (!wanted) return null;
  return secondaryMarketCodes().find((code) => MARKET_REGISTRY[code].routes.slug === wanted) ?? null;
}

/** Place secondaire ouvrant une fonctionnalité (registre), à partir d'un segment d'URL. */
export function parseSecondaryMarketFeature(
  slug: string | null | undefined,
  feature: keyof MarketFeatures,
): SecondaryMarketCode | null {
  const code = parseSecondaryMarketSlug(slug);
  return code && MARKET_REGISTRY[code].features[feature] ? code : null;
}

/** Valeur brute (`?exchange=GSE`) → place secondaire, avec repli (NGX par défaut, comportement historique). */
export function coerceSecondaryMarket(
  raw: string | null | undefined,
  fallback: SecondaryMarketCode = defaultSecondaryMarket(),
): SecondaryMarketCode {
  const code = String(raw ?? "").trim().toUpperCase();
  return isSecondaryMarketCode(code) ? code : fallback;
}

export function defaultSecondaryMarket(): SecondaryMarketCode {
  const first = secondaryMarketCodes()[0];
  if (!first) throw new Error("Aucune place secondaire live dans le registre");
  return first;
}

export function secondaryMarket(code: SecondaryMarketCode): MarketDefinition {
  return MARKET_REGISTRY[code];
}

/** Espace de textes propre à la place (`ngx`, `gse`). */
export function marketCopyNamespace(code: SecondaryMarketCode): string {
  return code.toLowerCase();
}

/**
 * Chemin de texte effectif : `ngx.x.y` devient `{place}.x.y` si la place
 * surcharge cette clé, sinon reste `ngx.x.y`. Les autres clés sont inchangées.
 */
export function resolveMarketCopyPath(messages: unknown, code: SecondaryMarketCode, path: string): string {
  const ns = marketCopyNamespace(code);
  if (ns === SECONDARY_COPY_BASE || !path.startsWith(`${SECONDARY_COPY_BASE}.`)) return path;
  const scoped = `${ns}.${path.slice(SECONDARY_COPY_BASE.length + 1)}`;
  return readPath(messages, scoped) != null ? scoped : path;
}

/** `t` qui lit d'abord les textes propres à la place (voir `resolveMarketCopyPath`). */
export function scopeMarketT(t: TFunc, messages: unknown, code: SecondaryMarketCode): TFunc {
  if (marketCopyNamespace(code) === SECONDARY_COPY_BASE) return t;
  return ((path, vars) => t(resolveMarketCopyPath(messages, code, path) as Parameters<TFunc>[0], vars)) as TFunc;
}

/** Devise d'affichage de la place (code ISO pour `format.money`, symbole pour les capitalisations). */
export function secondaryCurrency(code: SecondaryMarketCode): { code: string; symbol: string } {
  const currency = MARKET_REGISTRY[code].currency;
  return { code: currency.code, symbol: currency.symbol };
}

/** Fiche d'un titre de la place. */
export function secondarySheetHref(code: SecondaryMarketCode, ticker: string): string {
  return `${MARKET_REGISTRY[code].routes.sheetPrefix}/${encodeURIComponent(ticker.trim())}`;
}

/** Fiche d'un indice de la place. */
export function secondaryIndexHref(code: SecondaryMarketCode, indexCode: string): string {
  return `${MARKET_REGISTRY[code].routes.indices}/${encodeURIComponent(indexCode)}`;
}

/** Devise cotée contre l'euro (`fx_rates`) pour l'équivalent FCFA indicatif de la place. */
export function marketFxCurrency(code: SecondaryMarketCode): EurCrossCurrency {
  return MARKET_REGISTRY[code].currency.code as EurCrossCurrency;
}

/**
 * Bouton « Actualiser les cours » avec tirage réseau immédiat (NGX : JSON officiel).
 * Les autres places (GSE, publiée en fin de séance) relisent la base.
 */
const ON_DEMAND_REFRESH_SLUGS: ReadonlySet<string> = new Set(["ngx"]);

export function supportsOnDemandRefresh(code: SecondaryMarketCode): boolean {
  return ON_DEMAND_REFRESH_SLUGS.has(MARKET_REGISTRY[code].routes.slug);
}

/**
 * Espace de textes propre à une place live hors place primaire (`ngx`, `gse`),
 * pour les clés communes rangées par place (`company.fundamental.{ns}.*`).
 * Place primaire → null (textes communs).
 */
export function liveMarketCopyNamespace(code: LiveMarketCode): string | null {
  return MARKET_REGISTRY[code].primary ? null : code.toLowerCase();
}

/** Suffixe de clé par devise (`NGN` → `Ngn`, `GHS` → `Ghs`) ; place primaire → null. */
export function liveMarketCurrencyKeySuffix(code: LiveMarketCode): string | null {
  if (MARKET_REGISTRY[code].primary) return null;
  const currency = MARKET_REGISTRY[code].currency.code;
  return currency.charAt(0) + currency.slice(1).toLowerCase();
}
