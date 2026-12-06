// Dividendes d'une place secondaire : `/marches/{slug}/dividendes`.

import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import { ngxSectorLabel } from "@/components/ngx/ngx-labels";
import NgxDividendsTable from "@/components/ngx/NgxDividendsTable";
import local from "@/components/ngx/NgxDividends.module.css";
import styles from "@/components/ngx/NgxMarket.module.css";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { getViewer, presentNgxDividends } from "@/lib/entitlements";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { loadNgxDividends, topYieldByCompany } from "@/lib/markets/ngx-dividends";

export function secondaryDividendsMetadata(market: SecondaryMarketCode) {
  const { t } = getMarketI18n(market);
  return { title: t("ngx.dividends.metaTitle"), description: t("ngx.dividends.metaDescription") };
}

export default async function SecondaryDividendsPage({ market }: { market: SecondaryMarketCode }) {
  const { t, format } = getMarketI18n(market);
  const [raw, viewer] = await Promise.all([loadNgxDividends(market), getViewer()]);
  const data = presentNgxDividends(raw, viewer);
  const sectorLabels = Object.fromEntries(data.sectors.map((s) => [s.slug, ngxSectorLabel(s.slug, s.name, t)]));
  const top = topYieldByCompany(data.rows);

  return (
    <AppHeader>
      <div className="ob-page">
        <Link href={MARKET_REGISTRY[market].routes.overview} className={local.back}>
          ← {t("ngx.dividends.back")}
        </Link>
        <PageHeader
          kicker={t("ngx.dividends.kicker")}
          title={t("ngx.dividends.title")}
          lead={t("ngx.dividends.lead")}
        />
        {data.rows.length > 0 ? (
          <>
            <div className={styles.kpis}>
              <div className={styles.kpi}>
                <span>{t("ngx.dividends.kpiPayers")}</span>
                <strong>{format.integer(data.companies)}</strong>
              </div>
              <div className={styles.kpi}>
                <span>{t("ngx.dividends.kpiRows")}</span>
                <strong>{format.integer(data.rows.length)}</strong>
              </div>
              <div className={styles.kpi}>
                <span>{t("ngx.dividends.kpiTopYield")}</span>
                <strong>
                  {top && top.yieldPercent != null
                    ? `${top.ticker} · ${format.percent(top.yieldPercent, 1)}`
                    : t("ngx.dividends.kpiTopYieldNone")}
                </strong>
              </div>
              <div className={styles.kpi}>
                <span>{t("ngx.dividends.fiscalYear")}</span>
                <strong>{data.years[0] ?? "N/D"}</strong>
              </div>
            </div>
            <NgxDividendsTable data={data} sectorLabels={sectorLabels} market={market} />
            <p className={local.note}>
              {t("ngx.dividends.note", { date: data.priceDate ?? "N/D" })}
            </p>
            <p className={local.disclaimer}>{t("ngx.dividends.disclaimer")}</p>
          </>
        ) : (
          <EmptyState title={t("ngx.dividends.emptyTitle")} body={t("ngx.dividends.emptyBody")} />
        )}
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
