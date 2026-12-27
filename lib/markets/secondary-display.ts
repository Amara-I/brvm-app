// Affichage propre à chaque place secondaire (audit N/D GSE, phase 6.1).
//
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
