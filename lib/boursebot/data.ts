// Branchement des outils de BourseBot sur les chargeurs existants du site.
// Imports dynamiques : la route ne charge que ce dont l'outil appelé a besoin.
import type { LiveMarketCode } from "@/lib/markets/registry";
import { isSecondaryMarketCode, type SecondaryMarketCode } from "@/lib/markets/secondary-market";
import type { Viewer } from "@/lib/entitlements/viewer";
import type { Locale } from "@/lib/i18n/config";
import type { SiteSearchDocument } from "@/lib/search/types";
import type { BourseBotDeps, DividendEventRow, LexiconHit, MarketOverviewRaw, NewsRow } from "./tools";
import type { Exchange, ScreenRow, ScreenUniverse, SignalLabel } from "./screen";
import type { ValuationSource } from "./valuation";

const YEAR_MS = 365 * 24 * 3600 * 1000;

function finiteOrNull(value: unknown): number | null {
  if (value == null || value === "" || value === "N/D") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Performance sur 1 an d'une série de clôtures (null si l'historique ne couvre pas l'année). */
export function perfOneYear(closes: ReadonlyArray<{ time: string; value: number }> | undefined): number | null {
  if (!closes || closes.length < 2) return null;
  const last = closes[closes.length - 1]!;
  const target = Date.parse(`${last.time.slice(0, 10)}T00:00:00Z`) - YEAR_MS;
  if (!Number.isFinite(target)) return null;
  let start: { time: string; value: number } | null = null;
  for (const point of closes) {
    const t = Date.parse(`${point.time.slice(0, 10)}T00:00:00Z`);
    if (t <= target && point.value > 0) start = point;
    if (t > target) break;
  }
  // Tolérance : le premier point doit tomber à moins de 15 jours de la date visée.
  if (!start || target - Date.parse(`${start.time.slice(0, 10)}T00:00:00Z`) > 15 * 24 * 3600 * 1000) return null;
  return last.value > 0 ? ((last.value - start.value) / start.value) * 100 : null;
}

async function brvmUniverse(): Promise<ScreenUniverse> {
  const [{ getCompaniesFullDataset }, spark, { allCompaniesWithMetrics }, { dataSourceLabel }] = await Promise.all([
    import("@/lib/api/companies-full-dataset"),
    import("@/lib/api/market-spark-series"),
    import("@/lib/calc/market-summary-stats"),
    import("@/lib/api/data-source-label"),
  ]);
  const [dataset, closes, dayChanges] = await Promise.all([
    getCompaniesFullDataset(),
    spark.getMarketSparkSeriesByTicker().catch(() => ({}) as Record<string, Array<{ time: string; value: number }>>),
    spark.getMarketDayChangeByTicker().catch(() => ({}) as Record<string, number | null>),
  ]);
  let asOf: string | null = null;
  const rows: ScreenRow[] = allCompaniesWithMetrics(dataset, closes).map(({ co, metrics }) => {
    const series = closes[co.ticker];
    const lastClose = series && series.length > 0 ? series[series.length - 1]! : null;
    const sessionDate = (lastClose?.time ?? co.priceAsOf ?? null)?.slice(0, 10) ?? null;
    if (sessionDate && (!asOf || sessionDate > asOf)) asOf = sessionDate;
    const price = metrics.currentPrice > 0 ? metrics.currentPrice : null;
    return {
      ticker: co.ticker,
      name: co.name,
      exchange: "BRVM",
      sector: co.sector || null,
      country: co.country || null,
      price,
      dayChangePercent: finiteOrNull(dayChanges[co.ticker]),
      perf1yPercent: perfOneYear(series),
      perf5yPercent: finiteOrNull(metrics.perf5Percent),
      perf3mPercent: null,
      marketCapBn: co.mktcap > 0 ? co.mktcap : null,
      yieldPercent: price != null ? finiteOrNull(metrics.dividendYieldPercent) : null,
      per: co.per > 0 ? co.per : null,
      pbr: co.pbRatio != null && co.pbRatio > 0 ? co.pbRatio : null,
      roePercent: co.roe,
      score: Number.isFinite(metrics.score) ? metrics.score : null,
      signal: (metrics.signal?.label as SignalLabel | undefined) ?? null,
      signalConfidence: metrics.confidence ?? null,
      signalStage: metrics.signalStage ?? null,
      horizons: metrics.horizonScores ?? null,
      policies: null,
      hasFundamentals: co.per > 0 || co.roe != null || co.netMargin != null,
      sessionDate,
      source: co.dataSource ? dataSourceLabel(co.dataSource) : null,
    };
  });
  return { exchange: "BRVM", rows, asOf };
}

/** Univers d'une place secondaire (NGX, GSE) : mêmes chargeurs, paramétrés par la place. */
async function secondaryUniverse(market: SecondaryMarketCode): Promise<ScreenUniverse> {
  const [{ loadNgxScreener }, { loadNgxOverview }] = await Promise.all([
    import("@/lib/markets/ngx-screener"),
    import("@/lib/markets/ngx-browse"),
  ]);
  const [screener, overview] = await Promise.all([loadNgxScreener({ market }), loadNgxOverview(market).catch(() => null)]);
  const shares = new Map((overview?.shares ?? []).map((s) => [s.ticker, s] as const));
  const rows: ScreenRow[] = screener.rows.map((r) => {
    const share = shares.get(r.ticker);
    return {
      ticker: r.ticker,
      name: r.name,
      exchange: market,
      sector: r.sectorName || null,
      country: null,
      price: r.close ?? share?.close ?? null,
      dayChangePercent: share?.changePercent ?? null,
      perf1yPercent: r.return1yPercent,
      perf5yPercent: null,
      perf3mPercent: r.return3mPercent,
      marketCapBn: r.marketCapBn,
      yieldPercent: r.yieldPercent,
      per: r.per,
      pbr: r.pbr,
      roePercent: r.roePercent,
      score: r.overall,
      signal: (r.technical?.signal.label as SignalLabel | undefined) ?? null,
      signalConfidence: r.technical?.confidence ?? null,
      signalStage: r.technical?.stage ?? null,
      horizons: null,
      policies: r.policies,
      hasFundamentals: r.hasFundamentals,
      sessionDate: share?.sessionDate ?? overview?.sessionDate ?? null,
      source: share?.sourceLabel ?? null,
    };
  });
  return { exchange: market, rows, asOf: overview?.sessionDate ?? screener.asOf ?? null };
}

/** Un chargeur par place live : ajouter une place au registre impose d'en fournir un. */
const UNIVERSE_LOADERS: Record<LiveMarketCode, () => Promise<ScreenUniverse>> = {
  BRVM: brvmUniverse,
  NGX: () => secondaryUniverse("NGX"),
  GSE: () => secondaryUniverse("GSE"),
};

async function screenUniverse(exchange: Exchange): Promise<ScreenUniverse> {
  return UNIVERSE_LOADERS[exchange]();
}

async function loadValuation(ticker: string, exchange: Exchange): Promise<ValuationSource | null> {
  if (isSecondaryMarketCode(exchange)) {
    const { loadNgxSheet } = await import("@/lib/markets/ngx-sheet");
    const data = await loadNgxSheet(ticker, exchange);
    if (!data) return null;
    return {
      ticker: data.page.ticker,
      name: data.page.name,
      exchange,
      price: data.model.header.close,
      sessionDate: data.model.header.sessionDate,
      analysis: data.fundamental,
    };
  }
  const [{ getCompanySheetPayload }, { analysisFromSheet }] = await Promise.all([
    import("@/lib/api/company-sheet-dataset"),
    import("@/lib/fundamental/brvm-analysis"),
  ]);
  const payload = await getCompanySheetPayload(ticker);
  if (!payload) return null;
  const last = payload.series[payload.series.length - 1];
  const close = last && last.value > 0 ? last.value : payload.metrics.currentPrice > 0 ? payload.metrics.currentPrice : null;
  const sessionDate = payload.sessionDate ?? last?.time?.slice(0, 10) ?? null;
  const today = sessionDate && /^\d{4}-\d{2}-\d{2}/.test(sessionDate) ? sessionDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const analysis = analysisFromSheet(
    {
      company: payload.company,
      peers: payload.peers,
      incomeStatement: payload.incomeStatement,
      dividendSchedule: payload.dividendSchedule,
      outlook: payload.outlook,
      series: payload.series,
      ratioHistory: payload.ratioHistory,
      description: payload.description,
      isin: payload.isin,
      listedSince: payload.listedSince,
      profileMeta: payload.profileMeta,
      sessionDate,
      splitAdjusted: payload.splitMarkers.length > 0,
    },
    close,
    today
  );
  return { ticker: payload.company.ticker, name: payload.company.name, exchange: "BRVM", price: close, sessionDate, analysis };
}

async function marketOverview(exchange: LiveMarketCode): Promise<MarketOverviewRaw> {
  const [{ loadRecentIndexLevels }, { prisma }] = await Promise.all([
    import("@/lib/api/market-summary-snapshot"),
    import("@/lib/prisma"),
  ]);
  const [indices, companies, capitalisationBn] = await Promise.all([
    loadRecentIndexLevels(exchange).catch(() => []),
    prisma.company
      .findMany({ where: { exchange, isActive: true }, select: { sectorId: true } })
      .catch(() => null),
    (async () => {
      if (isSecondaryMarketCode(exchange)) {
        const { loadNgxListedCompanies } = await import("@/lib/markets/ngx-listed-companies");
        return (await loadNgxListedCompanies(exchange)).totalCapBn;
      }
      const { getCompaniesFullDataset } = await import("@/lib/api/companies-full-dataset");
      const dataset = await getCompaniesFullDataset();
      const total = dataset.companies.reduce((sum, c) => sum + (c.mktcap || 0), 0);
      return total > 0 ? total : null;
    })().catch(() => null),
  ]);
  const { isHeadlineIndexForExchange } = await import("@/lib/markets/index-catalog");
  const ordered = [
    ...indices.filter((i) => isHeadlineIndexForExchange(i.code, exchange)),
    ...indices.filter((i) => !isHeadlineIndexForExchange(i.code, exchange)),
  ];
  return {
    indices: ordered,
    companiesCount: companies ? companies.length : null,
    sectorsCount: companies ? new Set(companies.map((c) => c.sectorId)).size : null,
    capitalisationBn,
  };
}

async function latestNews(opts: { ticker?: string; exchange?: LiveMarketCode; limit: number }): Promise<NewsRow[]> {
  const [{ prisma }, { marketNewsWhere }] = await Promise.all([
    import("@/lib/prisma"),
    import("@/lib/api/market-news-scope"),
  ]);
  const rows = await prisma.newsArticle.findMany({
    where: marketNewsWhere(opts.exchange, opts.ticker),
    include: { company: { select: { ticker: true } } },
    orderBy: { publishedAt: "desc" },
    take: opts.limit,
  });
  return rows.map((a) => ({
    title: a.title,
    url: a.url,
    sourceName: a.sourceName,
    publishedAt: a.publishedAt.toISOString(),
    ticker: a.company?.ticker ?? null,
  }));
}

async function dividendEvents(exchange: LiveMarketCode, viewer: Viewer): Promise<DividendEventRow[]> {
  const { presentDividendCalendar, presentNgxDividends } = await import("@/lib/entitlements/present");
  if (isSecondaryMarketCode(exchange)) {
    const { loadNgxDividends } = await import("@/lib/markets/ngx-dividends");
    const data = presentNgxDividends(await loadNgxDividends(exchange), viewer);
    return data.rows.map((r) => ({
      ticker: r.ticker,
      name: r.name,
      year: r.year,
      amount: r.amount,
      yieldPercent: r.yieldPercent,
      exDate: r.exDate,
      paymentDate: r.paymentDate,
      source: r.source,
    }));
  }
  const { getDividendCalendarDataset } = await import("@/lib/api/dividend-calendar");
  const data = presentDividendCalendar(await getDividendCalendarDataset(), viewer);
  return data.events.map((e) => ({
    ticker: e.ticker,
    name: e.name,
    year: e.year,
    amount: e.amount,
    yieldPercent: e.yieldPercent,
    exDate: e.exDate,
    paymentDate: e.paymentDate,
    source: e.source,
  }));
}

export async function loadLexiconDeps() {
  const [{ rankEducationSearch }, { localizeTerm }] = await Promise.all([
    import("@/lib/education/search"),
    import("@/lib/education/localize"),
  ]);
  return (query: string, locale: Locale): LexiconHit[] =>
    rankEducationSearch(query)
      .slice(0, 3)
      .map((hit) => {
        const term = localizeTerm(hit, locale);
        return { title: term.title, definition: term.definition, href: `/education/${hit.themeSlug}/${hit.slug}` };
      });
}

/** Dépendances réelles (base + caches serveur existants). */
export async function createDefaultBourseBotDeps(): Promise<BourseBotDeps> {
  const [{ searchSite }, lexicon] = await Promise.all([import("@/lib/search/match"), loadLexiconDeps()]);
  // Une requête de chat peut appeler plusieurs outils sur la même place : univers calculé une seule fois.
  const universes = new Map<Exchange, Promise<ScreenUniverse>>();
  return {
    async searchCatalog() {
      const { getSiteSearchCatalog } = await import("@/lib/search/catalog");
      return getSiteSearchCatalog();
    },
    searchSite(documents: SiteSearchDocument[], query: string) {
      return searchSite(documents, query).flatMap((group) => group.items);
    },
    async loadBrvmSheet(ticker) {
      const { getCompanySheetPayload } = await import("@/lib/api/company-sheet-dataset");
      return getCompanySheetPayload(ticker);
    },
    async loadNgxSheet(ticker, market = "NGX") {
      const { loadNgxSheet } = await import("@/lib/markets/ngx-sheet");
      return loadNgxSheet(ticker, market);
    },
    marketOverview,
    latestNews,
    dividendEvents,
    lexicon,
    screenUniverse(exchange) {
      let pending = universes.get(exchange);
      if (!pending) {
        pending = screenUniverse(exchange);
        pending.catch(() => universes.delete(exchange));
        universes.set(exchange, pending);
      }
      return pending;
    },
    loadValuation,
  };
}
