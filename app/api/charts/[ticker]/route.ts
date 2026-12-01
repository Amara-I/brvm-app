// GET /api/charts/[ticker] — série + fondamentaux pour le workbench TV-like.
// Densification multi-source : base canonique (priorité BRVM à l'ingestion)
// + Sikafinance + Richbourse, croisés avec seuil d'écart 2 %.
//
// Fenêtre : `?range=1A|1Y|5A|MAX|…` (défaut 1A) et/ou `?from=&to=` (YYYY-MM-DD).
// Les métriques / stats de cours restent calculées sur l'historique COMPLET.

import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiNotFound, apiValidationError, privateCacheHeaders } from "@/lib/api/response";
import { capChartQueryForVisitor, getViewer } from "@/lib/entitlements";
import { chartSeriesQuerySchema } from "@/lib/api/query-schemas";
import { applyChartSeriesWindow } from "@/lib/charts/chart-window";
import {
  lookbackDaysForInterval,
  sliceContiguousLookback,
} from "@/lib/charts/contiguous-lookback";
import type { CandleInterval } from "@/lib/charts/ohlc-aggregate";
import { calcMetrics } from "@/lib/calc/calc-metrics";
import { applyTechnicalSignal } from "@/lib/technical-analysis/apply-signal";
import {
  fetchRichbourseCloseSeries,
  seriesNeedsDensification,
} from "@/lib/charts/fetch-richbourse-series";
import { fetchSikafinanceCloseSeries } from "@/lib/charts/fetch-sikafinance-series";
import {
  fetchOuestboursePriceHistory,
  isOuestbourseSupabaseConfigured,
  obBarsToChartPoints,
} from "@/lib/ingestion/connectors/ouestbourse_supabase";
import { reconcileChartSeries } from "@/lib/charts/reconcile-chart-series";
import { stripIsolatedPriceSpikes } from "@/lib/charts/strip-isolated-spikes";
import { dedupeChartPointsByDay, type ChartClosePoint } from "@/lib/charts/indicators";
import { DISCREPANCY_THRESHOLD_PERCENT } from "@/lib/ingestion/reconciliation";
import {
  chartDbFingerprint,
  getCachedDensifiedSeries,
  getAnyCachedDensifiedSeries,
  setCachedDensifiedSeries,
  shouldSkipLiveDensify,
  withTimeout,
  CHART_DENSIFY_TIMEOUT_MS,
} from "@/lib/charts/chart-densify-cache";
import {
  addCalendarDays,
  mergeChartPointsPrefer,
  planChartDensify,
  todayIsoUtc,
} from "@/lib/charts/chart-densify-strategy";
import { loadCompanyChartSeries } from "@/lib/charts/load-company-chart-series";
import { refreshChartSeries } from "@/lib/charts/refresh-chart-series";
import { adjustPerShareAmount, adjustSeries, dividendBasisDate, splitBetween } from "@/lib/corporate-actions/adjust";
import type { AdjustmentAction } from "@/lib/corporate-actions/types";

export const dynamic = "force-dynamic";

/** Complète uniquement les séances après le dernier point — ne réécrit pas l'historique. */
async function appendSikaTip(
  ticker: string,
  series: ChartClosePoint[],
  actions: AdjustmentAction[]
): Promise<ChartClosePoint[]> {
  const last = series[series.length - 1]?.time;
  if (!last || last >= todayIsoUtc()) return series;
  const tipPromise = fetchSikafinanceCloseSeries(ticker, {
    dailyFromIso: addCalendarDays(last, -3),
    includeAnnual: false,
  }).then((tip) =>
    tip.length > 0 ? mergeChartPointsPrefer(series, adjustSeries(tip, actions)) : series
  );
  const raced = await withTimeout(tipPromise, CHART_DENSIFY_TIMEOUT_MS);
  if (!raced.ok) {
    console.warn(`[charts] ${ticker}: tip périmé abandonné après ${CHART_DENSIFY_TIMEOUT_MS}ms`);
    return series;
  }
  return raced.value;
}

