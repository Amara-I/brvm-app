// Indices d'une place secondaire : `/marches/{slug}/indices` (+ ETF au niveau des indices).

import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import IndexList from "@/components/indices/IndexList";
import NgxEtfStrip from "@/components/ngx/NgxEtfStrip";
import styles from "@/components/ngx/NgxMarket.module.css";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { getMarketIndexList } from "@/lib/api/market-indices";
import { loadNgxOverview } from "@/lib/markets/ngx-browse";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import { secondaryIndexHref, type SecondaryMarketCode } from "@/lib/markets/secondary-market";

export function secondaryIndicesMetadata(market: SecondaryMarketCode) {
  const { t } = getMarketI18n(market);
  return { title: t("ngx.indices.metaTitle"), description: t("ngx.indices.metaDescription") };
}

export default async function SecondaryIndicesPage({ market }: { market: SecondaryMarketCode }) {
  const { t } = getMarketI18n(market);
  const [items, overview] = await Promise.all([
    getMarketIndexList(market).catch(() => []),
    loadNgxOverview(market).catch(() => null),
  ]);
  const etfs = (overview?.etfs ?? []).map((e) => ({
    ticker: e.ticker,
    name: e.name,
    close: e.close,
    changePercent: e.changePercent,
    fcfa: e.indicativeFcfa,
    sessionDate: e.sessionDate,
  }));

  return (
    <AppHeader>
      <div className="ob-page">
        <p>
          <a className={styles.back} href={MARKET_REGISTRY[market].routes.overview}>
            ← {t("ngx.indices.back")}
          </a>
        </p>
        <PageHeader kicker={t("ngx.indices.kicker")} title={t("ngx.indices.title")} lead={t("ngx.indices.lead")} />
        {items.length === 0 ? (
          <EmptyState title={t("ngx.indices.emptyTitle")} body={t("ngx.indices.emptyBody")} />
        ) : (
          <IndexList items={items} hrefFor={(code) => secondaryIndexHref(market, code)} />
        )}
        <NgxEtfStrip etfs={etfs} market={market} />
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
