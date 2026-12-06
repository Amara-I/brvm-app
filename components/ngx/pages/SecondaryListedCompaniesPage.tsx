// Sociétés cotées d'une place secondaire : `/marches/{slug}/societes`.

import Link from "next/link";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import NgxListedCompaniesTable, {
  type NgxListedCompaniesTableRow,
} from "@/components/ngx/NgxListedCompaniesTable";
import local from "@/components/ngx/NgxListedCompanies.module.css";
import styles from "@/components/ngx/NgxMarket.module.css";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { keepNumbersTogether } from "@/lib/text/no-break";
import { loadNgxListedCompanies } from "@/lib/markets/ngx-listed-companies";

export function secondaryListedMetadata(market: SecondaryMarketCode) {
  const { t } = getMarketI18n(market);
  return { title: t("ngx.listed.metaTitle"), description: t("ngx.listed.metaDescription") };
}

export default async function SecondaryListedCompaniesPage({
  market,
  searchParams,
}: {
  market: SecondaryMarketCode;
  searchParams?: { secteur?: string };
}) {
  const { t, format } = getMarketI18n(market);
  const def = MARKET_REGISTRY[market];
  const data = await loadNgxListedCompanies(market).catch(() => null);
  const rows: NgxListedCompaniesTableRow[] = (data?.rows ?? []).map((row) => ({
    ...row,
    sectorLabel: row.category,
  }));
  const initialSector = typeof searchParams?.secteur === "string" ? searchParams.secteur : "";
  const sessionLabel = data?.sessionDate
    ? format.date(data.sessionDate, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    : t("common.nd");
  const capLabel =
    data?.totalCapBn != null
      ? keepNumbersTogether(t("market.capCurrency", { amount: format.number(data.totalCapBn), currency: def.currency.symbol }))
      : t("common.nd");

  return (
    <AppHeader>
      <div className="ob-page">
        <Link href={def.routes.overview} className={local.back}>
          ← {t("ngx.listed.back")}
        </Link>
        <PageHeader kicker={t("ngx.listed.kicker")} title={t("ngx.listed.title")} lead={t("ngx.listed.lead")} />
        {rows.length > 0 && data ? (
          <>
            <div className={styles.kpis}>
              <div className={styles.kpi}>
                <span>{t("ngx.listed.kpiListed")}</span>
                <strong>{keepNumbersTogether(format.integer(data.rows.length))}</strong>
              </div>
              <div className={styles.kpi}>
                <span>{t("ngx.listed.kpiSectors")}</span>
                <strong>{keepNumbersTogether(format.integer(data.sectors.length))}</strong>
              </div>
              <div className={styles.kpi}>
                <span>{t("ngx.listed.kpiSession")}</span>
                <strong>{keepNumbersTogether(sessionLabel)}</strong>
              </div>
              <div className={styles.kpi}>
                <span>{t("ngx.listed.kpiCap")}</span>
                <strong>{capLabel}</strong>
              </div>
            </div>
            <NgxListedCompaniesTable rows={rows} sectors={data.sectors} initialSector={initialSector} market={market} />
            <p className={local.note}>{t("ngx.listed.note", { date: sessionLabel })}</p>
            <p className={local.disclaimer}>{t("ngx.listed.disclaimer")}</p>
          </>
        ) : (
          <EmptyState title={t("ngx.listed.emptyTitle")} body={t("ngx.listed.emptyBody")} />
        )}
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
