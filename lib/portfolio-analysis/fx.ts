import type { ListingCurrency } from "@/lib/markets/listing-scope";
import { XOF_PER_EUR, indicativeFcfa } from "@/lib/markets/fx";

/** Même formule que `indicativeFcfa`, sans l'arrondi entier de la colonne « Cours FCFA ». */
export function ngnToFcfaExact(ngn: number, ngnPerEur: number): number | null {
  if (!(ngnPerEur > 0) || !Number.isFinite(ngn)) return null;
  const fcfa = (ngn * XOF_PER_EUR) / ngnPerEur;
  return Number.isFinite(fcfa) ? fcfa : null;
}

/** Affichage : identique à la colonne « Cours FCFA » (arrondi à l'entier). */
export function ngnToFcfaDisplay(ngn: number, ngnPerEur: number): number | null {
  return indicativeFcfa(ngn, ngnPerEur);
}

/** Alias lisible : la formule est la même pour toute devise cotée contre l'euro (NGN, GHS). */
export const eurCrossToFcfaExact = ngnToFcfaExact;
export const eurCrossToFcfaDisplay = ngnToFcfaDisplay;

/**
 * Montant en devise de place → FCFA (exact). `perEur` = unités de CETTE devise pour 1 EUR
 * (NGN par EUR pour un titre NGX, GHS par EUR pour un titre GSE) ; ignoré pour le FCFA.
 */
export function amountToFcfa(
  amount: number,
  currency: ListingCurrency,
  perEur: number | null
): number | null {
  if (!Number.isFinite(amount)) return null;
  if (currency === "XOF") return amount;
  if (perEur == null) return null;
  return eurCrossToFcfaExact(amount, perEur);
}
