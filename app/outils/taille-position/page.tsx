import type { Metadata } from "next";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import PositionSizeCalculator, { type PositionTickerOption } from "@/components/outils/PositionSizeCalculator";
import PageHeader from "@/components/ui/PageHeader";
import { getCompaniesFullDataset } from "@/lib/api/companies-full-dataset";
import { getCurrentUserId } from "@/lib/auth/get-current-user";
import { latestPositivePrice } from "@/lib/calc/position-size";
import { getI18n } from "@/lib/i18n/get-i18n";
import { LIVE_MARKET_CODES, secondaryLiveMarketCodes, type LiveMarketCode } from "@/lib/markets/registry";
import { loadNgxOverview } from "@/lib/markets/ngx-browse";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const { t } = getI18n();
  return {
    title: t("tools.position.metaTitle"),
    description: t("tools.position.metaDescription"),
  };
}

export default async function PositionSizePage({
  searchParams,
}: {
  searchParams?: { ticker?: string; example?: string; marche?: string };
}) {
  const { t, locale } = getI18n();
  const secondary = secondaryLiveMarketCodes() as SecondaryMarketCode[];
  const [dataset, userId, ...secondaryOverviews] = await Promise.all([
    getCompaniesFullDataset(),
    getCurrentUserId().catch(() => null),
    ...secondary.map((code) => loadNgxOverview(code).catch(() => null)),
  ]);

  const byMarket: Partial<Record<LiveMarketCode, PositionTickerOption[]>> = {
    BRVM: dataset.companies
      .map((c) => ({
        ticker: c.ticker,
        name: c.name,
        lastPrice: latestPositivePrice(c.prices),
      }))
      .sort((a, b) => a.ticker.localeCompare(b.ticker, locale === "en" ? "en" : "fr")),
  };
  secondary.forEach((code, i) => {
    const overview = secondaryOverviews[i];
    if (!overview) return;
    byMarket[code] = [...overview.shares, ...overview.etfs]
      .map((row) => ({
        ticker: row.ticker,
        name: row.name,
        lastPrice: row.close != null && row.close > 0 ? row.close : null,
      }))
      .sort((a, b) => a.ticker.localeCompare(b.ticker, locale === "en" ? "en" : "fr"));
  });

  const markets = LIVE_MARKET_CODES.filter((code) => (byMarket[code]?.length ?? 0) > 0);
  const wanted = String(searchParams?.marche ?? "").trim().toUpperCase();
  const initialMarket: LiveMarketCode = (markets as readonly string[]).includes(wanted)
    ? (wanted as LiveMarketCode)
    : "BRVM";

  const example = searchParams?.example === "sogb" || searchParams?.example === "1";

  return (
    <AppHeader>
      <div className="ob-page">
        <PageHeader
          kicker={t("tools.position.kicker")}
          title={t("tools.position.title")}
          lead={t("tools.position.lead")}
        />
        <PositionSizeCalculator
          tickers={byMarket.BRVM ?? []}
          tickersByMarket={byMarket}
          markets={markets}
          initialMarket={initialMarket}
          isAuthenticated={Boolean(userId)}
          initialTicker={searchParams?.ticker}
          loadExample={example}
        />
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
