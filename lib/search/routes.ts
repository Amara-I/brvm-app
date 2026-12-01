/**
 * Routes par place.
 * BRVM garde ses URLs historiques (`/actions`, `/indices`, `/marche`).
 * Toute autre place — y compris une place ajoutée plus tard dans
 * `Company.exchange` — suit `/marches/{code}/…`. Aucune liste de places
 * n'est énumérée ici : la place primaire et ses routes viennent du
 * registre (`lib/markets/registry.ts`).
 */
import { MARKET_REGISTRY, PRIMARY_MARKET_CODE } from "@/lib/markets/registry";

const BRVM = PRIMARY_MARKET_CODE;
const PRIMARY_ROUTES = MARKET_REGISTRY[PRIMARY_MARKET_CODE].routes;

export function normalizeExchange(exchange: string | null | undefined): string {
  const code = (exchange ?? "").trim();
  return (code || BRVM).toUpperCase();
}

export function companyHref(item: { ticker: string; exchange?: string | null }): string {
  const ticker = encodeURIComponent(item.ticker.trim());
  const exchange = normalizeExchange(item.exchange);
  if (exchange === BRVM) return `${PRIMARY_ROUTES.sheetPrefix}/${ticker}`;
  return `/marches/${encodeURIComponent(exchange.toLowerCase())}/actions/${ticker}`;
}

export function indexHref(item: { code: string; exchange?: string | null }): string {
  const code = encodeURIComponent(item.code.trim());
  const exchange = normalizeExchange(item.exchange);
  if (exchange === BRVM) return `${PRIMARY_ROUTES.indices}/${code}`;
  return `/marches/${encodeURIComponent(exchange.toLowerCase())}/indices/${code}`;
}

export function marketHomeHref(exchange: string): string {
  const code = normalizeExchange(exchange);
  if (code === BRVM) return PRIMARY_ROUTES.overview;
  return `/marches/${encodeURIComponent(code.toLowerCase())}`;
}

export function marketIndicesListHref(exchange: string): string {
  const code = normalizeExchange(exchange);
  if (code === BRVM) return PRIMARY_ROUTES.indices;
  return `/marches/${encodeURIComponent(code.toLowerCase())}/indices`;
}
