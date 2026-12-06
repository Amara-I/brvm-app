import { notFound } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import ComingSoonMarketPanel from "@/components/marche/ComingSoonMarketPanel";
import SecondaryOverviewPage, { secondaryOverviewMetadata } from "@/components/ngx/pages/SecondaryOverviewPage";
import { getI18n } from "@/lib/i18n/get-i18n";
import { comingSoonExchanges, parseComingSoonMarketSlug } from "@/lib/markets/nav-structure";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";

// `/marches/{slug}` : vue d'ensemble d'une place secondaire servie (NGX, GSE…),
// sinon page « bientôt » d'une place annoncée, sinon 404.

export const dynamic = "force-dynamic";

// Seules les places « bientôt » sont pré-rendues ; une place servie (NGX, GSE…) est
// toujours rendue à la demande (cours du jour).
export function generateStaticParams() {
  return comingSoonExchanges().map((exchange) => ({ code: exchange.code.toLowerCase() }));
}

export function generateMetadata({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "overview");
  if (market) return secondaryOverviewMetadata(market);
  const { t } = getI18n();
  const exchange = parseComingSoonMarketSlug(params.code);
  if (!exchange) {
    return { title: t("market.comingSoon.marketFallbackTitle") };
  }
  return {
    title: t("market.comingSoon.marketMetaTitle", { market: exchange.shortLabel }),
    description: t("market.comingSoon.marketMetaDescription", { market: exchange.shortLabel }),
  };
}

export default function MarketPage({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "overview");
  if (market) return <SecondaryOverviewPage market={market} />;
  const exchange = parseComingSoonMarketSlug(params.code);
  if (!exchange) notFound();

  return (
    <AppHeader>
      <ComingSoonMarketPanel exchange={exchange} />
      <SiteFooter />
    </AppHeader>
  );
}
