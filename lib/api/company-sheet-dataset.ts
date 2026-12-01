// Agrégat fiche société /actions/[ticker]

import { companyUniqueWhere } from "@/lib/markets/company-lookup";
import { prisma } from "@/lib/prisma";
import { getCompaniesFullDataset, type CompanyFullDataset } from "@/lib/api/companies-full-dataset";
import { calcMetrics, type CalcMetricsResult } from "@/lib/calc/calc-metrics";
import { latestDividendYear } from "@/lib/calc/dividend-year";
import { getMarketSparkSeriesByTicker } from "@/lib/api/market-spark-series";
import { analyzePriceHistoryCached } from "@/lib/technical-analysis/cache";
import {
  patchFromAnalysis,
  technicalSignalPatch,
  type TechnicalSignalPatch,
} from "@/lib/technical-analysis/apply-signal";
import type { TechnicalAnalysis } from "@/lib/technical-analysis/types";
import { pricesSyncedToLatestClose } from "@/lib/calc/sync-prices-to-closes";
import {
  adjustPerShareAmount,
  dividendBasisDate,
  markersFor,
  restateSharesOutstanding,
  splitBetween,
} from "@/lib/corporate-actions/adjust";
import type { AdjustmentAction } from "@/lib/corporate-actions/types";
import { computeFinancialHealth, type FinancialHealth } from "@/lib/calc/financial-health";
import type { ChartClosePoint } from "@/lib/charts/indicators";
import { loadCompanyChartSeries } from "@/lib/charts/load-company-chart-series";
import { seriesWithAnnualFallback } from "@/lib/charts/sparse-series";
import { computeAverageDailyVolume } from "@/lib/charts/chart-indicators";
import {
  loadEnrichedDividendsForCompany,
  type EnrichedDividendRow,
} from "@/lib/api/dividend-enrichment";
import {
  fetchOuestbourseFinancialsAnnual,
  isOuestbourseSupabaseConfigured,
} from "@/lib/ingestion/connectors/ouestbourse_supabase";
import { companyDocumentKind, type CompanyDocumentKind } from "@/lib/ingestion/document-kinds";
import { parseOutlook, type OutlookSynthesis } from "@/lib/outlook/synthesis";
import { mergeIncomeRowsBySource } from "@/lib/fundamental/income-merge";
import { collapseCanonicalRatios, type AnnualRatioPoint, type RatioHistoryRow } from "@/lib/fundamental/ratio-history";

function mdFromFcfa(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v) || v === 0) return null;
  return Math.round((v / 1_000_000_000) * 100) / 100;
}

function hasAnyIncome(p: AnnualIncomePoint): boolean {
  return p.revenue != null || p.netIncome != null || p.operatingIncome != null;
}

async function loadIncomeStatementSeries(
  companyId: string | undefined,
  ticker: string
): Promise<AnnualIncomePoint[]> {
  const byYear = new Map<number, AnnualIncomePoint>();

  if (companyId) {
    try {
      const rows = await prisma.$queryRaw<
        Array<{
          year: number;
          source: string | null;
          revenue: unknown;
          net_income: unknown;
          operating_income: unknown;
        }>
      >`
        SELECT year, source::text AS source, revenue, net_income, operating_income
        FROM financial_ratios
        WHERE company_id = ${companyId}
          AND is_canonical = true
          AND (revenue IS NOT NULL OR net_income IS NOT NULL OR operating_income IS NOT NULL)
        ORDER BY year ASC
      `;
      // Plusieurs lignes canoniques possibles par année (ex. SIKAFINANCE + MANUEL) :
      // fusion champ par champ selon la priorité des sources, au lieu d'écraser.
      const merged = mergeIncomeRowsBySource(
        rows.map((r) => ({
          year: Number(r.year),
          source: r.source,
          revenue: r.revenue,
          netIncome: r.net_income,
          operatingIncome: r.operating_income,
        }))
      );
      for (const p of merged) byYear.set(p.year, p);
    } catch {
      // Colonnes absentes ou client Prisma non régénéré : repli OB ci-dessous.
    }
  }

  // Repli : comptes annuels OB (documents BRVM) si la base locale est vide ou lacunaire.
  if (isOuestbourseSupabaseConfigured()) {
    try {
      const annuals = await fetchOuestbourseFinancialsAnnual(ticker);
      for (const a of annuals) {
        const existing = byYear.get(a.year);
        const revenue = mdFromFcfa(a.revenue ?? a.net_banking_income);
        const netIncome = mdFromFcfa(a.net_income);
        const operatingIncome = mdFromFcfa(a.operating_income ?? a.gross_operating_income);
        const point: AnnualIncomePoint = {
          year: a.year,
          revenue: existing?.revenue ?? revenue,
          netIncome: existing?.netIncome ?? netIncome,
          operatingIncome: existing?.operatingIncome ?? operatingIncome,
        };
        if (hasAnyIncome(point)) byYear.set(a.year, point);
      }
    } catch {
      // Best-effort : N/D côté UI si la source est indisponible.
    }
  }

  return [...byYear.values()].filter(hasAnyIncome).sort((a, b) => a.year - b.year);
}

