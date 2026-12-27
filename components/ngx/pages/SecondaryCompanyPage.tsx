// Fiche société d'une place secondaire : `/marches/{slug}/actions/{ticker}` (5 onglets, comme la BRVM).

import { notFound } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import { translateDataSourceLabel } from "@/components/marche/market-copy";
import { ngxBoardLabel, ngxSectorLabel } from "@/components/ngx/ngx-labels";
import styles from "@/components/ngx/NgxMarket.module.css";
import PageHeader from "@/components/ui/PageHeader";
import CompanyMark from "@/components/ui/CompanyMark";
import TickerAlertButton from "@/components/notifications/TickerAlertButton";
import LockedTeaser from "@/components/entitlements/LockedTeaser";
import { getViewer, presentNgxSheetData } from "@/lib/entitlements";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import { secondarySheetHref, type SecondaryMarketCode } from "@/lib/markets/secondary-market";
import ListingLiquidityBadge from "@/components/markets/ListingLiquidityBadge";
import SecondaryEtfSheet from "@/components/ngx/pages/SecondaryEtfSheet";
import { loadNgxCompany } from "@/lib/markets/ngx-browse";
import { loadNgxChartUniverse } from "@/lib/markets/ngx-chart";
import { loadNgxSheet } from "@/lib/markets/ngx-sheet";
import NgxSheetView from "@/components/ngx/sheet/NgxSheetView";
import NgxLiveQuote from "@/components/ngx/sheet/NgxLiveQuote";
import NgxSheetTabs from "@/components/ngx/sheet/NgxSheetTabs";
import NgxOverviewPriceCard from "@/components/ngx/sheet/NgxOverviewPriceCard";
import NgxTechnicalTab from "@/components/ngx/sheet/NgxTechnicalTab";
import sheetStyles from "@/components/ngx/sheet/NgxSheet.module.css";
import { FundamentalAnalysisBody } from "@/components/actions/FundamentalAnalysisPanel";
import SignalBadge from "@/components/ui/SignalBadge";
import ScoreBadge from "@/components/ui/ScoreBadge";
import ConfidenceDot from "@/components/ui/ConfidenceDot";
import ScoreSignalLegend from "@/components/ui/ScoreSignalLegend";
import CompanyProjectionPanel from "@/components/actions/CompanyProjectionPanel";
import CompanyComparisonPanel from "@/components/actions/CompanyComparisonPanel";
import { patchFromAnalysis } from "@/lib/technical-analysis/apply-signal";
import { getPreferredPortfolioType } from "@/lib/auth/preferred-portfolio-type";
import GrahamValuationSection from "@/components/valuation/GrahamValuationSection";
import ValuationScoreCompare from "@/components/valuation/ValuationScoreCompare";
import { computeValuationScore } from "@/lib/valuation/score";
import { getSecondaryCompanyValuation } from "@/lib/valuation/secondary-universe";

export async function secondaryCompanyMetadata(market: SecondaryMarketCode, ticker: string) {
  const { t } = getMarketI18n(market);
  const company = await loadNgxCompany(ticker, market).catch(() => null);
  if (!company) return { title: t("ngx.market.metaTitle") };
  return {
    title: t("ngx.company.metaTitle", { name: company.name, ticker: company.ticker }),
    description: t("ngx.company.metaDescription", { name: company.name, ticker: company.ticker }),
  };
}

