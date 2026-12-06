import type { ListingCurrency } from "@/lib/markets/listing-scope";
import {
  LIVE_MARKET_CODES,
  type LiveMarketCode,
  MARKET_REGISTRY,
  PRIMARY_MARKET_CODE,
  isLiveMarketCode,
  isPrimaryMarket,
  marketRoutes,
} from "@/lib/markets/registry";
import { defaultSecondaryMarket } from "@/lib/markets/secondary-market";
// Configuration par marché du workbench graphique : devise, décimales de cours,
// routes API et fiches, clé de stockage des tracés, horaires de séance.
// BRVM reste le défaut (comportement historique inchangé) ; NGX réutilise le même
// workbench avec ses propres sources de données (cours en naira, indices NGX).

export type ChartMarket = LiveMarketCode;

export interface ChartMarketConfig {
  id: ChartMarket;
  /** Code ISO de la devise d'affichage des cours. */
  currency: ListingCurrency;
  /** Décimales affichées sur les cours (axe, légende OHLC, en-tête). */
  priceDecimals: number;
  /** Séance continue UTC en minutes depuis minuit (lundi → vendredi). */
  sessionUtcMinutes: { open: number; close: number };
  /** Compte : analyses sauvegardées et alertes de cours (les deux places ; le portefeuille reste BRVM). */
  accountTools: boolean;
}

/** Séances historiques du workbench (inchangées) ; une autre place lit le registre. */
const SESSION_OVERRIDES: Partial<Record<ChartMarket, { open: number; close: number }>> = {
  BRVM: { open: 9 * 60 + 30, close: 14 * 60 + 30 },
  // NGX : 10h00–14h30 heure de Lagos (UTC+1) = 09h00–13h30 UTC.
  NGX: { open: 9 * 60, close: 13 * 60 + 30 },
};

export const CHART_MARKETS: Record<ChartMarket, ChartMarketConfig> = Object.fromEntries(
  LIVE_MARKET_CODES.map((code) => {
    const market = MARKET_REGISTRY[code];
    const config: ChartMarketConfig = {
      id: code,
      currency: market.currency.code as ListingCurrency,
      priceDecimals: market.currency.priceDecimals,
      sessionUtcMinutes: SESSION_OVERRIDES[code] ?? { open: market.session.openUtcMin, close: market.session.closeUtcMin },
      accountTools: market.features.alerts,
    };
    return [code, config];
  }),
) as Record<ChartMarket, ChartMarketConfig>;

export function chartMarketConfig(market: ChartMarket | undefined): ChartMarketConfig {
  return CHART_MARKETS[market ?? PRIMARY_MARKET_CODE];
}

/**
 * `/api/ngx/charts/:symbol` — mêmes paramètres et même forme de réponse que `/api/charts/:ticker`.
 * Sert toutes les places secondaires (`exchange=GSE`) ; sans paramètre : NGX (historique).
 */
export function ngxChartApiPath(symbol: string, range: string, interval = "1D", exchange?: string | null): string {
  const place = String(exchange ?? "").trim().toUpperCase();
  // La place secondaire par défaut (NGX) garde son URL historique (cache CDN inchangé).
  const scope = isLiveMarketCode(place) && place !== defaultSecondaryMarket() ? `&exchange=${place}` : "";
  return `/api/ngx/charts/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}${scope}`;
}

/** Fiche d'un titre ou d'un indice d'une place secondaire (NGX par défaut). */
export function ngxSymbolHref(symbol: string, kind: "company" | "index", market: ChartMarket = "NGX"): string {
  const routes = marketRoutes(market);
  return kind === "index"
    ? `${routes.indices}/${encodeURIComponent(symbol)}`
    : `${routes.sheetPrefix}/${encodeURIComponent(symbol)}`;
}

/** Clé des tracés locaux : préfixe NGX pour ne jamais collisionner avec un ticker BRVM. */
export function chartStorageKey(market: ChartMarket | undefined, symbol: string): string {
  return market && !isPrimaryMarket(market) ? `${market}:${symbol}` : symbol;
}

/** `/api/charts/indices/:code` — série sous-échantillonnée d'un indice BRVM ou NGX. */
export function indexChartApiPath(
  code: string,
  exchange: string,
  range: string,
  interval = "1D"
): string {
  const params = new URLSearchParams({
    range,
    interval,
  });
  const place = exchange.trim().toUpperCase();
  if (isLiveMarketCode(place)) params.set("exchange", place);
  return `/api/charts/indices/${encodeURIComponent(code)}?${params.toString()}`;
}
