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

// Volume 0 : à la GSE, la table officielle écrit 0 quand un titre n'a pas été échangé
//    (aucune ligne à volume NULL en base). « 0 » est donc une donnée connue, pas un N/D.

/** true si un volume 0 signifie « séance sans échange » (donnée connue) et non « volume inconnu ». */
export function zeroVolumeIsKnown(market: string | null | undefined): boolean {
  return market === "GSE";
}

/** Texte du volume d'une séance : « 0 » si 0 est connu, sinon N/D quand le volume est nul ou absent. */
export function volumeText(
  market: string | null | undefined,
  volume: number | null | undefined,
  formatNumber: (v: number) => string,
  nd: string,
): string {
  if (volume != null && volume > 0) return formatNumber(volume);
  if (volume === 0 && zeroVolumeIsKnown(market)) return formatNumber(0);
  return nd;
}
