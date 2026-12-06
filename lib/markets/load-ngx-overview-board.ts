// Chargement serveur de la vue d'ensemble d'une place secondaire (base uniquement, rien n'est inventé).

import { getMarketSummarySnapshot } from "@/lib/api/market-summary-snapshot";
import type { TFunc } from "@/lib/i18n/create-i18n";
import { loadNgxOverview, loadNgxOverviewFresh } from "@/lib/markets/ngx-browse";
import {
  kpisFromBoardRows,
  orderNgxIndices,
  toNgxBoardRows,
  type NgxOverviewBoardPayload,
} from "@/lib/markets/ngx-overview-board";
import { loadNgxScreener } from "@/lib/markets/ngx-screener";
import { MARKET_REGISTRY, isAuxiliaryIndexCode } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

/**
 * Vue d'ensemble et notes viennent du cache serveur NGX (10 min, invalidé après
 * chaque ingestion). `fresh: true` relit la base sans cache, juste après une ingestion.
 */
export async function loadNgxOverviewBoard(
  t: TFunc,
  opts: { fresh?: boolean; market?: SecondaryMarketCode } = {}
): Promise<NgxOverviewBoardPayload> {
  const fresh = opts.fresh === true;
  const market = opts.market ?? "NGX";
  const [overview, screener, summary] = await Promise.all([
    (fresh ? loadNgxOverviewFresh(market) : loadNgxOverview(market)).catch(() => null),
    loadNgxScreener({ withSparks: true, fresh, market }).catch(() => null),
    getMarketSummarySnapshot(market).catch(() => null),
  ]);
  const shares = overview?.shares ?? [];
  const rows = toNgxBoardRows(shares, screener, t);
  const indices = orderNgxIndices(
    [...(summary?.headlineIndices ?? []), ...(summary?.otherIndices ?? [])].filter(
      (row) => !isAuxiliaryIndexCode(row.code),
    ),
    MARKET_REGISTRY[market].indices.headlineCode,
  );
  return {
    market,
    etfs: (overview?.etfs ?? []).map((row) => ({
      ticker: row.ticker,
      name: row.name,
      close: row.close,
      changePercent: row.changePercent,
      fcfa: row.indicativeFcfa,
      sessionDate: row.sessionDate,
    })),
    rows,
    sessionDate: overview?.sessionDate ?? null,
    kpis: kpisFromBoardRows(rows),
    indices,
    sourceLabel: shares[0]?.sourceLabel ?? null,
  };
}