function ratioNumber(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Historique canonique de la société affichée. Échec de lecture → liste vide (N/D), jamais une valeur inventée. */
async function loadCanonicalRatioHistory(companyId: string | undefined): Promise<AnnualRatioPoint[]> {
  if (!companyId) return [];
  try {
    const rows = await prisma.financialRatio.findMany({
      where: { companyId, isCanonical: true },
      select: {
        year: true,
        source: true,
        per: true,
        pbRatio: true,
        roe: true,
        netMargin: true,
        debtRatio: true,
        revenueGrowth: true,
        fcf: true,
      },
    });
    const mapped: RatioHistoryRow[] = rows.map((row) => ({
      year: row.year,
      source: row.source,
      per: ratioNumber(row.per),
      pbRatio: ratioNumber(row.pbRatio),
      roe: ratioNumber(row.roe),
      netMargin: ratioNumber(row.netMargin),
      debtRatio: ratioNumber(row.debtRatio),
      revenueGrowth: ratioNumber(row.revenueGrowth),
      fcf: ratioNumber(row.fcf),
    }));
    return collapseCanonicalRatios(mapped);
  } catch {
    return [];
  }
}

export interface SheetPerformance {
  oneMonth: number | null;
  threeMonths: number | null;
  ytd: number | null;
  oneYear: number | null;
  fiveYears: number | null;
}

export interface SheetKeyRow {
  label: string;
  current: string;
  previous: string;
  variation: string;
}

/** Comptes annuels (Md FCFA) pour le graphe CA / résultats. */
export interface AnnualIncomePoint {
  year: number;
  /** Chiffre d'affaires (Md FCFA), ou null si N/D. */
  revenue: number | null;
  /** Résultat net (Md FCFA), ou null si N/D. */
  netIncome: number | null;
  /** Résultat d'exploitation (Md FCFA), ou null si N/D. */
  operatingIncome: number | null;
}

export interface CompanySheetPayload {
  company: CompanyFullDataset;
  /** Toutes les sociétés (pour Comparaison sur la fiche). */
  peers: CompanyFullDataset[];
  years: number[];
  metrics: CalcMetricsResult;
  /** Confiance du score qualité, avant remplacement par la confiance du signal technique. */
  qualityConfidence: CalcMetricsResult["confidence"];
  /** Analyse technique de la série affichée (signal, zones, scénarios). */
  technicalAnalysis: TechnicalAnalysis;
  /** Signaux techniques des pairs (comparaison). Le score reste celui de calcMetrics. */
  signalPatches: Record<string, TechnicalSignalPatch>;
  health: FinancialHealth;
  series: ChartClosePoint[];
  /** Série lue dans `chart_series` (même base que le graphe détaillé). */
  seriesFromChartCache: boolean;
  /** `chart_series` présent mais en retard sur la dernière clôture canonique. */
  seriesCacheStale: boolean;
  /** Marqueurs de fractionnement (libellé déjà formulé, ex. « Fractionnement 1:10 le 26/10/2026 »). */
  splitMarkers: Array<{ effectiveDate: string; label: string }>;
  performance: SheetPerformance;
  keyRows: SheetKeyRow[];
  sessionDate: string | null;
  dayChangePercent: number | null;
  dayChangeAbs: number | null;
  /** ISIN si connu en base (ex. enrichissement Sikafinance). */
  isin: string | null;
  /** Description activité si connue. */
  description: string | null;
  /** Date d'introduction en bourse (YYYY-MM-DD) ou null. */
  listedSince: string | null;
  /** Profil étendu (téléphone, dirigeants, actionnaires…). */
  profileMeta: CompanyProfileMeta | null;
  /** Synthèse sourcée des perspectives d'avenir (profile_meta.brvmOutlook) ; null = non chargée. */
  outlook: OutlookSynthesis | null;
  documents: CompanyDocumentRow[];
  events: CompanyEventRow[];
  news: CompanyNewsRow[];
  /** Dividendes avec dates de détachement / paiement si connues. */
  dividendSchedule: EnrichedDividendRow[];
  /** Série annuelle CA / résultat net / résultat d'exploitation (Md FCFA). */
  incomeStatement: AnnualIncomePoint[];
  /** Ratios canoniques par exercice (PER, PBR, ROE…), une ligne par année. */
  ratioHistory: AnnualRatioPoint[];
}

function stripOutlook(meta: CompanyProfileMeta | null): CompanyProfileMeta | null {
  if (!meta || typeof meta !== "object" || !("brvmOutlook" in meta)) return meta;
  const { brvmOutlook: _omitted, ...rest } = meta as CompanyProfileMeta & { brvmOutlook?: unknown };
  void _omitted;
  return rest;
}

export interface CompanyProfileMeta {
  phone?: string | null;
  fax?: string | null;
  address?: string | null;
  directors?: string | null;
  /** Direction générale (CEO), ex. « Sékou DRAME ». */
  ceo?: string | null;
  /** Présidence du conseil, ex. « Orange AMEA ». */
  chairman?: string | null;
  /** Industrie BRVM, ex. « TELECOMMUNICATION ». */
  industry?: string | null;
  website?: string | null;
  /** Date d'introduction ISO (YYYY-MM-DD). */
  listingDate?: string | null;
  sharesOutstanding?: number | null;
  floatPercent?: number | null;
  valuationLabel?: string | null;
  shareholders?: Array<{ name: string; percent: number | null }>;
  shareholdersAsOf?: string | null;
  source?: string;
  fetchedAt?: string;
}

export interface CompanyDocumentRow {
  id: string;
  title: string | null;
  filename: string | null;
  url: string;
  docType: string | null;
  periodLabel: string | null;
  publishedAt: string | null;
  sourceName: string;
  /** Publication de résultats / états financiers (filtre onglet Documents). */
  kind: CompanyDocumentKind;
}

export interface CompanyEventRow {
  id: string;
  title: string;
  eventDate: string;
  endDate: string | null;
  comment: string | null;
  sourceName: string;
}

export interface CompanyNewsRow {
  id: string;
  title: string;
  url: string;
  publishedAt: string;
  sourceName: string;
}

function pctChange(from: number | null | undefined, to: number | null | undefined): number | null {
  if (from == null || to == null || !from || !to || !Number.isFinite(from) || !Number.isFinite(to)) {
    return null;
  }
  return Math.round(((to - from) / from) * 1000) / 10;
}

function fmtVariation(from: number | null | undefined, to: number | null | undefined): string {
  const v = pctChange(from, to);
  if (v == null) return "N/D";
  return `${v >= 0 ? "+" : ""}${v}%`;
}

function findClosest(series: ChartClosePoint[], targetIso: string): ChartClosePoint | null {
  let best: ChartClosePoint | null = null;
  for (const p of series) {
    if (p.time <= targetIso) best = p;
    else break;
  }
  return best;
}

export function computeSheetPerformance(series: ChartClosePoint[], asOf = new Date()): SheetPerformance {
  if (series.length < 2) {
    return { oneMonth: null, threeMonths: null, ytd: null, oneYear: null, fiveYears: null };
  }
  const last = series[series.length - 1]!;
  const shift = (days: number) => {
    const d = new Date(asOf);
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  };
  const ytdIso = `${asOf.getUTCFullYear()}-01-01`;
  const five = new Date(asOf);
  five.setUTCFullYear(five.getUTCFullYear() - 5);

  return {
    oneMonth: pctChange(findClosest(series, shift(30))?.value ?? 0, last.value),
    threeMonths: pctChange(findClosest(series, shift(90))?.value ?? 0, last.value),
    ytd: pctChange(findClosest(series, ytdIso)?.value ?? 0, last.value),
    oneYear: pctChange(findClosest(series, shift(365))?.value ?? 0, last.value),
    fiveYears: pctChange(findClosest(series, five.toISOString().slice(0, 10))?.value ?? 0, last.value),
  };
}

function buildKeyRows(
  company: CompanyFullDataset,
  years: number[],
  metrics: CalcMetricsResult,
  avgDailyVolume: number | null
): SheetKeyRow[] {
  const withPrice = years.filter((y) => (company.prices[y] ?? 0) > 0);
  const y0 = withPrice[withPrice.length - 1];
  const y1 = withPrice[withPrice.length - 2];
  const fmt = (n: number | null | undefined, suffix = "") =>
    n == null || !Number.isFinite(n) || n === 0 ? "N/D" : `${n.toLocaleString("fr-FR")}${suffix}`;
  const fmtPct = (n: number | null | undefined) =>
    n == null || !Number.isFinite(n) ? "N/D" : `${n.toFixed(2).replace(".", ",")}%`;
  const fmtRatio = (n: number | null | undefined) =>
    n == null || !Number.isFinite(n) ? "N/D" : n.toFixed(2).replace(".", ",");

  const price0 = y0 ? company.prices[y0] : 0;
  const price1 = y1 ? company.prices[y1] : 0;
  const isBank = /banque/i.test(company.sector ?? "");
  // Le dividende est rangé par exercice (2025 = versé en 2026) alors que le cours le
  // plus récent est celui de l'année civile en cours : chercher le dernier exercice
  // enregistré (année du cours ou la précédente), comme calcMetrics. Sans ce repli,
  // « Dividende / action » et « Rendement » restaient N/D sur toutes les fiches.
  const d0 = latestDividendYear(company.dividends, y0);
  const d1 = d0 != null ? latestDividendYear(company.dividends, d0 - 1) : null;
  const div0 = d0 != null ? company.dividends[d0]! : null;
  const div1 = d1 != null ? company.dividends[d1]! : null;
  const yield0 = price0 > 0 && div0 != null ? (div0 / price0) * 100 : null;
  const yield1 = price1 > 0 && div1 != null ? (div1 / price1) * 100 : null;
  const fmtDiv = (amount: number | null, year: number | null) =>
    amount == null || year == null
      ? "N/D"
      : amount === 0
        ? `Pas de dividende (ex. ${year})`
        : `${amount.toLocaleString("fr-FR")} FCFA (ex. ${year})`;

  const rows: SheetKeyRow[] = [
    {
      label: `Cours de clôture${y0 ? ` (${y0})` : ""}`,
      current: fmt(price0, " FCFA"),
      previous: fmt(price1, " FCFA"),
      variation: fmtVariation(price1, price0),
    },
    {
      label: "Dividende / action",
      current: fmtDiv(div0, d0),
      previous: fmtDiv(div1, d1),
      variation: div0 != null && div1 != null && div0 > 0 && div1 > 0 ? fmtVariation(div1, div0) : "—",
    },
    {
      label: "Rendement dividende",
      current: yield0 != null ? `${yield0.toFixed(2).replace(".", ",")}%` : "N/D",
      previous: yield1 != null ? `${yield1.toFixed(2).replace(".", ",")}%` : "N/D",
      variation: fmtVariation(yield1, yield0),
    },
    {
      label: "PER",
      current: company.per > 0 ? company.per.toFixed(2).replace(".", ",") : "N/D",
      previous: company.prevPer != null && company.prevPer > 0 ? company.prevPer.toFixed(2).replace(".", ",") : "N/D",
      variation: fmtVariation(company.prevPer, company.per > 0 ? company.per : null),
    },
    {
      label: "Capitalisation",
      current: company.mktcap > 0 ? `${company.mktcap.toLocaleString("fr-FR")} Md` : "N/D",
      previous:
        company.prevMktcap != null && company.prevMktcap > 0
          ? `${company.prevMktcap.toLocaleString("fr-FR")} Md`
          : "N/D",
      variation: fmtVariation(company.prevMktcap, company.mktcap > 0 ? company.mktcap : null),
    },
    {
      label: "ROE",
      current: fmtPct(company.roe),
      previous: fmtPct(company.prevRoe),
      variation: fmtVariation(company.prevRoe, company.roe),
    },
    {
      label: "Marge nette",
      current: fmtPct(company.netMargin),
      previous: fmtPct(company.prevNetMargin),
      variation: fmtVariation(company.prevNetMargin, company.netMargin),
    },
    {
      label: "Ratio d'endettement",
      // Banques : dette financière ÷ capitaux propres non pertinent (les dépôts sont le métier).
      current: company.debtRatio == null && isBank ? "Non applicable (banque)" : fmtPct(company.debtRatio),
      previous: company.prevDebtRatio == null && isBank ? "—" : fmtPct(company.prevDebtRatio),
      variation: isBank && company.debtRatio == null ? "—" : fmtVariation(company.prevDebtRatio, company.debtRatio),
    },
    {
      label: "Price-to-Book",
      current: fmtRatio(company.pbRatio),
      previous: fmtRatio(company.prevPbRatio),
      variation: fmtVariation(company.prevPbRatio, company.pbRatio),
    },
    {
      label: "Croissance CA",
      current: fmtPct(company.revenueGrowth),
      previous: fmtPct(company.prevRevenueGrowth),
      variation: fmtVariation(company.prevRevenueGrowth, company.revenueGrowth),
    },
    {
      label: "Free Cash Flow",
      current: company.fcf != null && Number.isFinite(company.fcf) ? `${company.fcf.toLocaleString("fr-FR")} Md` : "N/D",
      previous:
        company.prevFcf != null && Number.isFinite(company.prevFcf)
          ? `${company.prevFcf.toLocaleString("fr-FR")} Md`
          : "N/D",
      variation: fmtVariation(company.prevFcf, company.fcf),
    },
    {
      label: "Volume moyen (20 j)",
      current:
        avgDailyVolume != null && avgDailyVolume > 0
          ? avgDailyVolume.toLocaleString("fr-FR")
          : "N/D",
      previous: "N/D",
      variation: "N/D",
    },
    {
      label: "Score d'analyse",
      current: `${metrics.score}/100`,
      previous: "N/D",
      variation: "N/D",
    },
  ];
  return rows;
}

function fmtMd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "N/D";
  return `${n.toLocaleString("fr-FR")} Md`;
}

