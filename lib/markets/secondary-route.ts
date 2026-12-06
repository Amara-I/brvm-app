// Résolution du segment `/marches/[code]` vers une place secondaire servie (registre).
// Une place absente, non routable ou sans la fonctionnalité demandée → null (404 ou « bientôt »).

import type { MarketFeatures } from "@/lib/markets/registry";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import { parseSecondaryMarketFeature, type SecondaryMarketCode } from "@/lib/markets/secondary-market";

export function routableSecondaryMarket(
  slug: string | null | undefined,
  feature: keyof MarketFeatures,
): SecondaryMarketCode | null {
  const code = parseSecondaryMarketFeature(slug, feature);
  return code && MARKET_REGISTRY[code].routable ? code : null;
}
