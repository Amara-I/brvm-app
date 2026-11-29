// Branchement des outils de BourseBot sur les chargeurs existants du site.
// Imports dynamiques : la route ne charge que ce dont l'outil appelé a besoin.
import type { Viewer } from "@/lib/entitlements/viewer";
import type { Locale } from "@/lib/i18n/config";
import type { SiteSearchDocument } from "@/lib/search/types";
import type { BourseBotDeps, DividendEventRow, LexiconHit, MarketOverviewRaw, NewsRow } from "./tools";

async function marketOverview(exchange: "BRVM" | "NGX"): Promise<MarketOverviewRaw> {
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
      if (exchange === "NGX") {
        const { loadNgxListedCompanies } = await import("@/lib/markets/ngx-listed-companies");
        return (await loadNgxListedCompanies()).totalCapBn;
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

async function latestNews(opts: { ticker?: string; exchange?: "BRVM" | "NGX"; limit: number }): Promise<NewsRow[]> {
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

async function dividendEvents(exchange: "BRVM" | "NGX", viewer: Viewer): Promise<DividendEventRow[]> {
  const { presentDividendCalendar, presentNgxDividends } = await import("@/lib/entitlements/present");
  if (exchange === "NGX") {
    const { loadNgxDividends } = await import("@/lib/markets/ngx-dividends");
    const data = presentNgxDividends(await loadNgxDividends(), viewer);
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
    async loadNgxSheet(ticker) {
      const { loadNgxSheet } = await import("@/lib/markets/ngx-sheet");
      return loadNgxSheet(ticker);
    },
    marketOverview,
    latestNews,
    dividendEvents,
    lexicon,
  };
}