function incomeStatementKeyRows(income: AnnualIncomePoint[]): SheetKeyRow[] {
  if (income.length === 0) {
    return [
      {
        label: "Chiffre d'affaires",
        current: "N/D",
        previous: "N/D",
        variation: "N/D",
      },
      {
        label: "Résultat d'exploitation",
        current: "N/D",
        previous: "N/D",
        variation: "N/D",
      },
      {
        label: "Résultat net",
        current: "N/D",
        previous: "N/D",
        variation: "N/D",
      },
    ];
  }
  const last = income[income.length - 1]!;
  const prev = income.length >= 2 ? income[income.length - 2]! : null;
  return [
    {
      label: `Chiffre d'affaires (${last.year})`,
      current: fmtMd(last.revenue),
      previous: fmtMd(prev?.revenue),
      variation: fmtVariation(prev?.revenue, last.revenue),
    },
    {
      label: "Résultat d'exploitation",
      current: fmtMd(last.operatingIncome),
      previous: fmtMd(prev?.operatingIncome),
      variation: fmtVariation(prev?.operatingIncome, last.operatingIncome),
    },
    {
      label: "Résultat net",
      current: fmtMd(last.netIncome),
      previous: fmtMd(prev?.netIncome),
      variation: fmtVariation(prev?.netIncome, last.netIncome),
    },
  ];
}

