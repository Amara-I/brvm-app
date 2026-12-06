// `getI18n` (serveur) d'une place secondaire : les clés `ngx.*` lisent d'abord
// les textes propres à la place (`gse.*`), voir lib/markets/secondary-market.ts.

import { getI18n } from "@/lib/i18n/get-i18n";
import { scopeMarketT, type SecondaryMarketCode } from "./secondary-market";

export function getMarketI18n(market: SecondaryMarketCode): ReturnType<typeof getI18n> {
  const i18n = getI18n();
  return { ...i18n, t: scopeMarketT(i18n.t, i18n.messages, market) };
}
