// Fiche réduite d'un ETF d'une place secondaire (ex. NewGold GLD à la GSE) : cours, équivalent
// FCFA indicatif, graphe. Un ETF est un instrument « niveau indice » : ni note, ni signal, ni
// analyse fondamentale (lib/markets/instrument-type.ts).

import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import type { ChartUniverseItem } from "@/components/charts/ChartWorkbench";
import ListingLiquidityBadge from "@/components/markets/ListingLiquidityBadge";
import NgxChart from "@/components/ngx/NgxChart";
import styles from "@/components/ngx/NgxMarket.module.css";
import NgxLiveQuote from "@/components/ngx/sheet/NgxLiveQuote";
import NgxOverviewPriceCard from "@/components/ngx/sheet/NgxOverviewPriceCard";
import sheetStyles from "@/components/ngx/sheet/NgxSheet.module.css";
import { translateDataSourceLabel } from "@/components/marche/market-copy";
import CompanyMark from "@/components/ui/CompanyMark";
import PageHeader from "@/components/ui/PageHeader";
import type { Viewer } from "@/lib/entitlements";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import type { NgxCompanyPage } from "@/lib/markets/ngx-browse";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

export default function SecondaryEtfSheet({
  market,
  company,
  universe,
  viewer,
}: {
  market: SecondaryMarketCode;
  company: NgxCompanyPage;
  universe: ChartUniverseItem[];
  viewer: Viewer;
}) {
  const { t, format } = getMarketI18n(market);
  const def = MARKET_REGISTRY[market];
  return (
    <AppHeader>
      <div className="ob-page">
        <div className={sheetStyles.column}>
          <p>
            <a className={styles.back} href={def.routes.indices}>
              ← {t("ngx.indices.detailBack")}
            </a>
          </p>
          <PageHeader
            kicker={t("market.etf.sheetKicker", { market: def.label })}
            title={company.name}
            lead={t("ngx.market.sourceLine", { source: translateDataSourceLabel(company.sourceLabel, t) })}
            mark={<CompanyMark ticker={company.ticker} name={company.name} size={52} market={market} />}
          />
          <div className={styles.hero} data-testid="etf-sheet">
            <div>
              <span className={styles.sub}>{t("ngx.company.price")}</span>
              <NgxLiveQuote
                ticker={company.ticker}
                close={company.close}
                changePercent={company.changePercent}
                priceClassName={styles.heroPrice}
                market={market}
              />
              <ListingLiquidityBadge liquidity={company.liquidity} />
            </div>
            <div>
              <span className={styles.sub}>{t("ngx.company.indicative")}</span>
              <div className={styles.heroPrice} style={{ fontSize: "1.4rem" }}>
                {company.indicativeFcfa == null ? "N/D" : format.money(company.indicativeFcfa, "XOF")}
              </div>
              <p className={styles.note}>{company.fx ? t("ngx.market.attribution") : t("ngx.company.indicativeMissing")}</p>
            </div>
          </div>
          <p className={styles.note}>{t("market.etf.sheetNote")}</p>
          <NgxOverviewPriceCard
            ticker={company.ticker}
            series={company.series.map((p) => ({ time: p.time, value: p.value, volume: p.volume ?? null }))}
            sessionDate={company.sessionDate}
            gatedVisitor={viewer.gated}
            market={market}
          />
          {company.series.length > 1 ? (
            <NgxChart
              symbol={company.ticker}
              universe={universe}
              isAuthenticated={Boolean(viewer.userId)}
              gatedVisitor={viewer.gated}
              market={market}
            />
          ) : (
            <p className={styles.note}>{t("ngx.company.chartEmpty")}</p>
          )}
        </div>
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
