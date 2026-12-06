// Page "Marché" — liste positions + analyses ; Projection/Comparaison → fiches sociétés.
import { getCompaniesFullDataset } from "@/lib/api/companies-full-dataset";
import { getMarketSummarySnapshot } from "@/lib/api/market-summary-snapshot";
import {
  getMarketSparkSeriesByTicker,
  getMarketDayChangeByTicker,
} from "@/lib/api/market-spark-series";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import MarketBoardClient from "@/components/marche/MarketBoardClient";
import { getPreferredPortfolioType } from "@/lib/auth/preferred-portfolio-type";
import { getViewer, presentCompaniesFullDataset } from "@/lib/entitlements";
import { getI18n } from "@/lib/i18n/get-i18n";
import { getWatchedTickersForCurrentUser } from "@/lib/watchlist/load-watched-tickers";
import { getBrvmValuationLite } from "@/lib/valuation/brvm-universe";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  const { t } = getI18n();
  return {
    title: t("market.metaTitle"),
    description: t("market.metaDescription"),
  };
}

export default async function MarchePage() {
  const [dataset, marketSummary, sparkSeries, dayChanges, preferredPortfolioType, viewer, watchedTickers, valuationLite] =
    await Promise.all([
    getCompaniesFullDataset(),
    getMarketSummarySnapshot().catch(() => null),
    getMarketSparkSeriesByTicker().catch(() => ({})),
    getMarketDayChangeByTicker().catch(() => ({})),
    getPreferredPortfolioType().catch(() => null),
    getViewer(),
    // null = visiteur ; si la migration n'est pas encore appliquée, on dégrade en visiteur.
    getWatchedTickersForCurrentUser().catch(() => null),
    getBrvmValuationLite(),
  ]);
  return (
    <AppHeader>
      <MarketBoardClient
        initialData={presentCompaniesFullDataset(dataset, viewer)}
        initialMarketSummary={marketSummary}
        initialSparkSeries={sparkSeries}
        initialDayChanges={dayChanges}
        preferredPortfolioType={preferredPortfolioType}
        watchedTickers={watchedTickers}
        gatedVisitor={viewer.gated}
        valuations={viewer.gated ? null : valuationLite}
      />
      <SiteFooter />
    </AppHeader>
  );
}