export default async function SecondaryCompanyPage({ market, ticker }: { market: SecondaryMarketCode; ticker: string }) {
  const { t, format, locale } = getMarketI18n(market);
  const def = MARKET_REGISTRY[market];
  const [raw, chartUniverse, viewer, preference, valuationRaw] = await Promise.all([
    loadNgxSheet(ticker, market).catch(() => null),
    loadNgxChartUniverse(market).catch(() => []),
    getViewer(),
    getPreferredPortfolioType().catch(() => null),
    getSecondaryCompanyValuation(market, ticker),
  ]);
  if (!raw) {
    // ETF (niveau indice) : fiche réduite, sans note ni signal.
    const etf = await loadNgxCompany(ticker, market).catch(() => null);
    if (etf?.indexLevel) {
      return <SecondaryEtfSheet market={market} company={etf} universe={chartUniverse} viewer={viewer} />;
    }
    notFound();
  }
  const sheetHref = secondarySheetHref(market, raw.page.ticker);
  const data = presentNgxSheetData(raw, viewer);
  const { page: company, model, fundamental, technical, yearPrices, comparison } = data;
  const preferredPortfolioType = viewer.userId ? preference ?? null : null;
  const score = model.score.overall;
  const signal = !viewer.gated && technical.barsUsed > 0 ? technical.signal : null;
  const liquidityWarning = locale === "en" ? technical.liquidity.warningEn : technical.liquidity.warningFr;
  // Score valorisation : technique = pilier momentum, risque = 100 − pilier risque (même échelle que la BRVM).
  const valuation = viewer.gated ? null : valuationRaw;
  const momentum = model.score.pillars.momentum.score;
  const riskPillar = model.score.pillars.risk.score;
  const valuationScore =
    valuation?.result && valuation.result.details.valuationPoints != null
      ? computeValuationScore(
          {
            valuationPoints: valuation.result.details.valuationPoints,
            technicalScore: momentum,
            riskScore: riskPillar != null ? 100 - riskPillar : null,
            qualityPoints: valuation.result.details.qualityPoints,
          },
          valuation.weights,
        )
      : null;
  return (
    <AppHeader>
      <div className="ob-page">
        <div className={sheetStyles.column}>
        <p>
          <a className={styles.back} href={def.routes.listedCompanies}>
            ← {t("ngx.company.back")}
          </a>
        </p>
        <PageHeader
          kicker={`${company.ticker} · ${ngxSectorLabel(company.sectorSlug, company.sectorName, t)}`}
          title={company.name}
          lead={t("ngx.market.sourceLine", { source: translateDataSourceLabel(company.sourceLabel, t) })}
          mark={<CompanyMark ticker={company.ticker} name={company.name} size={52} market={market} />}
        />
        <div className={styles.hero}>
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
            {def.features.alerts ? (
              <div style={{ marginTop: "0.6rem" }}>
                <TickerAlertButton
                  isAuthenticated={Boolean(viewer.userId)}
                  ticker={company.ticker}
                  market={market}
                  lastClose={company.close}
                  loginCallbackPath={sheetHref}
                />
              </div>
            ) : null}
          </div>
          <div>
            <span className={styles.sub}>{t("ngx.company.indicative")}</span>
            <div className={styles.heroPrice} style={{ fontSize: "1.4rem" }}>
              {company.indicativeFcfa == null ? "N/D" : format.money(company.indicativeFcfa, "XOF")}
            </div>
            <p className={styles.note}>{company.fx ? t("ngx.market.attribution") : t("ngx.company.indicativeMissing")}</p>
          </div>
        </div>
        <div className={styles.metaGrid} aria-label={t("ngx.company.overview.keyInfo")}>
          <div className={styles.kpi} data-testid="ngx-sheet-score">
            <span>{t("ngx.company.overview.score")}</span>
            <strong style={{ fontSize: "1rem" }}>
              {viewer.gated ? (
                <LockedTeaser compact callbackUrl={sheetHref} />
              ) : score == null ? (
                t("ngx.company.overview.scoreNd")
              ) : (
                <ScoreBadge score={score} outOf showTier />
              )}
            </strong>
          </div>
          <div className={styles.kpi} data-testid="ngx-sheet-signal">
            <span>{t("ngx.company.overview.signal")}</span>
            <strong style={{ fontSize: "1rem" }}>
              {viewer.gated ? (
                <LockedTeaser compact callbackUrl={sheetHref} />
              ) : signal ? (
                <SignalBadge label={signal.label} title={t("ngx.company.overview.signalNote")} confidence={signal.confidence} />
              ) : (
                "N/D"
              )}
            </strong>
          </div>
          <div className={styles.kpi}>
            <span>{t("ngx.company.overview.confidence")}</span>
            <strong style={{ fontSize: "1rem" }}>
              {viewer.gated ? (
                <LockedTeaser compact callbackUrl={sheetHref} />
              ) : signal ? (
                <ConfidenceDot value={signal.confidence} />
              ) : (
                "N/D"
              )}
            </strong>
          </div>
          <div className={styles.kpi}>
            <span>{t("ngx.company.board")}</span>
            <strong style={{ fontSize: "1rem" }}>{ngxBoardLabel(company.board, t)}</strong>
          </div>
        </div>
        <p className={styles.note}>{t("ngx.company.overview.signalNote")}</p>
        <ScoreSignalLegend />
        {liquidityWarning ? (
          <p className={styles.note} role="status" data-testid="ngx-sheet-illiquid">
            ⚠ {liquidityWarning}
          </p>
        ) : null}
        <NgxSheetTabs
          ticker={company.ticker}
          market={market}
          panels={{
            overview: (
              <>
                <NgxOverviewPriceCard
                  ticker={company.ticker}
                  series={company.series.map((p) => ({ time: p.time, value: p.value, volume: p.volume ?? null }))}
                  sessionDate={company.sessionDate}
                  gatedVisitor={viewer.gated}
                  market={market}
                />
                {valuation ? (
                  <ValuationScoreCompare
                    classicScore={score}
                    classicSignal={signal?.label ?? null}
                    classicConfidence={signal?.confidence ?? null}
                    valuation={valuationScore}
                    valuationConfidence={valuation.result?.confidence ?? "unavailable"}
                  />
                ) : null}
                <NgxSheetView model={model} gatedVisitor={viewer.gated} market={market} />
              </>
            ),
            fundamental: viewer.gated ? (
              <LockedTeaser body={t("entitlements.fundamental")} callbackUrl={sheetHref} />
            ) : (
              <>
              {valuation ? (
                <GrahamValuationSection
                  result={valuation.result}
                  score={valuationScore}
                  price={company.close}
                  currency={def.currency.code}
                  asOf={valuation.asOf}
                  referenceYieldConfigured={valuation.referenceYieldConfigured}
                />
              ) : null}
              <FundamentalAnalysisBody
                model={fundamental}
                series={company.series}
                yearPrices={yearPrices}
                market={market}
                amountsNote={
                  model.presentation.reportingCurrency?.listing === "GHS" && model.presentation.reportingCurrency.quotePerUnit != null
                    ? t("ngx.sheet.foreignAccounts.tabNote", {
                        currency:
                          model.presentation.reportingCurrency.currency === "CAD"
                            ? "CA$"
                            : model.presentation.reportingCurrency.currency === "GBP"
                              ? "£"
                              : "US$",
                        rate: format.decimal(model.presentation.reportingCurrency.quotePerUnit, 2),
                        date: model.presentation.reportingCurrency.asOf ?? "N/D",
                      })
                    : model.presentation.reportingCurrency?.ngnPerUsd != null
                    ? t("ngx.sheet.usdAccounts.tabNote", {
                        rate: format.decimal(model.presentation.reportingCurrency.ngnPerUsd, 2),
                        date: model.presentation.reportingCurrency.asOf ?? "N/D",
                      })
                    : undefined
                }
                preferredPortfolioType={preferredPortfolioType}
              />
              </>
            ),
            charts:
              company.series.length > 1 ? (
                <NgxTechnicalTab
                  symbol={company.ticker}
                  universe={chartUniverse}
                  isAuthenticated={Boolean(viewer.userId)}
                  gatedVisitor={viewer.gated}
                  initialAnalysis={technical}
                  qualityScore={score}
                  market={market}
                />
              ) : (
                <p className={styles.note}>{t("ngx.company.chartEmpty")}</p>
              ),
            projection: viewer.gated ? (
              <LockedTeaser body={t("entitlements.projection")} callbackUrl={sheetHref} />
            ) : (
              <CompanyProjectionPanel
                company={comparison.company}
                years={comparison.years}
                metrics={comparison.metrics}
                market={market}
              />
            ),
            comparison: viewer.gated ? (
              <LockedTeaser body={t("entitlements.comparison")} callbackUrl={sheetHref} />
            ) : (
              <CompanyComparisonPanel
                company={comparison.company}
                companies={comparison.peers}
                years={comparison.years}
                signalPatches={
                  !viewer.gated && technical.barsUsed > 0
                    ? { [company.ticker]: patchFromAnalysis(technical, score ?? comparison.metrics.score) }
                    : undefined
                }
                market={market}
              />
            ),
          }}
        />
        </div>
      </div>
      <SiteFooter />
    </AppHeader>
  );
}
