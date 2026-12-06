import { notFound } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import ComingSoonMarketPanel from "@/components/marche/ComingSoonMarketPanel";
import SecondaryIndicesPage, { secondaryIndicesMetadata } from "@/components/ngx/pages/SecondaryIndicesPage";
import { getI18n } from "@/lib/i18n/get-i18n";
import { comingSoonExchanges, parseComingSoonMarketSlug } from "@/lib/markets/nav-structure";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";

export const dynamic = "force-dynamic";

// Seules les places « bientôt » sont pré-rendues ; une place servie (NGX, GSE…) est
// toujours rendue à la demande (cours du jour).
export function generateStaticParams() {
  return comingSoonExchanges().map((exchange) => ({ code: exchange.code.toLowerCase() }));
}

export function generateMetadata({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "indices");
  if (market) return secondaryIndicesMetadata(market);
  const { t } = getI18n();
  const exchange = parseComingSoonMarketSlug(params.code);
  if (!exchange) {
    return { title: t("market.comingSoon.indicesFallbackTitle") };
  }
  return {
    title: t("market.comingSoon.indicesMetaTitle", { market: exchange.shortLabel }),
    description: t("market.comingSoon.indicesMetaDescription", { market: exchange.shortLabel }),
  };
}

export default function MarketIndicesPage({ params }: { params: { code: string } }) {
  const market = routableSecondaryMarket(params.code, "indices");
  if (market) return <SecondaryIndicesPage market={market} />;
  const exchange = parseComingSoonMarketSlug(params.code);
  if (!exchange) notFound();

  return (
    <AppHeader>
      <ComingSoonMarketPanel exchange={exchange} topic="indices" />
      <SiteFooter />
    </AppHeader>
  );
}
