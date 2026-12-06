// Drapeaux de liquidité affichés (pur, sûr côté client) : suspension et
// séances sans échange publiées par la place (GSE, `profileMeta.liquidity`
// et `profileMeta.listingStatus`). Absent = non publié (NGX, BRVM) : rien n'est affiché.

import { readLiquidityMeta } from "@/lib/ingestion/liquidity-meta";

export interface ListingLiquidity {
  /** Cotation suspendue (liste officielle ou dernière séance). */
  suspended: boolean;
  /** Dernière séance sans échange : le cours affiché est reporté. */
  noTradeLastSession: boolean;
  /** Séances consécutives sans échange. */
  noTradeStreak: number;
  /** Dernier jour avec au moins un échange, si connu. */
  lastTradeDate: string | null;
}

export type ListingLiquidityFlag = "suspended" | "noTrade";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function listingLiquidityOf(profileMeta: unknown): ListingLiquidity | null {
  const meta = readLiquidityMeta(profileMeta);
  const statusSuspended = record(profileMeta).listingStatus === "SUSPENDED";
  if (!meta && !statusSuspended) return null;
  return {
    suspended: statusSuspended || meta?.suspended === true,
    noTradeLastSession: meta?.noTradeLastSession === true,
    noTradeStreak: meta?.noTradeStreak ?? 0,
    lastTradeDate: meta?.lastTradeDate ?? null,
  };
}

/** Drapeau à afficher à côté du cours (suspension prioritaire), ou null. */
export function listingLiquidityFlag(liquidity: ListingLiquidity | null | undefined): ListingLiquidityFlag | null {
  if (!liquidity) return null;
  if (liquidity.suspended) return "suspended";
  if (liquidity.noTradeLastSession) return "noTrade";
  return null;
}
