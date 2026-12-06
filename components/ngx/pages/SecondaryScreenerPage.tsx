// Screener d'une place secondaire : `/marches/{slug}/screener`.

import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import { ngxSectorLabel } from "@/components/ngx/ngx-labels";
import NgxScreenerTable, { type NgxScreenerTableRow } from "@/components/ngx/NgxScreenerTable";
import local from "@/components/ngx/NgxScreener.module.css";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { getViewer } from "@/lib/entitlements";
import { localizedTypeDef } from "@/lib/i18n/portfolio-type-copy";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import { loadNgxScreener } from "@/lib/markets/ngx-screener";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { getPortfolioTypeDef } from "@/lib/portfolio-types/catalog";
import { PORTFOLIO_TYPE_IDS, type PortfolioTypeId } from "@/lib/portfolio-types/constants";
import { getSecondaryValuationLite } from "@/lib/valuation/secondary-universe";

export function secondaryScreenerMetadata(market: SecondaryMarketCode) {
  const { t } = getMarketI18n(market);
  return { title: t("ngx.screener.metaTitle"), description: t("ngx.screener.metaDescription") };
}

export default async function SecondaryScreenerPage({ market }: { market: SecondaryMarketCode }) {
  const { t, locale, format } = getMarketI18n(market);
  const [data, viewer, valuationLite] = await Promise.all([
    loadNgxScreener({ market }).catch(() => null),
    getViewer(),
    getSecondaryValuationLite(market),
  ]);
  // Place désactivée (GSE) : aucune valorisation → pas de bascule (la fiche affiche « Valorisation indisponible »).
  const valuations =
    viewer.gated || !valuationLite || Object.keys(valuationLite.byTicker).length === 0 ? null : valuationLite;
  const rows: NgxScreenerTableRow[] = (data?.rows ?? []).map((r) => {
    const row = { ...r, sectorLabel: ngxSectorLabel(r.sectorSlug, r.sectorName, t) };
    if (!viewer.gated) return row;
    return {
      ...row,
      overall: null,
      confidence: "LOW",
      policies: Object.fromEntries(Object.keys(r.policies ?? {}).map((id) => [id, null])) as typeof r.policies,
    };
  });
  const policyLabels = Object.fromEntries(
    PORTFOLIO_TYPE_IDS.map((id) => [id, localizedTypeDef(getPortfolioTypeDef(id), locale).label]),
  ) as Record<PortfolioTypeId, string>;
  const cov = data?.coverage;

  return (
    <AppHeader>
      <div className="ob-page">
        <Link href={MARKET_REGISTRY[market].routes.overview} className={local.back}>
          ← {t("ngx.screener.back")}
        </Link>
        <PageHeader
          kicker={t("ngx.screener.kicker")}
          title={t("ngx.screener.title")}
          lead={
            cov
              ? t("ngx.screener.lead", {
                  fund: format.integer(cov.fundamentals),
                  total: format.integer(cov.total),
                })
              : t("ngx.screener.emptyBody")
          }
        />
        {rows.length > 0 && cov ? (
          <>
            <p className={local.coverage}>
              {t("ngx.screener.coverage", {
                full: format.integer(cov.full),
                partial: format.integer(cov.partial),
                chart: format.integer(cov.chartOnly),
                none: format.integer(cov.unscored),
              })}
            </p>
            <NgxScreenerTable
              rows={rows}
              policyLabels={policyLabels}
              gatedVisitor={viewer.gated}
              market={market}
              valuations={valuations}
            />
            <p className={local.note}>{t("ngx.screener.method")}</p>
            <p className={local.disclaimer}>{t("ngx.screener.disclaimer")}</p>
          </>
        ) : (
          <EmptyState title={t("ngx.screener.emptyTitle")} body={t("ngx.screener.emptyBody")} />
        )}
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
