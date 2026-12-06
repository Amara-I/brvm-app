// Charge les clôtures annuelles des pairs NGX (cache chart_series, sinon
// dernière séance canonique de chaque année dans price_history), puis assemble
// le jeu « Projection / Comparaison ». Lecture seule, aucun chiffre inventé.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { actionsByTicker } from "@/lib/corporate-actions/load";
import type { AdjustmentAction } from "@/lib/corporate-actions/types";
import {
  buildNgxComparisonDataset,
  selectNgxSectorPeers,
  yearlyClosesFromChartMeta,
  yearlyClosesFromRawMap,
  type NgxComparisonDataset,
  type NgxPeerRow,
} from "@/lib/ngx/comparison";
import type { CompanyInput } from "@/lib/ngx/sheet-model";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

function numClose(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Clôtures de fin d’année (dernière séance connue de l’année), ajustées des
 * opérations sur titres quand le cache n’est pas déjà à jour.
 */
export async function loadNgxYearlyCloses(
  tickers: readonly string[],
  market: SecondaryMarketCode = "NGX",
): Promise<Record<string, Record<number, number>>> {
  const unique = [...new Set(tickers.map((t) => t.toUpperCase()).filter(Boolean))];
  const out: Record<string, Record<number, number>> = {};
  if (unique.length === 0) return out;

  const [rows, actions] = await Promise.all([
    prisma.chartSeries.findMany({
      where: { kind: "COMPANY", exchange: market, rangeKey: "1A", symbol: { in: unique } },
      select: { symbol: true, meta: true },
    }),
    actionsByTicker(market).catch(() => new Map<string, AdjustmentAction[]>()),
  ]);

  const found = new Set<string>();
  for (const row of rows) {
    const symbol = row.symbol.toUpperCase();
    const yearly = yearlyClosesFromChartMeta(row.meta, actions.get(symbol) ?? []);
    if (Object.keys(yearly).length === 0) continue;
    found.add(symbol);
    out[symbol] = yearly;
  }

  const missing = unique.filter((ticker) => !found.has(ticker));
  if (missing.length === 0) return out;

  const companies = await prisma.company.findMany({
    where: { exchange: market, ticker: { in: missing } },
    select: { id: true, ticker: true },
  });
  if (companies.length === 0) return out;

  const ids = companies.map((c) => c.id);
  const yearEnds = await prisma
    .$queryRaw<Array<{ company_id: string; y: number; close: unknown }>>`
      SELECT DISTINCT ON (company_id, EXTRACT(YEAR FROM date))
        company_id, EXTRACT(YEAR FROM date)::int AS y, close_price AS close
      FROM price_history
      WHERE company_id IN (${Prisma.join(ids)}) AND is_canonical AND close_price > 0
      ORDER BY company_id, EXTRACT(YEAR FROM date), date DESC`
    .catch(() => [] as Array<{ company_id: string; y: number; close: unknown }>);

  const tickerOf = new Map(companies.map((c) => [c.id, c.ticker.toUpperCase()]));
  const raw: Record<string, Record<string, number>> = {};
  for (const row of yearEnds) {
    const ticker = tickerOf.get(row.company_id);
    const close = numClose(row.close);
    if (!ticker || close == null || !Number.isInteger(Number(row.y))) continue;
    raw[ticker] = raw[ticker] ?? {};
    raw[ticker]![String(row.y)] = close;
  }
  for (const ticker of missing) {
    out[ticker] = yearlyClosesFromRawMap(raw[ticker] ?? {}, actions.get(ticker) ?? []);
  }
  return out;
}

export async function loadNgxComparisonDataset(args: {
  market?: SecondaryMarketCode;
  company: CompanyInput;
  universeMetrics: readonly NgxPeerRow[];
  /** Clôtures annuelles déjà calculées sur la série présentée de la fiche (prioritaires). */
  ownYearPrices: Record<number, number>;
}): Promise<NgxComparisonDataset> {
  const sectorPeers = selectNgxSectorPeers(args.universeMetrics, args.company.ticker);
  const tickers = [args.company.ticker, ...sectorPeers.map((peer) => peer.c.ticker)];
  const yearPricesByTicker = await loadNgxYearlyCloses(tickers, args.market ?? "NGX");
  yearPricesByTicker[args.company.ticker] = args.ownYearPrices;
  return buildNgxComparisonDataset({
    company: args.company,
    universeMetrics: args.universeMetrics,
    yearPricesByTicker,
  });
}
