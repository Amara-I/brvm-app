// Fiche d'un indice d'une place secondaire : `/marches/{slug}/indices/{code}`.

import Link from "next/link";
import { notFound } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import IndexDetailClient from "@/components/indices/IndexDetailClient";
import NgxChart from "@/components/ngx/NgxChart";
import styles from "@/components/ngx/NgxMarket.module.css";
import IndexAlertButton from "@/components/notifications/IndexAlertButton";
import PageHeader from "@/components/ui/PageHeader";
import { getViewer, presentIndexPageData } from "@/lib/entitlements";
import { isDatabaseUnavailable } from "@/lib/db/is-database-unavailable";
import { loadIndexPage } from "@/lib/markets/index-page";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import { loadNgxChartUniverse } from "@/lib/markets/ngx-chart";
import { MARKET_REGISTRY, isAuxiliaryIndexCode } from "@/lib/markets/registry";
import { secondaryIndexHref, type SecondaryMarketCode } from "@/lib/markets/secondary-market";

export async function secondaryIndexDetailMetadata(market: SecondaryMarketCode, code: string) {
  const { t } = getMarketI18n(market);
  const data = isAuxiliaryIndexCode(code) ? null : await loadIndexPage(code, market).catch(() => null);
  if (!data) return { title: t("ngx.indices.metaTitle") };
  return {
    title: `${data.detail.name} — ${t("ngx.indices.title")}`,
    description: t("ngx.indices.metaDescription"),
  };
}

export default async function SecondaryIndexDetailPage({
  market,
  code: rawCode,
  detailed,
}: {
  market: SecondaryMarketCode;
  code: string;
  /** `?vue=graphe` : graphe détaillé (workbench). */
  detailed: boolean;
}) {
  const { t } = getMarketI18n(market);
  const def = MARKET_REGISTRY[market];
  const code = rawCode.toUpperCase();
  if (isAuxiliaryIndexCode(code)) notFound();
  const data = await loadIndexPage(code, market).catch((err) => {
    if (isDatabaseUnavailable(err)) return null;
    throw err;
  });
  if (!data) notFound();
  const selfHref = secondaryIndexHref(market, code);

  // Graphe détaillé (workbench) : seulement à la demande, pour ne pas lire
  // l'univers et la série complète à chaque visite de la fiche.
  if (detailed) {
    const [chartUniverse, viewer] = await Promise.all([loadNgxChartUniverse(market).catch(() => []), getViewer()]);
    return (
      <AppHeader>
        <div className="ob-page">
          <p>
            <Link className={styles.back} href={selfHref}>
              {t("market.indices.sheet.backToSheet")}
            </Link>
          </p>
          <PageHeader kicker={`${def.label} · ${code.replace(/_/g, " ")}`} title={data.detail.name} />
          <NgxChart
            symbol={code}
            universe={chartUniverse}
            isAuthenticated={Boolean(viewer.userId)}
            gatedVisitor={viewer.gated}
            market={market}
          />
        </div>
        <SiteFooter />
      </AppHeader>
    );
  }

  const viewer = await getViewer();

  return (
    <AppHeader>
      <div className="ob-page">
        <IndexDetailClient
          data={presentIndexPageData(data, viewer)}
          gatedVisitor={viewer.gated}
          backHref={def.routes.indices}
          backLabel={`← ${t("ngx.indices.detailBack")}`}
          stockHrefPrefix={`${def.routes.sheetPrefix}/`}
          extraHeader={
            <>
              {def.features.alerts ? (
                <IndexAlertButton
                  isAuthenticated={Boolean(viewer.userId)}
                  indexCode={data.detail.code}
                  indexName={data.detail.name}
                  lastValue={data.detail.lastValue}
                  loginCallbackPath={secondaryIndexHref(market, data.detail.code)}
                />
              ) : null}
              {data.detail.series.length > 1 ? (
                <Link className={styles.back} href={`${selfHref}?vue=graphe`}>
                  {t("market.indices.sheet.detailedChart")} →
                </Link>
              ) : null}
            </>
          }
        />
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