export async function getCompanySheetPayload(ticker: string): Promise<CompanySheetPayload | null> {
  const t = ticker.toUpperCase();
  const dataset = await getCompaniesFullDataset();
  const company = dataset.companies.find((c) => c.ticker === t);
  if (!company) return null;
  const sparkPromise = getMarketSparkSeriesByTicker().catch(
    () => ({}) as Record<string, ChartClosePoint[]>
  );

  let dbCompany: {
    id: string;
    isin: string | null;
    description: string | null;
    listedSince: Date | null;
    profileMeta: unknown;
  } | null = null;
  try {
    // Fiche BRVM : clé (place, ticker), le ticker seul n'est plus unique (0.2).
    dbCompany = await prisma.company.findUnique({
      where: companyUniqueWhere("BRVM", t),
      select: { id: true, isin: true, description: true, listedSince: true, profileMeta: true },
    });
  } catch {
    dbCompany = null;
  }

  const chartLoad = dbCompany
    ? loadCompanyChartSeries({
        companyId: dbCompany.id,
        ticker: t,
        rangeParam: "MAX",
      })
    : null;

  const [docRows, eventRows, newsRows] = dbCompany
    ? await Promise.all([
        prisma.companyDocument.findMany({
          where: { companyId: dbCompany.id },
          orderBy: [{ publishedAt: "desc" }, { filename: "asc" }],
          take: 100,
        }),
        prisma.companyEvent.findMany({
          where: { companyId: dbCompany.id },
          orderBy: { eventDate: "desc" },
          take: 40,
        }),
        prisma.newsArticle.findMany({
          where: { companyId: dbCompany.id },
          orderBy: { publishedAt: "desc" },
          take: 20,
          select: { id: true, title: true, url: true, publishedAt: true, sourceName: true },
        }),
      ])
    : [[], [], []];

  let series: ChartClosePoint[] = [];
  let seriesFromChartCache = false;
  let seriesCacheStale = false;
  let officialDayChangePercent: number | null = null;
  let corporateActions: AdjustmentAction[] = [];
  if (chartLoad) {
    // Même chargeur que GET /api/charts : `chart_series` d'abord, sinon clôtures canoniques.
    const loaded = await chartLoad;
    corporateActions = loaded.corporateActions;
    series = loaded.series;
    // Affichage immédiat dès 1 point. Le refetch client (densify) ne
    // s'arrête que lorsque le cache couvre au moins 2 séances.
    seriesFromChartCache = loaded.fromCache && loaded.series.length >= 2;
    seriesCacheStale = loaded.stale;
    officialDayChangePercent = loaded.officialDayChangePercent;
  }

  // Repli annuel seulement s'il n'y a aucun cours (cache + canonique vides).
  // Une série courte ne doit pas être remplacée par un 31/12 qui masquerait
  // la séance réelle, ni jetée parce qu'elle a moins de 2 points.
  if (series.length === 0) {
    series = seriesWithAnnualFallback(
      series,
      dataset.years
        .filter((y) => (company.prices[y] ?? 0) > 0)
        .map((y) => ({
          time: `${y}-12-31`,
          value: company.prices[y]!,
          volume: null,
        }))
    );
    seriesFromChartCache = false;
    seriesCacheStale = false;
  }

  const qualityMetrics = calcMetrics({
    years: dataset.years,
    prices: pricesSyncedToLatestClose(company.prices, series, company.priceAsOf),
    dividends: company.dividends,
    per: company.per,
    mktcap: company.mktcap,
    sector: company.sector,
    closes: series,
  });
  const technicalAnalysis = analyzePriceHistoryCached(series);
  const ownPatch = patchFromAnalysis(technicalAnalysis, qualityMetrics.score);
  const metrics: CalcMetricsResult = {
    ...qualityMetrics,
    signal: ownPatch.signal,
    confidence: ownPatch.confidence,
    signalSummary: ownPatch.signalSummary,
    signalReasons: ownPatch.signalReasons,
  };
  const health = computeFinancialHealth(qualityMetrics, company.per);
  const avgDailyVolume = computeAverageDailyVolume(series, 20);

  const last = series[series.length - 1] ?? null;
  const prev = series.length >= 2 ? series[series.length - 2]! : null;
  const splitAcross = last && prev ? splitBetween(corporateActions, prev.time, last.time) : false;
  const seriesDayChange =
    last && prev && prev.value > 0
      ? Math.round(((last.value - prev.value) / prev.value) * 10000) / 100
      : null;
  const officialInCollar =
    officialDayChangePercent != null && Math.abs(officialDayChangePercent) <= 8;
  const dayChangePercent = splitAcross
    ? officialInCollar
      ? officialDayChangePercent
      : seriesDayChange
    : (officialDayChangePercent ?? seriesDayChange);
  const impliedAbs =
    splitAcross && officialInCollar && last && officialDayChangePercent != null
      ? Math.round((last.value - last.value / (1 + officialDayChangePercent / 100)) * 100) / 100
      : null;
  const dayChangeAbs =
    impliedAbs ??
    (last && prev ? Math.round((last.value - prev.value) * 100) / 100 : null);

  const [rawDividends, incomeStatement, ratioHistory] = await Promise.all([
    dbCompany ? loadEnrichedDividendsForCompany(dbCompany.id) : Promise.resolve([]),
    loadIncomeStatementSeries(dbCompany?.id, t),
    loadCanonicalRatioHistory(dbCompany?.id),
  ]);
  const dividendSchedule = rawDividends.map((row) => ({
    ...row,
    amount: adjustPerShareAmount(
      row.amount,
      dividendBasisDate(row.year, row.exDate, corporateActions),
      corporateActions
    ),
  }));
  const outlook = parseOutlook(dbCompany?.profileMeta, "brvmOutlook");
  // La synthèse est analysée côté serveur : on ne renvoie pas sa version brute au navigateur.
  const rawProfile = stripOutlook((dbCompany?.profileMeta as CompanyProfileMeta | null) ?? null);
  const sharesOutstanding = restateSharesOutstanding(rawProfile?.sharesOutstanding, corporateActions);
  const profileMeta = rawProfile
    ? { ...rawProfile, sharesOutstanding: sharesOutstanding ?? rawProfile.sharesOutstanding ?? null }
    : null;
  const splitMarkers = markersFor(corporateActions);
  const spark = await sparkPromise;
  const signalPatches: Record<string, TechnicalSignalPatch> = { [t]: ownPatch };
  for (const peer of dataset.companies) {
    if (peer.ticker === t) continue;
    const peerCloses = spark[peer.ticker];
    const peerScore = calcMetrics({
      years: dataset.years,
      prices: peer.prices,
      dividends: peer.dividends,
      per: peer.per,
      mktcap: peer.mktcap,
      sector: peer.sector,
      closes: peerCloses,
    }).score;
    signalPatches[peer.ticker] = technicalSignalPatch(peerScore, peerCloses);
  }

  return {
    company,
    peers: dataset.companies,
    years: dataset.years,
    metrics,
    qualityConfidence: qualityMetrics.confidence,
    technicalAnalysis,
    signalPatches,
    health,
    series,
    seriesFromChartCache,
    seriesCacheStale,
    splitMarkers,
    performance: computeSheetPerformance(series),
    keyRows: [...buildKeyRows(company, dataset.years, metrics, avgDailyVolume), ...incomeStatementKeyRows(incomeStatement)],
    sessionDate: last?.time ?? null,
    dayChangePercent,
    dayChangeAbs,
    isin: dbCompany?.isin ?? null,
    description: dbCompany?.description ?? null,
    listedSince: dbCompany?.listedSince
      ? dbCompany.listedSince.toISOString().slice(0, 10)
      : ((dbCompany?.profileMeta as CompanyProfileMeta | null)?.listingDate ?? null),
    profileMeta,
    outlook,
    documents: [...docRows]
      .sort((a, b) => {
        if (!a.publishedAt && !b.publishedAt) {
          return (a.filename ?? "").localeCompare(b.filename ?? "", "fr");
        }
        if (!a.publishedAt) return 1;
        if (!b.publishedAt) return -1;
        return b.publishedAt.getTime() - a.publishedAt.getTime();
      })
      .map((d) => ({
      id: d.id,
      title: d.title,
      filename: d.filename,
      url: d.url,
      docType: d.docType,
      periodLabel: d.periodLabel,
      publishedAt: d.publishedAt ? d.publishedAt.toISOString().slice(0, 10) : null,
      sourceName: d.sourceName,
      kind: companyDocumentKind({
        docType: d.docType,
        title: d.title,
        filename: d.filename,
        periodLabel: d.periodLabel,
      }),
    })),
    events: eventRows.map((e) => ({
      id: e.id,
      title: e.title,
      eventDate: e.eventDate.toISOString().slice(0, 10),
      endDate: e.endDate ? e.endDate.toISOString().slice(0, 10) : null,
      comment: e.comment,
      sourceName: e.sourceName,
    })),
    news: newsRows.map((n) => ({
      id: n.id,
      title: n.title,
      url: n.url,
      publishedAt: n.publishedAt.toISOString(),
      sourceName: n.sourceName,
    })),
    dividendSchedule,
    incomeStatement,
    ratioHistory,
  };
}
