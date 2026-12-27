// Données du graphe d'une place secondaire (NGX, GSE…) : cours des sociétés (clôtures
// canoniques ajustées des splits) et niveaux des indices de la place, lecture seule.

import { prisma } from "@/lib/prisma";
import { loadLatestCanonicalIndexValues } from "@/lib/db/latest-canonical";
import { presentCompanyCloses } from "@/lib/corporate-actions/present-series";
import type { ChartClosePoint } from "@/lib/charts/indicators";
import { buildNgxChartPayload, type NgxChartPayloadQuery } from "@/lib/charts/ngx-chart-payload";
import type { ChartUniverseItem } from "@/components/charts/ChartWorkbench";
import { parseNgxProfileMeta } from "@/lib/ngx/fundamentals";
import { MARKET_REGISTRY, isAuxiliaryIndexCode } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

const INDEX_COLOR = "#D4A843";
/** Un indice dont le dernier niveau a plus de 120 jours d'écart avec le plus récent est écarté de la comparaison. */
const STALE_INDEX_DAYS = 120;

export async function loadNgxChartPayload(
  rawSymbol: string,
  query: NgxChartPayloadQuery,
  market: SecondaryMarketCode = "NGX",
) {
  const symbol = rawSymbol.toUpperCase();

  const company = await prisma.company.findFirst({
    where: { ticker: symbol, exchange: market, isActive: true },
    select: {
      id: true,
      ticker: true,
      name: true,
      color: true,
      profileMeta: true,
      sector: { select: { name: true } },
    },
  });

  if (company) {
    const prices = await prisma.priceHistory.findMany({
      where: { companyId: company.id, isCanonical: true },
      orderBy: { date: "asc" },
      select: { date: true, closePrice: true, volume: true, source: true },
    });
    const raw: ChartClosePoint[] = prices
      .map((row) => ({
        time: row.date.toISOString().slice(0, 10),
        value: Number(row.closePrice),
        volume: row.volume != null ? Number(row.volume) : null,
      }))
      .filter((point) => point.value > 0);
    const presented = await presentCompanyCloses(prisma, company.id, company.ticker, raw, market);
    return buildNgxChartPayload(
      {
        kind: "company",
        symbol: company.ticker,
        name: company.name,
        color: company.color || INDEX_COLOR,
        sector: company.sector.name,
        series: presented.points,
        actions: presented.actions,
        source: prices[prices.length - 1]?.source ?? null,
        sources: [...new Set(prices.map((row) => row.source))],
        sharesOutstanding: parseNgxProfileMeta(company.profileMeta).sharesOutstanding?.value ?? null,
        market,
      },
      query
    );
  }

  const index = await prisma.marketIndex.findUnique({ where: { code: symbol } });
  if (!index || index.exchange !== market || isAuxiliaryIndexCode(index.code)) return null;
  const values = await prisma.marketIndexValue.findMany({
    where: { marketIndexId: index.id, isCanonical: true },
    orderBy: { date: "asc" },
    select: { date: true, value: true, source: true },
  });
  const series: ChartClosePoint[] = values
    .map((row) => ({ time: row.date.toISOString().slice(0, 10), value: Number(row.value), volume: null }))
    .filter((point) => point.value > 0);
  return buildNgxChartPayload(
    {
      kind: "index",
      symbol: index.code,
      name: index.name,
      color: INDEX_COLOR,
      sector: MARKET_REGISTRY[market].label,
      series,
      actions: [],
      source: values[values.length - 1]?.source ?? null,
      sources: [...new Set(values.map((row) => row.source))],
      sharesOutstanding: null,
      market,
    },
    query
  );
}

/**
 * Univers de comparaison d'une place : indices d'abord (indice phare en tête), puis les titres cotés.
 * Les indices dont les niveaux ne sont plus publiés sont écartés.
 */
export async function loadNgxChartUniverse(market: SecondaryMarketCode = "NGX"): Promise<ChartUniverseItem[]> {
  const def = MARKET_REGISTRY[market];
  const headline = def.indices.headlineCode;
  const flag = def.flag;
  const [indexRows, companies] = await Promise.all([
    prisma.marketIndex.findMany({
      where: { exchange: market },
      select: { id: true, code: true, name: true },
    }),
    prisma.company.findMany({
      where: { exchange: market, isActive: true },
      select: { ticker: true, name: true, color: true, sector: { select: { name: true } } },
      orderBy: { ticker: "asc" },
    }),
  ]);

  // Dernière date canonique par PostgreSQL (LATERAL … LIMIT 1) : un `take` imbriqué
  // Prisma rapatriait tout l'historique de chaque indice.
  const lastById = await loadLatestCanonicalIndexValues(
    prisma,
    indexRows.map((row) => row.id)
  );
  const indices = indexRows.filter((row) => !isAuxiliaryIndexCode(row.code)).map((row) => ({
    code: row.code,
    name: row.name,
    values: (lastById.get(row.id) ?? []).map((v) => ({ date: v.date })),
  }));

  const newest = indices.reduce((max, row) => {
    const d = row.values[0]?.date.getTime() ?? 0;
    return d > max ? d : max;
  }, 0);
  const live = indices
    .filter((row) => {
      const d = row.values[0]?.date.getTime();
      return d != null && newest - d <= STALE_INDEX_DAYS * 86_400_000;
    })
    .sort((a, b) => {
      if (a.code === headline) return -1;
      if (b.code === headline) return 1;
      return a.code.localeCompare(b.code);
    });

  return [
    ...live.map(
      (row): ChartUniverseItem => ({
        ticker: row.code,
        name: row.name,
        color: INDEX_COLOR,
        sector: def.label,
        countryFlag: flag,
        kind: "index",
      })
    ),
    ...companies.map(
      (row): ChartUniverseItem => ({
        ticker: row.ticker,
        name: row.name,
        color: row.color || INDEX_COLOR,
        sector: row.sector.name,
        countryFlag: flag,
        kind: "company",
      })
    ),
  ];
}