export async function GET(request: NextRequest, { params }: { params: { ticker: string } }) {
  const ticker = params.ticker.toUpperCase();
  const parsedQuery = chartSeriesQuerySchema.safeParse(
    Object.fromEntries(request.nextUrl.searchParams)
  );
  if (!parsedQuery.success) return apiValidationError(parsedQuery.error);
  const parsedWindow = parsedQuery.data;
  const viewer = await getViewer();
  const capped = viewer.gated ? capChartQueryForVisitor(parsedWindow) : { ...parsedWindow, capped: false };
  const windowQuery = {
    range: capped.range,
    from: capped.from,
    to: capped.to,
    interval: capped.interval ?? parsedWindow.interval,
  };

  const company = await prisma.company.findFirst({
    where: { ticker, exchange: "BRVM" },
    include: { country: true, sector: true },
  });
  if (!company) return apiNotFound(`Société "${ticker}"`);

  const [loaded, ratio, dividends] = await Promise.all([
    loadCompanyChartSeries({
      companyId: company.id,
      ticker,
      exchange: company.exchange,
      rangeParam: windowQuery.range,
    }),
    prisma.financialRatio.findFirst({
      where: { companyId: company.id, isCanonical: true },
      orderBy: { year: "desc" },
      select: { per: true, mktCap: true, year: true },
    }),
    prisma.dividend.findMany({
      where: { companyId: company.id, isCanonical: true },
      select: { year: true, amount: true, exDate: true },
    }),
  ]);

  const splitActions = loaded.corporateActions;
  const dbSeries = loaded.dbSeries;

  let series: ChartClosePoint[] = dbSeries.map(({ time, value, volume }) => ({
    time,
    value,
    volume,
  }));
  let seriesSourceNote: "db" | "multi_source_merged" = "db";
  let discrepanciesCount = 0;
  let densifySources: string[] = [];

  // Un cache d'un seul point (BBGCI) n'est pas un historique complet :
  // le fill Sika peut encore ajouter les séances publiées.
  const cacheCoversHistory = loaded.fromCache && series.length >= 2;
  // Sika / Richbourse / OuestBourse ne couvrent que la BRVM. Une fiche NGX
  // reste sur les clôtures NGX déjà en base.
  if (company.exchange === "BRVM" && !cacheCoversHistory && !shouldSkipLiveDensify()) {
    const fingerprint = chartDbFingerprint(series);
    const exactCache = getCachedDensifiedSeries(ticker, fingerprint);
    const softCache = exactCache ?? getAnyCachedDensifiedSeries(ticker);

    // Réutiliser l'historique densifié déjà chargé ; n'ajouter que le neuf.
    if (softCache && softCache.series.length >= series.length) {
      series = mergeChartPointsPrefer(
        series.map((p) => ({ time: p.time, value: p.value, volume: p.volume })),
        softCache.series
      );
      seriesSourceNote = "multi_source_merged";
      discrepanciesCount = softCache.discrepanciesCount;
      densifySources = softCache.densifySources;
    }

    const plan = planChartDensify(dbSeries, softCache?.series.length ?? 0);

    if (plan.mode === "tip") {
      try {
        const tip = await fetchSikafinanceCloseSeries(ticker, {
          dailyFromIso: plan.dailyFrom,
          includeAnnual: false,
        });
        if (tip.length > 0) {
          series = mergeChartPointsPrefer(
            series.map((p) => ({ time: p.time, value: p.value, volume: p.volume })),
            adjustSeries(tip, splitActions)
          );
          seriesSourceNote = "multi_source_merged";
          if (!densifySources.includes("SIKAFINANCE")) densifySources = [...densifySources, "SIKAFINANCE"];
        }
        setCachedDensifiedSeries(ticker, chartDbFingerprint(dbSeries), series, discrepanciesCount, densifySources);
      } catch (err) {
        console.warn(
          `[charts] ${ticker} tip:`,
          err instanceof Error ? err.message : err
        );
      }
    } else if (plan.mode === "fill") {
      if (exactCache) {
        series = exactCache.series;
        seriesSourceNote = "multi_source_merged";
        discrepanciesCount = exactCache.discrepanciesCount;
        densifySources = exactCache.densifySources;
      } else {
        const densifyPromise = Promise.all([
          fetchSikafinanceCloseSeries(ticker, {
            dailyFromIso: plan.dailyFrom,
            includeAnnual: plan.fetchAnnual,
          }),
          plan.fetchRich ? fetchRichbourseCloseSeries(ticker) : Promise.resolve([]),
          plan.fetchOuestbourse && isOuestbourseSupabaseConfigured()
            ? fetchOuestboursePriceHistory(ticker)
                .then(obBarsToChartPoints)
                .catch((err) => {
                  console.warn(
                    `[charts] OuestBourse ${ticker}:`,
                    err instanceof Error ? err.message : err
                  );
                  return [] as ReturnType<typeof obBarsToChartPoints>;
                })
            : Promise.resolve([] as ReturnType<typeof obBarsToChartPoints>),
        ]).then(([sika, rich, ob]) =>
          reconcileChartSeries({
            canonical: dbSeries.map(({ time, value, volume }) => ({ time, value, volume })),
            sikafinance: adjustSeries(sika, splitActions),
            ouestbourse: adjustSeries(ob, splitActions),
            richbourse: adjustSeries(rich, splitActions),
            thresholdPercent: DISCREPANCY_THRESHOLD_PERCENT,
          })
        );

        const raced = await withTimeout(densifyPromise, CHART_DENSIFY_TIMEOUT_MS);
        if (!raced.ok) {
          console.warn(
            `[charts] ${ticker}: densification abandonnée après ${CHART_DENSIFY_TIMEOUT_MS}ms — série DB servie`
          );
          void densifyPromise
            .then((reconciled) => {
              if (
                reconciled.series.length > dbSeries.length ||
                (seriesNeedsDensification(dbSeries) &&
                  !seriesNeedsDensification(reconciled.series))
              ) {
                const densified = stripIsolatedPriceSpikes(
                  reconciled.series.map((p) => ({
                    time: p.time,
                    value: p.value,
                    volume: p.volume ?? null,
                  }))
                );
                setCachedDensifiedSeries(
                  ticker,
                  fingerprint,
                  densified,
                  reconciled.discrepancies.length,
                  reconciled.sourcesUsed.filter((s) => s !== "DB_CANONICAL")
                );
              }
            })
            .catch(() => undefined);
        } else {
          const reconciled = raced.value;
          if (
            reconciled.series.length > series.length ||
            (seriesNeedsDensification(dbSeries) && !seriesNeedsDensification(reconciled.series))
          ) {
            series = stripIsolatedPriceSpikes(
              reconciled.series.map((p) => ({
                time: p.time,
                value: p.value,
                volume: p.volume ?? null,
              }))
            ).map((p) => ({
              time: p.time,
              value: p.value,
              volume: p.volume ?? null,
            }));
            seriesSourceNote = "multi_source_merged";
            discrepanciesCount = reconciled.discrepancies.length;
            densifySources = reconciled.sourcesUsed.filter((s) => s !== "DB_CANONICAL");
            setCachedDensifiedSeries(
              ticker,
              fingerprint,
              series,
              discrepanciesCount,
              densifySources
            );
            if (reconciled.discrepancies.length > 0) {
              console.warn(
                `[charts] ${ticker}: ${reconciled.discrepancies.length} écart(s) > ${DISCREPANCY_THRESHOLD_PERCENT}% ` +
                  `(base conservée / priorité BRVM>Sika>Rich). Ex. ${reconciled.discrepancies
                    .slice(0, 3)
                    .map(
                      (d) =>
                        `${d.date}: retained ${d.retainedSource}=${d.retainedValue} vs ${d.rejectedSource}=${d.rejectedValue} (${d.deltaPercent}%)`
                    )
                    .join(" | ")}`
              );
            }
          }
        }
      }
    }
  } else if (loaded.fromCache && loaded.stale && !shouldSkipLiveDensify()) {
    // Cache chaud mais en retard : seulement le tip, la courbe historique reste `chart_series`.
    const tipped = await appendSikaTip(ticker, series, splitActions);
    if (tipped.length > series.length) {
      series = tipped;
      seriesSourceNote = "multi_source_merged";
      if (!densifySources.includes("SIKAFINANCE")) densifySources = [...densifySources, "SIKAFINANCE"];
    }
  }

  // Même sans densification : un point seed aberrant peut créer le même artefact.
  series = dedupeChartPointsByDay(
    stripIsolatedPriceSpikes(series).map((p) => ({
      time: p.time,
      value: p.value,
      volume: p.volume ?? null,
    }))
  );

  const yearsSet = new Set<number>();
  const pricesByYear: Record<number, number> = {};
  const dividendsByYear: Record<number, number> = {};
  const yearlyFromMeta = loaded.meta?.yearlyCloses;
  if (yearlyFromMeta && Object.keys(yearlyFromMeta).length > 0) {
    for (const [year, close] of Object.entries(yearlyFromMeta)) {
      const y = Number(year);
      if (Number.isFinite(y) && close > 0) {
        yearsSet.add(y);
        pricesByYear[y] = close;
      }
    }
  } else {
    for (const p of series) {
      const y = Number(p.time.slice(0, 4));
      yearsSet.add(y);
      pricesByYear[y] = p.value;
    }
  }
  const seriesLast = series[series.length - 1];
  if (seriesLast && seriesLast.value > 0) {
    const y = Number(seriesLast.time.slice(0, 4));
    if (Number.isFinite(y)) {
      yearsSet.add(y);
      pricesByYear[y] = seriesLast.value;
    }
  }
  for (const d of dividends) {
    yearsSet.add(d.year);
    const ex = d.exDate ? d.exDate.toISOString().slice(0, 10) : null;
    dividendsByYear[d.year] = adjustPerShareAmount(
      Number(d.amount),
      dividendBasisDate(d.year, ex, splitActions),
      splitActions
    );
  }
  const years = [...yearsSet].sort((a, b) => a - b);
  const metrics = applyTechnicalSignal(
    calcMetrics({
      years,
      prices: pricesByYear,
      dividends: dividendsByYear,
      per: ratio?.per != null ? Number(ratio.per) : 0,
      mktcap: ratio?.mktCap != null ? Number(ratio.mktCap) : undefined,
      sector: company.sector?.name,
      closes: series,
    }),
    series
  );

  const lastDb = dbSeries[dbSeries.length - 1] ?? null;
  const dbSources = [
    ...new Set([
      ...dbSeries.map((p) => p.source),
      ...(loaded.meta?.sources ?? []),
    ]),
  ];
  const historyFirstDate = loaded.meta?.historyFirstDate ?? series[0]?.time ?? null;
  const historyLastDate = loaded.meta?.historyLastDate ?? series[series.length - 1]?.time ?? null;
  const historyPoints = loaded.meta?.historyPoints ?? series.length;
  const windowed = applyChartSeriesWindow(series, windowQuery);
  const last = series[series.length - 1] ?? null;
  const prev = series.length >= 2 ? series[series.length - 2]! : null;
  const splitAcross = last && prev ? splitBetween(splitActions, prev.time, last.time) : false;
  const metaCoversLast = loaded.meta?.historyLastDate === last?.time;
  const computedDay =
    last && prev && prev.value > 0
      ? Math.round(((last.value - prev.value) / prev.value) * 10000) / 100
      : null;
  const official = loaded.officialDayChangePercent;
  const officialInCollar = official != null && Math.abs(official) <= 8;
  const dayChange = splitAcross
    ? officialInCollar
      ? official
      : computedDay
    : metaCoversLast && loaded.meta?.dayChangePercent != null
      ? loaded.meta.dayChangePercent
      : (official ?? computedDay);
  const impliedAbs =
    splitAcross && officialInCollar && last && official != null
      ? Math.round((last.value - last.value / (1 + official / 100)) * 100) / 100
      : null;
  const dayChangeAbs =
    impliedAbs ??
    (!splitAcross && metaCoversLast && loaded.meta?.dayChangeAbs != null
      ? loaded.meta.dayChangeAbs
      : last && prev
        ? Math.round((last.value - prev.value) * 100) / 100
        : null);

  let change1Y: number | null =
    metaCoversLast && loaded.meta?.change1YPercent != null ? loaded.meta.change1YPercent : null;
  if (change1Y == null && last) {
    const target = new Date(last.time);
    target.setUTCFullYear(target.getUTCFullYear() - 1);
    const targetIso = target.toISOString().slice(0, 10);
    let ref = series[0]!;
    for (const p of series) {
      if (p.time <= targetIso) ref = p;
      else break;
    }
    if (ref.value > 0) change1Y = Math.round(((last.value - ref.value) / ref.value) * 10000) / 100;
  }

  const windowStart = windowed.series[0]?.time;
  const intervalHint = (windowQuery.interval ?? "1D") as CandleInterval;
  let lookback: typeof series = [];
  let lookbackExhausted = windowed.range === "MAX";
  if (windowStart && windowed.range !== "MAX") {
    const sliced = sliceContiguousLookback(series, windowStart, {
      maxDays: lookbackDaysForInterval(intervalHint),
      maxPoints: 800,
    });
    lookback = sliced.points;
    lookbackExhausted = sliced.exhausted;
  }

  if (!loaded.fromCache || loaded.stale) {
    scheduleChartCacheFill(ticker);
  }

  return apiSuccess(
    {
      ticker: company.ticker,
      name: company.name,
      color: company.color,
      country: company.country.name,
      countryFlag: company.country.flagEmoji,
      sector: company.sector.name,
      series: windowed.series.map(({ time, value, volume }) => ({ time, value, volume })),
      lookback: (viewer.gated ? [] : lookback).map(({ time, value, volume }) => ({ time, value, volume })),
      fundamentals: {
        per: viewer.gated ? null : ratio?.per != null ? Number(ratio.per) : null,
        mktCapMds: ratio?.mktCap != null ? Number(ratio.mktCap) : null,
        dividendYieldPercent:
          typeof metrics.dividendYieldPercent === "number"
            ? metrics.dividendYieldPercent
            : metrics.dividendYieldPercent === "0"
              ? 0
              : Number(metrics.dividendYieldPercent) || null,
      },
      stats: {
        lastClose: last?.value ?? null,
        lastDate: last?.time ?? null,
        firstDate: windowed.series[0]?.time ?? historyFirstDate,
        points: windowed.series.length,
        historyPoints: viewer.gated ? windowed.series.length : historyPoints,
        historyFirstDate: viewer.gated ? (windowed.series[0]?.time ?? historyFirstDate) : historyFirstDate,
        historyLastDate,
        range: windowed.range,
        from: windowed.from,
        to: windowed.to,
        lookbackExhausted: viewer.gated ? true : lookbackExhausted,
        rangeCapped: Boolean(capped.capped),
        dayChangePercent: dayChange,
        dayChangeAbs,
        change1YPercent: change1Y,
        lastVolume: last?.volume ?? null,
        source: lastDb?.source ?? null,
        seriesSources: dbSources,
        seriesEnriched:
          seriesSourceNote === "multi_source_merged" || dbSources.length > 1,
        seriesCache: {
          hit: loaded.fromCache,
          rangeKey: loaded.cacheRangeKey,
          stale: loaded.stale,
        },
        reconciliation: {
          thresholdPercent: DISCREPANCY_THRESHOLD_PERCENT,
          discrepanciesCount,
          densifySources,
          priority: ["BRVM_OFFICIEL", "SIKAFINANCE", "RICHBOURSE"],
        },
      },
      corporateActions: splitActions
        .filter((action) => action.adjustPrices)
        .map((action) => ({ effectiveDate: action.effectiveDate, label: action.label })),
      ...(viewer.gated
        ? {}
        : {
            analysis: {
              signalLabel: metrics.signal.label,
              signalColor: metrics.signal.color,
              score: metrics.score,
              technicalScore: metrics.technicalScore,
              fundamentalScore: metrics.fundamentalScore,
              confidence: metrics.confidence,
              signalSummary: metrics.signalSummary,
              technical: metrics.technical,
              horizonScores: metrics.horizonScores,
              riskTier: metrics.riskAnalysis.riskTier,
              riskScore: metrics.riskAnalysis.riskScore,
            },
          }),
    },
    {
      // Corps différent selon la session (fenêtre, analyse) : pas de cache CDN.
      headers: privateCacheHeaders(),
    }
  );
}

function scheduleChartCacheFill(ticker: string): void {
  void refreshChartSeries({
    symbols: [ticker],
    kinds: ["COMPANY"],
    timeBudgetMs: 12_000,
  }).catch(() => undefined);
}
