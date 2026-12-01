// Points d'entrée de données GSE au format du registre (`MarketDataHooks`).
// Phase 1.1 : cours de clôture (VWAP) de la dernière séance, en lecture seule.
// La phase 1.2 les persistera depuis le cron existant (`/api/cron/ingest`,
// flag `INGESTION_ENABLE_GSE`, collier GSE) ; rien n'est branché ici.

import type { MarketDailyQuote, MarketDataHooks } from "@/lib/markets/registry";
import { loadGseDailyRows } from "./load";
import { latestGseSession, type GseDailyRow } from "./official-list";

/** Ligne de la table 39 → cotation du registre (clôture = VWAP officiel). */
export function gseRowToDailyQuote(row: GseDailyRow): MarketDailyQuote | null {
  if (row.closeVwap == null || row.closeVwap <= 0) return null;
  const prev = row.prevCloseVwap;
  return {
    ticker: row.ticker,
    date: row.date,
    close: row.closeVwap,
    open: row.open,
    volume: row.volume,
    changePercent: prev && prev > 0 ? Math.round(((row.closeVwap - prev) / prev) * 10_000) / 100 : null,
  };
}

export const gseDataHooks: MarketDataHooks = {
  market: "GSE",
  async fetchDailyQuotes(date?: string) {
    const { rows } = await loadGseDailyRows();
    const pick = date ? rows.filter((r) => r.date === date) : latestGseSession(rows).rows;
    return pick.map(gseRowToDailyQuote).filter((q): q is MarketDailyQuote => q != null);
  },
};
