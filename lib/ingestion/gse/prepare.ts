// Préparation d'une séance GSE sans base ni écriture (partagée par le cron
// `run-gse-ingest.ts` et le dry-run `scripts/gse/dry-run-session.ts`).

import { isIndexLevelInstrument } from "@/lib/markets/instrument-type";
import { nextLiquidityMeta, readLiquidityMeta, withLiquidityMeta, type LiquidityMeta } from "../liquidity-meta";
import { GSE_DAILY_INGEST_ROWS, GSE_SUMMARY_INGEST_ROWS, loadGseTradingData, type GseTradingData } from "./load";
import { gseIndexPrints, type GseIndexPrint } from "./market-summary";
import { buildGseSessionQuotes, type BuildGseQuotesResult, type GseSessionQuote } from "./session-quotes";

/** Lignes lues en séance : une séance complète (42 titres) + le début de la précédente. */
export const GSE_INTRADAY_ROWS = 60;

export type GseIngestMode = "daily" | "intraday";

/** Plans de mise à jour de `profileMeta.liquidity` (purs ; seuls les titres qui changent). */
export function planGseLiquidityUpdates(
  companies: ReadonlyArray<{ id: string; ticker: string; profileMeta: unknown }>,
  quotes: readonly GseSessionQuote[],
): Array<{ id: string; ticker: string; liquidity: LiquidityMeta; profileMeta: Record<string, unknown> }> {
  const byTicker = new Map<string, GseSessionQuote[]>();
  for (const q of quotes) byTicker.set(q.ticker, [...(byTicker.get(q.ticker) ?? []), q]);
  const out: Array<{ id: string; ticker: string; liquidity: LiquidityMeta; profileMeta: Record<string, unknown> }> = [];
  for (const co of companies) {
    const obs = byTicker.get(co.ticker);
    if (!obs?.length) continue;
    const next = nextLiquidityMeta(
      readLiquidityMeta(co.profileMeta),
      obs.map((q) => ({ date: q.date, noTrade: q.noTrade, suspended: q.suspended })),
    );
    if (!next) continue;
    out.push({ id: co.id, ticker: co.ticker, liquidity: next, profileMeta: withLiquidityMeta(co.profileMeta, next) });
  }
  return out;
}

/** Instruments « niveau indice » (ETF GLD) et leur dernier cours, pour les écrans d'indices (phase 2). */
export function gseIndexLevelQuotes(
  companies: ReadonlyArray<{ ticker: string; profileMeta: unknown }>,
  quotes: readonly GseSessionQuote[],
): GseSessionQuote[] {
  const etfs = new Set(companies.filter((c) => isIndexLevelInstrument(c.profileMeta)).map((c) => c.ticker));
  const latest = new Map<string, GseSessionQuote>();
  for (const q of quotes) {
    if (!etfs.has(q.ticker)) continue;
    const cur = latest.get(q.ticker);
    if (!cur || q.date > cur.date) latest.set(q.ticker, q);
  }
  return [...latest.values()];
}

/** Lecture + préparation, sans écriture (dry-run et ingestion partagent ce chemin). */
export async function prepareGseSession(
  opts: { mode?: GseIngestMode; now?: Date; dailyRows?: number } = {},
): Promise<{ data: GseTradingData; built: BuildGseQuotesResult; prints: GseIndexPrint[] }> {
  const mode = opts.mode ?? "daily";
  // En séance : une seule séance (la plus récente), ~60 lignes.
  const data = await loadGseTradingData({
    dailyRows: opts.dailyRows ?? (mode === "daily" ? GSE_DAILY_INGEST_ROWS : GSE_INTRADAY_ROWS),
    summaryRows: mode === "daily" ? GSE_SUMMARY_INGEST_ROWS : 0,
  });
  const built = buildGseSessionQuotes(data.daily, {
    requestedRows: data.dailyRequested,
    receivedRows: data.dailyReceived,
    now: opts.now ?? new Date(),
    maxSessions: mode === "daily" ? undefined : 1,
  });
  return { data, built, prints: gseIndexPrints(data.summary) };
}

