// Affichage propre à chaque place secondaire (audit N/D GSE, phase 6.1).
//
// Capitalisation de l'onglet Analyse Graphique : le libellé « Md ₦ » était écrit en dur pour
//    toutes les places secondaires → une fiche GSE affichait « 11,1 Md ₦ ». La NGX garde son
//    libellé historique ; les autres places lisent le symbole de leur devise dans le registre.
import { MARKET_REGISTRY, type LiveMarketCode } from "@/lib/markets/registry";

type Translate = (key: any, vars?: any) => string;

/** Capitalisation en milliards dans la devise de la place (places secondaires). */
export function secondaryMarketCapText(
  market: LiveMarketCode,
  value: string,
  t: Translate,
): string {
  if (market === "NGX" || market === "BRVM") return t("charts.metrics.mktCapValueNgn", { value });
  return t("charts.metrics.mktCapValueCcy", { value, symbol: MARKET_REGISTRY[market].currency.symbol });
}
