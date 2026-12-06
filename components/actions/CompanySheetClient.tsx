"use client";

// Fiche société premium — alignée captures OuestBourse (étape 20).

import CompanyMark from "@/components/ui/CompanyMark";
import GrahamValuationSection from "@/components/valuation/GrahamValuationSection";
import ValuationScoreCompare from "@/components/valuation/ValuationScoreCompare";
import { toValuationLite, valuationScoreForRow } from "@/lib/valuation/view";
import type { CompanyValuationProp } from "@/lib/valuation/sheet";
import LockedTeaser from "@/components/entitlements/LockedTeaser";
import { isLockedChartRange } from "@/lib/entitlements/chart-cap";
import ScoreBadge from "@/components/ui/ScoreBadge";
import SignalBadge from "@/components/ui/SignalBadge";
import ConfidenceDot from "@/components/ui/ConfidenceDot";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  Bar,
  LineChart,
  Line,
  ComposedChart,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  ReferenceLine,
} from "recharts";
import { useI18n } from "@/components/i18n/I18nProvider";
import { localizeSplitLabel } from "@/lib/i18n/split-label";
import type { FormatApi } from "@/lib/i18n/format";
import { C } from "@/lib/theme/colors";
import { usePersistedState } from "@/lib/ui/use-persisted-state";
import type {
  CompanyEventRow,
  CompanyNewsRow,
  CompanySheetPayload,
} from "@/lib/api/company-sheet-dataset";
import type { ChartClosePoint } from "@/lib/charts/indicators";
import { rangeFilter, type ChartRange } from "@/lib/charts/indicators";
import { downsampleLttb } from "@/lib/charts/downsample";
import { companyChartApiPath, lastPointAsOf } from "@/lib/charts/chart-window";
import { chartDisplayNeedsRefresh } from "@/lib/charts/chart-series-cache";
import { flatPriceBounds } from "@/lib/charts/sparse-series";
import { overlayLatestClose, seriesBehindLatest } from "@/lib/charts/overlay-latest-close";
import { useLiveQuotes } from "@/lib/ui/use-live-quotes";
import type { LatestQuote } from "@/lib/quotes/types";
import {
  computeWindowChange,
  formatWindowChangePercent,
} from "@/lib/charts/window-change";
import OverviewPriceChart from "@/components/actions/OverviewPriceChart";
import OutlookSynthesisCard from "./OutlookSynthesisCard";
import FundamentalAnalysisPanel from "./FundamentalAnalysisPanel";
import FilterableSheetTable from "@/components/actions/FilterableSheetTable";
import ShareholdingPanel from "@/components/actions/ShareholdingPanel";
import { trackFeature } from "@/components/analytics/track-client";
import LazyChartWorkbench, { prefetchChartWorkbench } from "@/components/charts/LazyChartWorkbench";
import dynamic from "next/dynamic";
import DataFreshness from "@/components/market/DataFreshness";
import WatchStar from "@/components/watchlist/WatchStar";
import SkeletonBlock from "@/components/ui/SkeletonBlock";

import TechnicalAnalysisPanel from "@/components/actions/TechnicalAnalysisPanel";
import { chartLevelLines } from "@/lib/technical-analysis/chart-lines";
import { analyzePriceHistory } from "@/lib/technical-analysis/analyze";
import type { TechnicalAnalysis } from "@/lib/technical-analysis/types";
import PortfolioTickerAction from "@/components/portfolio/PortfolioTickerAction";
import TickerAlertButton from "@/components/notifications/TickerAlertButton";
import ChangeValue from "@/components/ui/ChangeValue";
import EducationTermLink from "@/components/education/EducationTermLink";
import SheetTermLabel from "@/components/actions/SheetTermLabel";
import {
  OVERVIEW_KEY_TERM_SLUGS,
  educationSlugForRiskPillar,
} from "@/lib/education/analysis-terms";
import {
  frameCompanyForPortfolioType,
  keyTermSlugsForType,
  overviewScorecardForType,
  portfolioTypeForCompanySheet,
  type PortfolioTypeId,
} from "@/lib/portfolio-types";
import PortfolioTypePerspective from "@/components/portfolio-types/PortfolioTypePerspective";
import { parseDirectors } from "@/lib/profile/directors";
import {
  COMPANY_SHEET_TABS,
  isLegacySheetTab,
  normalizeSheetTab,
  sheetTabFromHash,
  type CompanySheetTabKey,
} from "@/lib/ui/company-sheet-tabs";
import styles from "./CompanySheet.module.css";

// Panneaux Recharts affichés seulement dans leur onglet : chargés à la demande
// pour alléger le bundle initial de la fiche société.
const CompanyProjectionPanel = dynamic(() => import("@/components/actions/CompanyProjectionPanel"), {
  ssr: false,
  loading: () => <SkeletonBlock height={320} />,
});
const CompanyComparisonPanel = dynamic(() => import("@/components/actions/CompanyComparisonPanel"), {
  ssr: false,
  loading: () => <SkeletonBlock height={320} />,
});


const DATA_SOURCE_KEYS = {
  BRVM_OFFICIEL: "company.sources.BRVM_OFFICIEL",
  SIKAFINANCE: "company.sources.SIKAFINANCE",
  OUESTBOURSE: "company.sources.OUESTBOURSE",
  RICHBOURSE: "company.sources.RICHBOURSE",
  MANUEL: "company.sources.MANUEL",
} as const;

const SCORECARD_KEYS: Record<string, "company.scorecard.perf5" | "company.scorecard.divYield" | "company.scorecard.risk" | "company.scorecard.confidence" | "company.scorecard.volatility" | "company.scorecard.fundamental" | "company.scorecard.technical"> = {
  "Perf. 5 ans": "company.scorecard.perf5",
  "Rend. div.": "company.scorecard.divYield",
  Risque: "company.scorecard.risk",
  Confiance: "company.scorecard.confidence",
  Volatilité: "company.scorecard.volatility",
  Fondamental: "company.scorecard.fundamental",
  Technique: "company.scorecard.technical",
};

type TabKey = CompanySheetTabKey;

const TABS = COMPANY_SHEET_TABS;

const RANGES: Array<{ key: ChartRange; labelKey: "company.ranges.1M" | "company.ranges.1A" | "company.ranges.5A" | "company.ranges.MAX" }> = [
  { key: "1M", labelKey: "company.ranges.1M" },
  { key: "1A", labelKey: "company.ranges.1A" },
  { key: "5A", labelKey: "company.ranges.5A" },
  { key: "MAX", labelKey: "company.ranges.MAX" },
];

function fmtPct(n: number | null | undefined, format: FormatApi): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const body = format.decimal(Math.abs(n), 1);
  return `${n >= 0 ? "+" : "-"}${body}%`;
}

function fmtNum(n: number, format: FormatApi): string {
  return format.integer(n);
}

function EventsFeed({ events }: { events: CompanyEventRow[] }) {
  const { t } = useI18n();
  if (events.length === 0) {
    return <p className={styles.empty}>{t("company.events.empty")}</p>;
  }
  return (
    <ul className={styles.metaList}>
      {events.map((ev) => (
        <li key={ev.id}>
          <time dateTime={ev.eventDate}>
            {ev.endDate ? `${ev.eventDate} → ${ev.endDate}` : ev.eventDate}
          </time>
          <span>
            {ev.title}
            {ev.comment ? ` — ${ev.comment}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function NewsFeed({ news }: { news: CompanyNewsRow[] }) {
  const { t } = useI18n();
  if (news.length === 0) {
    return <p className={styles.empty}>{t("company.news.empty")}</p>;
  }
  return (
    <ul className={styles.metaList}>
      {news.map((n) => (
        <li key={n.id}>
          <time dateTime={n.publishedAt}>{n.publishedAt.slice(0, 10)}</time>
          <a href={n.url} target="_blank" rel="noopener noreferrer">
            {n.title}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Introduction en bourse style BRVM : « 2 oct. 1998 ». */
function formatListingDate(iso: string | null | undefined, format: FormatApi, nd: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return nd;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return nd;
  return format.date(d, { day: "numeric", month: "short", year: "numeric" });
}

function websiteHref(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

function websiteLabel(raw: string | null | undefined): string {
  const s = raw?.trim();
  if (!s) return "N/D";
  try {
    const u = new URL(websiteHref(s)!);
    return u.hostname.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname : "");
  } catch {
    return s.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  }
}

export default function CompanySheetClient({
  payload,
  isAuthenticated = false,
  isWatched = false,
  gatedVisitor = false,
  initialTab,
  preferredPortfolioType = null,
  valuation,
}: {
  payload: CompanySheetPayload;
  isAuthenticated?: boolean;
  /** La société est dans la liste de suivi de l'utilisateur connecté. */
  isWatched?: boolean;
  gatedVisitor?: boolean;
  /** Onglet initial (ex. ?tab=charts depuis le sélecteur de ticker du graphe). */
  initialTab?: TabKey;
  /**
   * Préférence enregistrée sur le profil. La fiche ne lit plus le choix
   * navigateur : sans préférence (visiteur déconnecté), le défaut produit
   * Croissance s'applique. Le stockage n'est ni lu ni effacé.
   */
  preferredPortfolioType?: PortfolioTypeId | null;
  /** Score valorisation (Graham calibré). Absent = visiteur restreint ; result null = indisponible. */
  valuation?: CompanyValuationProp;
}) {
  const { t, format, labels, locale } = useI18n();
  const nd = t("common.nd");
  const {

    company,
    peers,
    metrics,
    health,
    technicalAnalysis: initialAnalysis,
    signalPatches,
    qualityConfidence,
    series: initialSeries,
    seriesFromChartCache,
    seriesCacheStale,
    splitMarkers,
    performance,
    sessionDate: initialSessionDate,
    dayChangePercent,
    dayChangeAbs,
    isin,
    description,
    listedSince,
    profileMeta,
    outlook,
    events,
    news,
    incomeStatement,
    keyRows,
  } = payload;
  const [tab, setTab] = usePersistedState<string>(
    `ouestbourse:sheet:${company.ticker}:tab`,
    initialTab ?? "overview",
  );
  const resolvedTab = normalizeSheetTab(tab);
  const [chartAnalysis, setChartAnalysis] = useState<TechnicalAnalysis>(initialAnalysis);
  const levelLines = useMemo(
    () => chartLevelLines(chartAnalysis, locale === "en" ? "en" : "fr"),
    [chartAnalysis, locale]
  );
  const onActiveSeries = useCallback(
    (symbol: string, points: ChartClosePoint[]) => {
      const last = points[points.length - 1];
      const samePageSeries =
        symbol === company.ticker &&
        last != null &&
        initialAnalysis.structure.asOf === last.time.slice(0, 10) &&
        initialAnalysis.structure.lastClose === last.value;
      if (samePageSeries) {
        setChartAnalysis(initialAnalysis);
        return;
      }
      if (points.length === 0) return;
      setChartAnalysis(analyzePriceHistory(points));
    },
    [company.ticker, initialAnalysis]
  );
  const portfolioType = portfolioTypeForCompanySheet(preferredPortfolioType);

  useEffect(() => {
    if (tab !== resolvedTab) setTab(resolvedTab);
  }, [tab, resolvedTab, setTab]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawTab = params.get("tab");
    const fromHash = sheetTabFromHash(window.location.hash);
    const legacyHash = isLegacySheetTab(window.location.hash);
    const legacyQuery = rawTab != null && isLegacySheetTab(rawTab);

    if (fromHash) setTab(fromHash);
    else if (rawTab) setTab(normalizeSheetTab(rawTab));
    else if (initialTab) setTab(normalizeSheetTab(initialTab));

    if (legacyHash || legacyQuery) {
      const url = new URL(window.location.href);
      if (legacyHash) url.hash = "";
      if (legacyQuery) url.searchParams.delete("tab");
      const next = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(null, "", next);
    }
  }, [initialTab, setTab]);
  const [range, setRange] = usePersistedState<ChartRange>(`ouestbourse:sheet:${company.ticker}:range`, "1A");
  useEffect(() => {
    if (gatedVisitor && isLockedChartRange(range)) setRange("1A");
  }, [gatedVisitor, range, setRange]);
  const [series, setSeries] = useState<ChartClosePoint[]>(initialSeries);
  const seriesRef = useRef(series);
  seriesRef.current = series;
  const [liveChange, setLiveChange] = useState<{ pct: number | null; abs: number | null } | null>(null);
  const [sessionDate, setSessionDate] = useState<string | null>(initialSessionDate);
  // Dernier cours live (même source que les notifications) : en séance, relu toutes
  // les 60 s onglet visible, et aussitôt qu'une notification arrive ou est ouverte.
  // Seul le dernier point change : pas de rechargement complet de la fiche.
  const onLiveQuotes = useCallback(
    (changed: LatestQuote[]) => {
      const q = changed.find((item) => item.ticker === company.ticker);
      if (!q || !(q.close > 0)) return;
      const latest = { date: q.date, close: q.close };
      // Rien à faire si la fiche affiche déjà ce cours (cas courant).
      if (!seriesBehindLatest(seriesRef.current, latest)) return;
      setSeries((prev) => overlayLatestClose(prev, latest));
      setSessionDate((prev) => (!prev || q.date >= prev ? q.date : prev));
      if (q.changePercent != null || q.changeAbs != null) {
        setLiveChange({ pct: q.changePercent, abs: q.changeAbs });
      }
    },
    [company.ticker]
  );
  useLiveQuotes({ market: "BRVM", tickers: [company.ticker], onChange: onLiveQuotes });
  const [denseLoading, setDenseLoading] = useState(false);
  // Cache `chart_series` chaud : la série SSR est déjà la base d'affichage.
  // Manquant ou périmé : compléter en arrière-plan (densify / tip), sans bloquer le premier paint.
  useEffect(() => {
    if (!chartDisplayNeedsRefresh(seriesFromChartCache, seriesCacheStale)) return;
    let cancelled = false;
    async function refreshDisplaySeries() {
      setDenseLoading(true);
      try {
        const res = await fetch(companyChartApiPath(company.ticker, "MAX", "1D"));
        const json = await res.json();
        if (!cancelled && json.ok && Array.isArray(json.data?.series) && json.data.series.length > 0) {
          const incoming = json.data.series as ChartClosePoint[];
          setSeries((prev) => {
            if (incoming.length > prev.length) return incoming;
            const prevLast = prev[prev.length - 1]?.time ?? "";
            const nextLast = incoming[incoming.length - 1]?.time ?? "";
            return nextLast > prevLast ? incoming : prev;
          });
          const stats = json.data.stats as { dayChangePercent?: number | null; dayChangeAbs?: number | null } | undefined;
          if (stats) {
            setLiveChange({
              pct: stats.dayChangePercent ?? null,
              abs: stats.dayChangeAbs ?? null,
            });
          }
        }
      } catch {
        /* conserve la série serveur */
      } finally {
        if (!cancelled) setDenseLoading(false);
      }
    }
    void refreshDisplaySeries();
    return () => {
      cancelled = true;
    };
  }, [company.ticker, seriesFromChartCache, seriesCacheStale]);

  useEffect(() => {
    prefetchChartWorkbench();
    if (chartDisplayNeedsRefresh(seriesFromChartCache, seriesCacheStale)) return;
    void fetch(companyChartApiPath(company.ticker, "1A", "1D"));
  }, [company.ticker, seriesFromChartCache, seriesCacheStale]);

  const chartUniverse = useMemo(
    () =>
      peers.map((c) => ({
        ticker: c.ticker,
        name: c.name,
        color: c.color,
        sector: c.sector,
        countryFlag: c.countryFlag,
      })),
    [peers]
  );

  const sectorPeers = useMemo(() => {
    return peers
      .filter((p) => p.sector === company.sector && p.ticker !== company.ticker)
      .map((p) => {
        const years = Object.keys(p.prices)
          .map(Number)
          .filter((y) => (p.prices[y] ?? 0) > 0)
          .sort((a, b) => a - b);
        const y = years[years.length - 1];
        const lastPrice = y != null ? p.prices[y]! : 0;
        return { ...p, lastPrice };
      })
      .sort((a, b) => a.name.localeCompare(b.name, locale === "en" ? "en" : "fr"));
  }, [peers, company.sector, company.ticker, locale]);

  const rangedSeries = useMemo(
    () => rangeFilter(series, range, lastPointAsOf(series)),
    [series, range]
  );
  const rangeChange = useMemo(() => computeWindowChange(rangedSeries), [rangedSeries]);
  const chartSeries = useMemo(() => downsampleLttb(rangedSeries, 360), [rangedSeries]);
  const chartYDomain = useMemo(() => {
    const bounds = flatPriceBounds(chartSeries.map((p) => p.value));
    return bounds ? ([bounds.min, bounds.max] as [number, number]) : (["auto", "auto"] as ["auto", "auto"]);
  }, [chartSeries]);
  const shortChart = chartSeries.length > 0 && chartSeries.length <= 12;
  const splitGuides = useMemo(
    () =>
      splitMarkers.flatMap((marker) => {
        const point = chartSeries.find((p) => p.time.slice(0, 10) >= marker.effectiveDate);
        if (!point) return [];
        return [
          {
            key: marker.effectiveDate,
            x: point.time,
          },
        ];
      }),
    [splitMarkers, chartSeries]
  );
  const last = rangedSeries[rangedSeries.length - 1] ?? series[series.length - 1];
  const prev = rangedSeries.length >= 2 ? rangedSeries[rangedSeries.length - 2] : null;
  const quote = series[series.length - 1];
  const quotePrev = series.length >= 2 ? series[series.length - 2] : null;
  const price = quote && quote.value > 0 ? quote.value : metrics.currentPrice || 0;
  const valuationResult = valuation?.result ?? null;
  const valuationScore = useMemo(
    () =>
      valuation && valuationResult
        ? valuationScoreForRow(toValuationLite(valuationResult), metrics, valuation.weights)
        : null,
    [valuation, valuationResult, metrics]
  );
  const seriesChg =
    quote && quotePrev && quotePrev.value > 0
      ? Math.round(((quote.value - quotePrev.value) / quotePrev.value) * 10000) / 100
      : null;
  const seriesAbs = quote && quotePrev ? Math.round((quote.value - quotePrev.value) * 100) / 100 : null;
  const chgPct = liveChange?.pct ?? dayChangePercent ?? seriesChg;
  const chgAbs = liveChange?.abs ?? dayChangeAbs ?? seriesAbs;
  const up = (chgPct ?? 0) >= 0;

  const ohlc = useMemo(() => {
    if (!last || !prev) {
      return { o: nd, h: nd, l: nd, c: price > 0 ? fmtNum(price, format) : nd, vol: nd, var: nd };
    }
    const open = prev.value;
    const close = last.value;
    const high = Math.max(open, close);
    const low = Math.min(open, close);
    const v = open > 0 ? ((close - open) / open) * 100 : 0;
    return {
      o: fmtNum(open, format),
      h: fmtNum(high, format),
      l: fmtNum(low, format),
      c: fmtNum(close, format),
      vol: last.volume && last.volume > 0 ? format.number(last.volume) : nd,
      var: `${v >= 0 ? "+" : "-"}${format.decimal(Math.abs(v), 2)}%`,
    };
  }, [last, prev, price, format, nd]);

  const dividendChart = useMemo(
    () =>
      payload.years
        .filter((y) => (company.dividends[y] ?? 0) > 0)
        .map((y) => {
          const amount = company.dividends[y]!;
          const px = company.prices[y] ?? 0;
          const yieldPct = px > 0 ? Math.round((amount / px) * 10000) / 100 : null;
          return { year: String(y), amount, yieldPct };
        }),
    [payload.years, company]
  );

  const incomeChart = useMemo(
    () =>
      (incomeStatement ?? []).map((p) => ({
        year: String(p.year),
        ca: p.revenue,
        resultatNet: p.netIncome,
        resultatExploitation: p.operatingIncome,
      })),
    [incomeStatement]
  );

  const paidYears = dividendChart.length;
  const lastDiv = dividendChart[dividendChart.length - 1];
  // Une année à 0 enregistrée = « pas de dividende » confirmé, distinct de l'absence de ligne (N/D).
  const confirmedNoDividend =
    Object.values(company.dividends).length > 0 && Object.values(company.dividends).every((amt) => amt === 0);

  const sessionLabel = sessionDate
    ? format.date(new Date(`${sessionDate}T12:00:00Z`), {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : nd;

  const analysisPerspective = useMemo(
    () =>
      frameCompanyForPortfolioType({
        type: portfolioType,
        ticker: company.ticker,
        name: company.name,
        metrics,
      }),
    [portfolioType, company.ticker, company.name, metrics]
  );
  const parsedDirectors = useMemo(() => parseDirectors(profileMeta?.directors), [profileMeta?.directors]);
  const scorecardCells = useMemo(
    () => overviewScorecardForType(portfolioType, metrics),
    [portfolioType, metrics]
  );
  const keyTermSlugs = keyTermSlugsForType(portfolioType);

  function sheetRangeWord(key: ChartRange): string {
    switch (key) {
      case "1M":
        return t("company.ranges.1M");
      case "1A":
        return t("company.ranges.1A");
      case "5A":
        return t("company.ranges.5A");
      case "MAX":
        return t("company.ranges.MAX");
      default:
        return key;
    }
  }

  function translateKeyLabel(label: string): string {
    const close = label.match(/^Cours de clôture(?: \((\d+)\))?$/);
    if (close) {
      return close[1] ? t("company.keys.closeYear", { year: close[1] }) : t("company.keys.close");
    }
    const revenue = label.match(/^Chiffre d'affaires(?: \((\d+)\))?$/);
    if (revenue) {
      return revenue[1] ? t("company.keys.revenueYear", { year: revenue[1] }) : t("company.keys.revenue");
    }
    const known: Record<string, Parameters<typeof t>[0]> = {
      "Dividende / action": "company.keys.dps",
      "Rendement dividende": "company.keys.divYield",
      PER: "company.keys.per",
      Capitalisation: "company.keys.mktcap",
      ROE: "company.keys.roe",
      "Marge nette": "company.keys.netMargin",
      "Ratio d'endettement": "company.keys.debt",
      "Price-to-Book": "company.keys.pb",
      "Croissance CA": "company.keys.revenueGrowth",
      "Free Cash Flow": "company.keys.fcf",
      "Volume moyen (20 j)": "company.keys.avgVolume",
      "Score d'analyse": "company.keys.score",
      "Résultat d'exploitation": "company.keys.operating",
      "Résultat net": "company.keys.net",
    };
    const key = known[label];
    return key ? t(key) : label;
  }

  function displayKeyValue(value: string): string {
    if (locale !== "en") return value;
    return value.replaceAll(" Md", " bn").replaceAll("Pas de dividende", "No dividend").replaceAll("(ex. ", "(FY ").replace("Non applicable (banque)", "Not applicable (bank)");
  }

  function scorecardText(k: string): string {
    const key = SCORECARD_KEYS[k];
    return key ? t(key) : k;
  }

  function scorecardValue(k: string, v: string): string {
    if (k === "Risque") return labels.riskLevel(v);
    if (k === "Confiance") return labels.confidence(v);
    return v;
  }

  function loosePercent(n: number): string {
    const body = format.number(n, { maximumFractionDigits: 8 });
    return locale === "en" ? `${body}%` : `${body} %`;
  }

  function riskSummaryText(): string {
    const ra = metrics.riskAnalysis;
    const tierRaw = labels.riskTier(ra.riskTier);
    const tier = locale === "en" ? tierRaw : tierRaw.toLowerCase();
    const scored = ra.pillars.filter((p) => p.score != null).slice(0, 3);
    const detail = scored.length
      ? t("company.risk.pillars", {
          list: scored.map((p) => `${t(`company.risk.short.${p.key}`)} ${p.score}`).join(", "),
        })
      : t("company.risk.noDetail");
    return t("company.risk.summary", { tier, score: ra.riskScore, detail });
  }

  const rangeChangeLabel = t("company.chart.rangeChange", { range: sheetRangeWord(range) });

  return (
    <div className={styles.page}>
      <div className={styles.breadcrumb}>
        <Link href="/societes-cotees">{t("company.breadcrumb")}</Link>
        <span aria-hidden="true"> / </span>
        <span>{company.ticker}</span>
      </div>

      {/* Header */}
      <header className={styles.hero}>
        <div className={styles.heroMain}>
          <div className={styles.logoMark} style={{ borderColor: company.color }}>
            <CompanyMark ticker={company.ticker} name={company.name} size={52} market="BRVM" />
          </div>
          <div>
            <h1 className={styles.title}>{company.name}</h1>
            <div className={styles.subline}>
              <strong>{company.ticker}</strong>
              {isin && (
                <>
                  <span>·</span>
                  <span>ISIN {isin}</span>
                </>
              )}
              <span>·</span>
              <span>{labels.sector(company.sector)}</span>
              <span>·</span>
              <span>
                {company.countryFlag} {labels.country(company.country)}
              </span>
            </div>
          </div>
        </div>
        <div className={styles.heroPrice}>
          <div className={styles.price}>
            {price > 0 ? format.fcfa(price) : <span className="ob-nd">{nd}</span>}
          </div>
          <div className={styles.chg}>
            <ChangeValue value={chgPct} pill />
            {chgAbs != null ? (
              <span className="ob-num" style={{ marginLeft: 6, color: "var(--c-textdim)" }}>
                ({chgAbs >= 0 ? "+" : ""}
                {fmtNum(chgAbs, format)})
              </span>
            ) : null}
          </div>
          <div style={{ fontSize: "0.72rem", color: "var(--c-textdim)", marginTop: 4 }}>
            <DataFreshness exchange="BRVM" asOf={company.lastSyncedAt} />
          </div>
          <div className={styles.heroRating} data-testid="sheet-header-rating">
            {gatedVisitor ? (
              <LockedTeaser compact callbackUrl={`/actions/${company.ticker}`} />
            ) : (
              <>
                <ScoreBadge score={metrics.score} outOf showTier />
                <SignalBadge label={metrics.signal.label} confidence={metrics.confidence} />
              </>
            )}
          </div>
        </div>
        <div className={styles.heroActions}>
          <WatchStar
            ticker={company.ticker}
            initialWatched={isWatched}
            isAuthenticated={isAuthenticated}
            loginCallbackPath={`/actions/${company.ticker}`}
            withLabel
          />
          <TickerAlertButton
            isAuthenticated={isAuthenticated}
            ticker={company.ticker}
            lastClose={price > 0 ? price : null}
            loginCallbackPath={`/actions/${company.ticker}`}
            className={styles.btnGhost}
          />
          <PortfolioTickerAction
            ticker={company.ticker}
            isAuthenticated={isAuthenticated}
            signal={{
              label: metrics.signal.label,
              color: metrics.signal.color,
              score: metrics.score,
            }}
            addClassName={styles.btnPrimary}
          />
        </div>
      </header>

      <div className={styles.tabs} role="tablist" aria-label={t("company.tabsAria")}>
        {TABS.map((tabDef) => (
          <button
            key={tabDef.key}
            type="button"
            role="tab"
            aria-selected={resolvedTab === tabDef.key}
            className={resolvedTab === tabDef.key ? styles.tabActive : styles.tab}
            onMouseEnter={() => {
              if (tabDef.key === "charts") prefetchChartWorkbench();
            }}
            onFocus={() => {
              if (tabDef.key === "charts") prefetchChartWorkbench();
            }}
            onClick={() => {
              if (tabDef.key === "charts") prefetchChartWorkbench();
              setTab(tabDef.key);
              trackFeature("company_sheet", `tab:${tabDef.key}`);
            }}
          >
            {t(`company.tabs.${tabDef.key}`)}
          </button>
        ))}
      </div>

      {resolvedTab === "charts" && (
        <div className={styles.chartWorkbenchWrap}>
          <LazyChartWorkbench
            universe={chartUniverse}
            initialTicker={company.ticker}
            embedded
            isAuthenticated={isAuthenticated}
            gatedVisitor={gatedVisitor}
            initialSeries={series}
            initialSeriesComplete={seriesFromChartCache && !seriesCacheStale && !gatedVisitor}
            levelLines={gatedVisitor ? undefined : levelLines}
            onActiveSeries={onActiveSeries}
          />
          {gatedVisitor ? (
            <LockedTeaser body={t("entitlements.scenarios")} callbackUrl={`/actions/${company.ticker}`} />
          ) : (
            <TechnicalAnalysisPanel analysis={chartAnalysis} qualityScore={metrics.score} />
          )}
        </div>
      )}

      {resolvedTab === "overview" && (
        <div className={styles.layout}>
          <div className={styles.mainCol}>
            <section className={styles.essentials} aria-label={t("company.essentials.title")} data-testid="sheet-essentials">
              {[
                { l: t("company.keys.divYield"), v: displayKeyValue(keyRows.find((r) => r.label === "Rendement dividende")?.current ?? nd), tone: null },
                {
                  l: t("company.keys.per"),
                  v: gatedVisitor ? (
                    <LockedTeaser compact callbackUrl={`/actions/${company.ticker}`} />
                  ) : (
                    displayKeyValue(keyRows.find((r) => r.label === "PER")?.current ?? nd)
                  ),
                  tone: null,
                },
                { l: t("company.performance.oneYear"), v: fmtPct(performance.oneYear, format), tone: performance.oneYear },
                { l: t("company.performance.ytd"), v: fmtPct(performance.ytd, format), tone: performance.ytd },
              ].map((tile) => (
                <div key={tile.l} className={styles.essentialTile}>
                  <div className={styles.perfLabel}>{tile.l}</div>
                  <div
                    className={styles.essentialValue}
                    style={tile.tone == null ? undefined : { color: tile.tone >= 0 ? C.green : C.red }}
                  >
                    {tile.v}
                  </div>
                </div>
              ))}
            </section>
            {/* Cours, puis fiche société, puis le reste de la vue d'ensemble.
                Graphes détaillés = onglet Analyse Graphique. */}
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2 className={styles.cardTitle}>{t("company.chart.price")}</h2>
                <div className={styles.rangeTools}>
                  <div
                    className={styles.rangeChgBlock}
                    aria-live="polite"
                    title={
                      rangeChange
                        ? `${rangeChangeLabel} · ${rangeChange.abs > 0 ? "+" : ""}${format.integer(rangeChange.abs)} FCFA`
                        : t("company.chart.rangeChangeNd")
                    }
                  >
                    <span className={styles.rangeChgLabel}>{rangeChangeLabel}</span>
                    <span
                      className={
                        rangeChange == null
                          ? styles.rangeChgNd
                          : rangeChange.percent >= 0
                            ? styles.rangeChgUp
                            : styles.rangeChgDown
                      }
                    >
                      {rangeChange == null
                        ? nd
                        : locale === "fr"
                          ? formatWindowChangePercent(rangeChange.percent)
                          : format.percent(rangeChange.percent, 2, true)}
                    </span>
                  </div>
                  <div className={styles.rangeRow}>
                    {RANGES.map((r) => (
                      gatedVisitor && isLockedChartRange(r.key) ? (
                        <LockedTeaser key={r.key} compact label={t(r.labelKey)} callbackUrl={`/actions/${company.ticker}`} />
                      ) : (
                      <button
                        key={r.key}
                        type="button"
                        className={range === r.key ? styles.rangeActive : styles.rangeBtn}
                        onClick={() => {
                          setRange(r.key);
                          trackFeature("company_sheet", `range:${r.key}`);
                        }}
                      >
                        {t(r.labelKey)}
                      </button>
                      )
                    ))}
                  </div>
                </div>
              </div>
              <p className={styles.sessionNote}>
                {t("company.chart.session", { date: sessionLabel })}
                {denseLoading ? ` · ${t("company.chart.densifying")}` : ""}
                {" · "}
                <button type="button" className={styles.textLink} onClick={() => setTab("charts")}>
                  {t("company.chart.openCharts")}
                </button>
              </p>
              {splitMarkers.map((marker) => (
                <p key={marker.effectiveDate} className={styles.splitNote}>
                  {localizeSplitLabel(marker.label, t, format)}
                </p>
              ))}
              <OverviewPriceChart
                chartSeries={chartSeries}
                rangedSeries={rangedSeries}
                shortChart={shortChart}
                yDomain={chartYDomain}
                splitGuides={splitGuides}
                defaultOhlc={ohlc}
                defaultUp={up}
                nd={nd}
                emptyLabel={t("company.chart.insufficient")}
              />
            </section>

            <section className={styles.card}>
              <h2 className={styles.cardTitle}>{t("company.profile.title")}</h2>
              <dl className={styles.profileMeta}>
                <div>
                  <dt>{t("company.profile.legalName")}</dt>
                  <dd>{company.name}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.ticker")}</dt>
                  <dd>{company.ticker}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.isin")}</dt>
                  <dd>{isin ?? nd}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.shares")}</dt>
                  <dd>
                    {profileMeta?.sharesOutstanding != null ? format.number(profileMeta.sharesOutstanding) : nd}
                  </dd>
                </div>
                <div>
                  <dt>{t("company.profile.float")}</dt>
                  <dd>
                    {profileMeta?.floatPercent != null
                      ? `${format.number(profileMeta.floatPercent, { maximumFractionDigits: 8 })}%`
                      : nd}
                  </dd>
                </div>
                <div>
                  <dt>{t("company.profile.valuation")}</dt>
                  <dd>{profileMeta?.valuationLabel ?? nd}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.phone")}</dt>
                  <dd>{profileMeta?.phone ?? nd}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.fax")}</dt>
                  <dd>{profileMeta?.fax ?? nd}</dd>
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <dt>{t("company.profile.address")}</dt>
                  <dd>{profileMeta?.address ?? nd}</dd>
                </div>
              </dl>

              <h3 className={styles.profileDescTitle}>{t("company.profile.description")}</h3>
              {description ? (
                <p className={styles.profileDesc}>{description}</p>
              ) : (
                <p className={styles.empty}>{t("company.profile.descriptionEmpty")}</p>
              )}
            </section>

            <details className={`${styles.card} ${styles.fold}`}>
              <summary className={styles.foldSummary}>
              <h2 className={styles.cardTitle}>{t("company.profile.details")}</h2>
              </summary>
              <dl className={styles.profileMeta}>
                <div>
                  <dt>{t("company.profile.sector")}</dt>
                  <dd>{company.sector ? labels.sector(company.sector) : nd}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.country")}</dt>
                  <dd>
                    {company.country ? `${company.countryFlag} ${labels.country(company.country)}` : nd}
                  </dd>
                </div>
                <div>
                  <dt>{t("company.profile.industry")}</dt>
                  <dd>{profileMeta?.industry ?? nd}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.ceo")}</dt>
                  <dd>{profileMeta?.ceo ?? parsedDirectors.ceo ?? profileMeta?.directors ?? nd}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.chairman")}</dt>
                  <dd>{profileMeta?.chairman ?? parsedDirectors.chairman ?? nd}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.listing")}</dt>
                  <dd>{formatListingDate(listedSince ?? profileMeta?.listingDate, format, nd)}</dd>
                </div>
                <div>
                  <dt>{t("company.profile.website")}</dt>
                  <dd>
                    {profileMeta?.website ? (
                      <a
                        href={websiteHref(profileMeta.website) ?? "#"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.extLink}
                      >
                        {websiteLabel(profileMeta.website)}
                      </a>
                    ) : (
                      nd
                    )}
                  </dd>
                </div>
              </dl>
            </details>

            <div className={styles.societeSplit}>
              <ShareholdingPanel profileMeta={profileMeta} />

              <section className={styles.card}>
                <h2 className={styles.cardTitle}>{t("company.profile.peers")}</h2>
                <p className={styles.sideNote} style={{ marginTop: 0, marginBottom: 8 }}>
                  {t("company.profile.sectorLine", { sector: labels.sector(company.sector) })}
                </p>
                {gatedVisitor ? (
                  <LockedTeaser body={t("entitlements.peers")} callbackUrl={`/actions/${company.ticker}`} />
                ) : sectorPeers.length === 0 ? (
                  <p className={styles.empty}>{t("company.profile.noPeers")}</p>
                ) : (
                  <ul className={styles.peerList}>
                    {sectorPeers.map((p) => (
                      <li key={p.ticker}>
                        <Link href={`/actions/${p.ticker}`} className={styles.peerLink}>
                          <span className={styles.peerTicker}>
                            <span className="ob-ticker-with-mark">
                              <CompanyMark ticker={p.ticker} name={p.name} size={20} market="BRVM" />
                              {p.ticker}
                            </span>
                          </span>
                          <span className={styles.peerName}>
                            {p.countryFlag} {p.name}
                          </span>
                          <strong className={styles.peerPrice}>
                            {p.lastPrice > 0 ? format.fcfa(p.lastPrice) : nd}
                          </strong>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {gatedVisitor ? (
              <LockedTeaser body={t("entitlements.perspective")} callbackUrl={`/actions/${company.ticker}`} />
            ) : (
              <PortfolioTypePerspective perspective={analysisPerspective} />
            )}

                {/* Scorecard de décision — AD-2026-08-22-002 (approuvée) */}
                <section className={styles.card} aria-labelledby="scorecard-title">
                  <div className={styles.cardHead}>
                    <h2 id="scorecard-title" className={styles.cardTitle}>
                      {t("company.scorecard.title")}
                    </h2>
                    <span className={styles.cardMeta}>{t("company.scorecard.meta")}</span>
                  </div>
                  <div className={styles.scoreGrid}>
                    {scorecardCells.map((cell) => (
                      <div key={cell.k} className={styles.scoreCell}>
                        <span className={styles.scoreKey}>
                          <SheetTermLabel french={cell.k} text={scorecardText(cell.k)} />
                        </span>
                        <span
                          className={
                            cell.tone === "good"
                              ? styles.scoreGood
                              : cell.tone === "warn"
                                ? styles.scoreWarn
                                : cell.tone === "bad"
                                  ? styles.scoreBad
                                  : styles.scoreNeutral
                          }
                        >
                          {gatedVisitor && cell.k !== "Rend. div." ? (
                            <LockedTeaser compact callbackUrl={`/actions/${company.ticker}`} />
                          ) : (
                            scorecardValue(cell.k, cell.v)
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                <details className={`${styles.card} ${styles.fold}`}>
                  <summary className={styles.foldSummary}>
                  <div className={styles.cardHead}>
                    <h2 id="key-terms-title" className={styles.cardTitle}>
                      {t("company.keyTerms.title")}
                    </h2>
                    <span className={styles.cardMeta}>{t("company.keyTerms.meta")}</span>
                  </div>
                  </summary>
                  <ul className={styles.keyTerms}>
                    {(keyTermSlugs.length > 0 ? keyTermSlugs : OVERVIEW_KEY_TERM_SLUGS).map((slug) => (
                      <li key={slug}>
                        <EducationTermLink slug={slug} />
                      </li>
                    ))}
                  </ul>
                </details>

                <section className={styles.card}>
                  <div className={styles.cardHead}>
                    <h2 className={styles.cardTitle}>{t("company.performance.title")}</h2>
                    <span className={styles.cardMeta}>{t("company.chart.sessionExDiv", { date: sessionLabel })}</span>
                  </div>
                  <div className={styles.perfGrid}>
                    {[
                      { l: t("company.performance.oneMonth"), v: performance.oneMonth },
                      { l: t("company.performance.threeMonths"), v: performance.threeMonths },
                      { l: t("company.performance.ytd"), v: performance.ytd },
                      { l: t("company.performance.oneYear"), v: performance.oneYear },
                      { l: t("company.performance.fiveYears"), v: performance.fiveYears },
                    ].map((p) => (
                      <div key={p.l} className={styles.perfItem}>
                        <div className={styles.perfLabel}>{p.l}</div>
                        <div
                          className={styles.perfValue}
                          style={{
                            color: p.v == null ? C.textDim : p.v >= 0 ? C.green : C.red,
                          }}
                        >
                          {fmtPct(p.v, format)}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className={styles.card}>
                  <div className={styles.cardHead}>
                    <h2 className={styles.cardTitle}>{t("company.keyData.title")}</h2>
                    <span className={styles.cardMeta}>{t("company.keyData.meta")}</span>
                  </div>
                  <FilterableSheetTable
                    columns={[
                      {
                        key: "label",
                        label: t("company.keyData.indicator"),
                        getValue: (r) => r.label,
                        render: (r) => <SheetTermLabel french={r.labelFr} text={r.label} />,
                      },
                      { key: "current", label: t("company.keyData.recent"), getValue: (r) => r.current },
                      { key: "previous", label: t("company.keyData.previous"), getValue: (r) => r.previous },
                      {
                        key: "variation",
                        label: t("company.keyData.variation"),
                        getValue: (r) => r.variation,
                        render: (r) => (
                          <span
                            style={{
                              color: r.variation.startsWith("+")
                                ? C.green
                                : r.variation.startsWith("-")
                                  ? C.red
                                  : C.textDim,
                            }}
                          >
                            {r.variation}
                          </span>
                        ),
                      },
                    ]}
                    rows={keyRows.map((r) => ({
                      labelFr: r.label,
                      label: translateKeyLabel(r.label),
                      current: displayKeyValue(r.current),
                      previous: displayKeyValue(r.previous),
                      variation: r.variation,
                    }))}
                  />
                </section>

                <div className={styles.financeSplit}>
                  <section className={styles.card}>
                    <div className={styles.cardHead}>
                      <h2 className={styles.cardTitle}>{t("company.dividends.title")}</h2>
                      <span className={styles.cardMeta}>{t("company.dividends.meta")}</span>
                    </div>
                    {dividendChart.length > 0 ? (
                      <>
                        <p className={styles.divSummary}>
                          {t(paidYears > 1 ? "company.dividends.paidMany" : "company.dividends.paidOne", {
                            count: paidYears,
                          })}
                          {lastDiv
                            ? ` · ${t("company.dividends.last", {
                                amount: format.number(lastDiv.amount),
                                year: lastDiv.year,
                              })}${
                                lastDiv.yieldPct != null
                                  ? ` · ${format.number(lastDiv.yieldPct, { maximumFractionDigits: 8 })} %`
                                  : ""
                              }`
                            : ""}
                        </p>
                        <div className={styles.chartBox}>
                          <ResponsiveContainer width="100%" height={168}>
                            <ComposedChart data={dividendChart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                              <CartesianGrid stroke={C.borderThin} strokeDasharray="3 3" />
                              <XAxis dataKey="year" stroke={C.textDim} fontSize={11} />
                              <YAxis
                                yAxisId="div"
                                stroke={C.textDim}
                                fontSize={11}
                                width={44}
                                tickFormatter={(v) => format.integer(Number(v))}
                              />
                              <YAxis
                                yAxisId="yield"
                                orientation="right"
                                stroke={C.textDim}
                                fontSize={11}
                                width={36}
                                tickFormatter={(v) => `${format.number(Number(v), { maximumFractionDigits: 8 })}%`}
                              />
                              <Tooltip
                                contentStyle={{
                                  background: C.panel,
                                  border: `1px solid ${C.border}`,
                                  borderRadius: 8,
                                  fontSize: "0.72rem",
                                }}
                                formatter={(value, name) => {
                                  const yieldName = t("company.dividends.seriesYield");
                                  const divName = t("company.dividends.seriesDividend");
                                  if (name === "yieldPct" || name === yieldName) {
                                    if (value == null || !Number.isFinite(Number(value))) {
                                      return [nd, yieldName];
                                    }
                                    const body = format.number(Number(value), { maximumFractionDigits: 2 });
                                    return [locale === "en" ? `${body}%` : `${body} %`, yieldName];
                                  }
                                  return [`${format.number(Number(value))} FCFA`, divName];
                                }}
                                labelFormatter={(y) => t("company.dividends.fiscalYear", { year: String(y) })}
                              />
                              <Legend
                                wrapperStyle={{ fontSize: "0.65rem", paddingTop: 2 }}
                                iconSize={8}
                              />
                              <Bar
                                yAxisId="div"
                                dataKey="amount"
                                name={t("company.dividends.seriesDividend")}
                                fill={C.gold}
                                radius={[4, 4, 0, 0]}
                              />
                              <Line
                                yAxisId="yield"
                                type="monotone"
                                dataKey="yieldPct"
                                name={t("company.dividends.seriesYield")}
                                stroke={C.blue}
                                strokeWidth={2}
                                dot={{ r: 2 }}
                                connectNulls
                              />
                            </ComposedChart>
                          </ResponsiveContainer>
                        </div>
                      </>
                    ) : (
                      <p className={styles.empty}>
                        {t(confirmedNoDividend ? "company.dividends.none" : "company.dividends.empty")}
                      </p>
                    )}
                    <Link href="/calendrier-dividendes" className={styles.inlineLink}>
                      {t("company.dividends.calendar")}
                    </Link>
                  </section>

                  <section className={styles.card}>
                    <div className={styles.cardHead}>
                      <h2 className={styles.cardTitle}>{t("company.income.title")}</h2>
                      <span className={styles.cardMeta}>{t("company.income.meta")}</span>
                    </div>
                    {incomeChart.length > 0 ? (
                      <div className={styles.chartBox}>
                        <ResponsiveContainer width="100%" height={200}>
                          <LineChart data={incomeChart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                            <CartesianGrid stroke={C.borderThin} strokeDasharray="3 3" />
                            <XAxis dataKey="year" stroke={C.textDim} fontSize={11} />
                            <YAxis
                              stroke={C.textDim}
                              fontSize={11}
                              width={44}
                              tickFormatter={(v) => {
                                const n = Number(v);
                                if (Math.abs(n) >= 100) return String(Math.round(n));
                                return locale === "fr"
                                  ? String(n).replace(".", ",")
                                  : format.number(n, { maximumFractionDigits: 8 });
                              }}
                            />
                            <Tooltip
                              contentStyle={{
                                background: C.panel,
                                border: `1px solid ${C.border}`,
                                borderRadius: 8,
                                fontSize: "0.72rem",
                              }}
                              formatter={(value, name) => {
                                const label =
                                  name === "ca"
                                    ? t("company.income.revenue")
                                    : name === "resultatNet"
                                      ? t("company.income.net")
                                      : name === "resultatExploitation"
                                        ? t("company.income.operating")
                                        : String(name);
                                if (value == null || !Number.isFinite(Number(value))) {
                                  return [nd, label];
                                }
                                return [
                                  t("company.income.md", {
                                    value: format.number(Number(value), { maximumFractionDigits: 2 }),
                                  }),
                                  label,
                                ];
                              }}
                              labelFormatter={(y) => t("company.income.fiscalYear", { year: String(y) })}
                            />
                            <Legend
                              wrapperStyle={{ fontSize: "0.65rem", paddingTop: 2 }}
                              iconSize={8}
                              formatter={(value) =>
                                value === "ca"
                                  ? t("company.income.caPnb")
                                  : value === "resultatNet"
                                    ? t("company.income.net")
                                    : value === "resultatExploitation"
                                      ? t("company.income.operating")
                                      : value
                              }
                            />
                            <Line
                              type="monotone"
                              dataKey="ca"
                              name="ca"
                              stroke={C.gold}
                              strokeWidth={2}
                              dot={{ r: 2 }}
                              connectNulls
                            />
                            <Line
                              type="monotone"
                              dataKey="resultatExploitation"
                              name="resultatExploitation"
                              stroke={C.blue}
                              strokeWidth={2}
                              dot={{ r: 2 }}
                              connectNulls
                            />
                            <Line
                              type="monotone"
                              dataKey="resultatNet"
                              name="resultatNet"
                              stroke={C.green}
                              strokeWidth={2}
                              dot={{ r: 2 }}
                              connectNulls
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    ) : (
                      <p className={styles.empty}>{t("company.income.empty")}</p>
                    )}
                  </section>
                </div>

                <OutlookSynthesisCard synthesis={outlook} />

                <div className={styles.eventsNewsSplit}>
                  <details className={`${styles.card} ${styles.fold}`}>
                    <summary className={styles.foldSummary}>
                    <div className={styles.cardHead}>
                      <h2 className={styles.cardTitle}>{t("company.events.title")}</h2>
                      <span className={styles.cardMeta}>{t("company.events.meta")}</span>
                    </div>
                    </summary>
                    <EventsFeed events={events} />
                  </details>
                  <details className={`${styles.card} ${styles.fold}`}>
                    <summary className={styles.foldSummary}>
                    <div className={styles.cardHead}>
                      <h2 className={styles.cardTitle}>{t("company.news.title")}</h2>
                      <span className={styles.cardMeta}>{t("company.news.meta")}</span>
                    </div>
                    </summary>
                    <NewsFeed news={news} />
                  </details>
                </div>

                <details className={`${styles.card} ${styles.fold}`}>
                  <summary className={styles.foldSummary}>
                  <div className={styles.cardHead}>
                    <h2 className={styles.cardTitle}>{t("company.interims.title")}</h2>
                    <span className={styles.cardMeta}>{t("company.interims.meta")}</span>
                  </div>
                  </summary>
                  <p className={styles.empty}>{t("company.interims.empty", { ticker: company.ticker })}</p>
                </details>
          </div>

          <aside className={styles.sideCol}>
            <section className={styles.sideCard}>
              <h3 className={styles.sideTitle}>
                <EducationTermLink slug="sante-financiere">{t("company.health.title")}</EducationTermLink>
              </h3>
              {gatedVisitor ? (
                <LockedTeaser body={t("entitlements.score")} callbackUrl={`/actions/${company.ticker}`} />
              ) : (
              <>
              <div className={styles.healthScore}>
                <span className={styles.healthBig}>{format.decimal(health.overall, 1)} / 10</span>
                <span className={styles.healthPill} style={{ color: C.green }}>
                  {labels.health(health.label)}
                </span>
              </div>
              <div className={styles.healthBar}>
                <div className={styles.healthFill} style={{ width: `${health.overall * 10}%` }} />
              </div>
              <ul className={styles.pillarList}>
                {health.pillars.map((p) => (
                  <li key={p.key}>
                    <span>
                      <SheetTermLabel french={p.label} text={labels.healthPillar(p.key, p.label)} />
                    </span>
                    <strong>{format.decimal(p.score, 1)}</strong>
                  </li>
                ))}
              </ul>
              <p className={styles.sideNote}>
                {labels.healthNote(health, { score: metrics.score, confidence: qualityConfidence })}
              </p>
              </>
              )}
            </section>

            <section className={styles.sideCard}>
              <h3 className={styles.sideTitle}>
                <EducationTermLink slug="gestion-du-risque">{t("company.risk.title")}</EducationTermLink>
              </h3>
              {gatedVisitor ? (
                <LockedTeaser body={t("entitlements.score")} callbackUrl={`/actions/${company.ticker}`} />
              ) : (
              <>
              <div className={styles.healthScore}>
                <span className={styles.healthBig}>{metrics.riskAnalysis.riskScore}/100</span>
                <span
                  className={styles.healthPill}
                  style={{
                    color:
                      metrics.riskAnalysis.riskScore < 40
                        ? C.green
                        : metrics.riskAnalysis.riskScore > 65
                          ? C.red
                          : C.gold,
                  }}
                >
                  {labels.riskTier(metrics.riskAnalysis.riskTier)}
                </span>
              </div>
              <div className={styles.healthBar}>
                <div
                  className={styles.healthFill}
                  style={{
                    width: `${metrics.riskAnalysis.riskScore}%`,
                    background:
                      metrics.riskAnalysis.riskScore < 40
                        ? C.green
                        : metrics.riskAnalysis.riskScore > 65
                          ? C.red
                          : C.gold,
                  }}
                />
              </div>
              <ul className={styles.pillarList}>
                {metrics.riskAnalysis.pillars.map((p) => {
                  const slug = educationSlugForRiskPillar(p.key);
                  const label = t(`company.risk.link.${p.key}`);
                  return (
                    <li key={p.key}>
                      <span>
                        {slug ? <EducationTermLink slug={slug}>{label}</EducationTermLink> : label}
                      </span>
                      <strong>{p.score == null ? nd : p.score}</strong>
                    </li>
                  );
                })}
              </ul>
              <p className={styles.sideNote}>{riskSummaryText()}</p>
              {(metrics.riskAnalysis.maxDrawdownPercent != null ||
                metrics.riskAnalysis.var95Percent != null) && (
              <p className={styles.sideNote}>
                {metrics.riskAnalysis.maxDrawdownPercent != null ? (
                  <>
                    <EducationTermLink slug="drawdown-maximal">{t("company.risk.drawdown")}</EducationTermLink>
                    {" : "}
                    {loosePercent(metrics.riskAnalysis.maxDrawdownPercent)}
                  </>
                ) : (
                  <>
                    <EducationTermLink slug="drawdown-maximal">{t("company.risk.drawdown")}</EducationTermLink>
                    {" : "}
                    {nd}
                  </>
                )}
                {" · "}
                {metrics.riskAnalysis.var95Percent != null ? (
                  <>
                    <EducationTermLink slug="var-value-at-risk">{t("company.risk.var95")}</EducationTermLink>
                    {" : "}
                    {loosePercent(metrics.riskAnalysis.var95Percent)}
                  </>
                ) : (
                  <>
                    <EducationTermLink slug="var-value-at-risk">{t("company.risk.var95")}</EducationTermLink>
                    {" : "}
                    {nd}
                  </>
                )}
                {metrics.riskAnalysis.var99Percent != null ? (
                  <>
                    {" · "}
                    <EducationTermLink slug="var-value-at-risk">{t("company.risk.var99")}</EducationTermLink>
                    {" : "}
                    {loosePercent(metrics.riskAnalysis.var99Percent)}
                  </>
                ) : null}
                {metrics.riskAnalysis.cvar95Percent != null ? (
                  <>
                    {" · "}
                    <EducationTermLink slug="cvar-expected-shortfall">{t("company.risk.cvar95")}</EducationTermLink>
                    {" : "}
                    {loosePercent(metrics.riskAnalysis.cvar95Percent)}
                  </>
                ) : null}
              </p>
              )}
              </>
              )}
            </section>

            <section className={styles.sideCard}>
              <h3 className={styles.sideTitle}>{t("company.identity.title")}</h3>
              <dl className={styles.identity}>
                <div>
                  <dt>{t("company.identity.sector")}</dt>
                  <dd>{labels.sector(company.sector)}</dd>
                </div>
                <div>
                  <dt>{t("company.identity.country")}</dt>
                  <dd>
                    {company.countryFlag} {labels.country(company.country)}
                  </dd>
                </div>
                <div>
                  <dt>{t("company.identity.ticker")}</dt>
                  <dd>{company.ticker}</dd>
                </div>
              </dl>
              <p className={styles.sideNote}>{t("company.identity.note")}</p>
            </section>

            <section className={styles.sideCard}>
              <h3 className={styles.sideTitle}>
                <EducationTermLink slug="signal-ouestbourse">{t("company.signal.title")}</EducationTermLink>
              </h3>
              {gatedVisitor ? (
                <LockedTeaser body={t("entitlements.score")} callbackUrl={`/actions/${company.ticker}`} />
              ) : (
              <>
              <div className={styles.signalBox} style={{ borderColor: metrics.signal.color }}>
                <div>
                  <SignalBadge label={metrics.signal.label} />
                </div>
                <div className={styles.sideNote}>
                  <EducationTermLink slug="score-composite">{t("company.signal.score")}</EducationTermLink>{" "}
                  <ScoreBadge score={metrics.score} outOf showTier /> ·{" "}
                  <EducationTermLink slug="confiance-du-signal">{t("company.signal.confidence")}</EducationTermLink>{" "}
                  <ConfidenceDot value={metrics.confidence} />
                </div>
                <p className={styles.signalText}>
                  {labels.signalSummary({
                    label: metrics.signal.label,
                    score: metrics.score,
                    confidence: metrics.confidence,
                    signalSummary: metrics.signalSummary,
                    signalReasons: metrics.signalReasons,
                  })}
                </p>
                <p className={styles.sideNote}>{t("company.signal.scoreVsTiming", { score: metrics.score })}</p>
                {valuation !== undefined ? (
                  <ValuationScoreCompare
                    classicScore={metrics.score}
                    classicSignal={metrics.signal.label}
                    classicConfidence={metrics.confidence}
                    valuation={valuationScore}
                    valuationConfidence={valuationResult?.confidence ?? "unavailable"}
                    onSeeDetail={() => setTab("fundamental")}
                  />
                ) : null}
                {initialAnalysis.liquidity.warningFr ? (
                  <p className={styles.warningNote} role="status">
                    {locale === "en" ? initialAnalysis.liquidity.warningEn : initialAnalysis.liquidity.warningFr}
                  </p>
                ) : null}
              </div>
              <ul className={styles.pillarList} style={{ marginTop: 12 }}>
                <li>
                  <span>
                    <SheetTermLabel french="Court terme" text={labels.horizon("COURT", "full")} />
                  </span>
                  <strong>{metrics.horizonScores.court}</strong>
                </li>
                <li>
                  <span>
                    <SheetTermLabel french="Moyen terme" text={labels.horizon("MOYEN", "full")} />
                  </span>
                  <strong>{metrics.horizonScores.moyen}</strong>
                </li>
                <li>
                  <span>
                    <SheetTermLabel french="Long terme" text={labels.horizon("LONG", "full")} />
                  </span>
                  <strong>{metrics.horizonScores.long}</strong>
                </li>
                <li>
                  <span>
                    <SheetTermLabel french="Technique" text={t("company.signal.technical")} />
                  </span>
                  <strong>{metrics.technicalScore}</strong>
                </li>
                <li>
                  <span>
                    <SheetTermLabel french="Fondamental" text={t("company.signal.fundamental")} />
                  </span>
                  <strong>{metrics.fundamentalScore}</strong>
                </li>
                <li>
                  <span>
                    <SheetTermLabel french="Sectoriel" text={t("company.signal.sector")} />
                  </span>
                  <strong>{metrics.sectorScore}</strong>
                </li>
              </ul>
              {metrics.technical.available ? (
                <p className={styles.sideNote}>
                  <EducationTermLink slug="rsi">{t("company.signal.rsi")}</EducationTermLink>
                  {" : "}
                  {metrics.technical.rsi14 ?? nd}
                  {metrics.technical.macd ? (
                    <>
                      {" · "}
                      <EducationTermLink slug="macd">{t("company.signal.macd")}</EducationTermLink>
                      {t("company.signal.macdHist")}
                      {metrics.technical.macd.histogram}
                    </>
                  ) : (
                    <>
                      {" · "}
                      <EducationTermLink slug="macd">{t("company.signal.macd")}</EducationTermLink> {nd}
                    </>
                  )}
                  {metrics.technical.sma10 != null ? (
                    <>
                      {" · "}
                      <EducationTermLink slug="moyenne-mobile">{t("company.signal.sma10")}</EducationTermLink>{" "}
                      {metrics.technical.sma10}
                    </>
                  ) : null}
                  {metrics.technical.sma20 != null ? (
                    <>
                      {" · "}
                      <EducationTermLink slug="moyenne-mobile">{t("company.signal.sma20")}</EducationTermLink>{" "}
                      {metrics.technical.sma20}
                    </>
                  ) : null}
                </p>
              ) : (
                <p className={styles.sideNote}>{t("company.signal.techNd")}</p>
              )}
              <Link href={`/marche`} className={styles.inlineLink}>
                {t("company.signal.seeMarket")}
              </Link>
              <button type="button" className={styles.inlineLinkBtn} onClick={() => setTab("charts")}>
                {t("company.signal.chartAnalysis")}
              </button>
              </>
              )}
            </section>

            <section className={styles.sideCard}>
              <h3 className={styles.sideTitle}>{t("company.provenance.title")}</h3>
              <dl className={styles.identity}>
                <div>
                  <dt>{t("common.source")}</dt>
                  <dd>
                    {company.dataSource
                      ? DATA_SOURCE_KEYS[company.dataSource as keyof typeof DATA_SOURCE_KEYS]
                        ? t(DATA_SOURCE_KEYS[company.dataSource as keyof typeof DATA_SOURCE_KEYS])
                        : company.dataSource
                      : nd}
                  </dd>
                </div>
                <div>
                  <dt>{t("company.provenance.synced")}</dt>
                  <dd>
                    {company.lastSyncedAt
                      ? format.date(company.lastSyncedAt, {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          // Fuseau fixe (heure de la BRVM, UTC) : sinon le serveur (UTC) et le
                          // navigateur n'affichent pas la même heure → erreur d'hydratation React.
                          timeZone: "UTC",
                        })
                      : nd}
                  </dd>
                </div>
                <div>
                  <dt>{t("company.provenance.points")}</dt>
                  <dd>{series.length || nd}</dd>
                </div>
              </dl>
            </section>
          </aside>
        </div>
      )}

      {resolvedTab === "fundamental" && (
        <>
        {gatedVisitor ? <LockedTeaser body={t("entitlements.fundamental")} callbackUrl={`/actions/${company.ticker}`} /> : null}
        {!gatedVisitor && valuation !== undefined ? (
          <GrahamValuationSection
            result={valuationResult}
            score={valuationScore}
            price={price > 0 ? price : null}
            currency="XOF"
            asOf={valuation?.asOf ?? null}
            referenceYieldConfigured={valuation?.referenceYieldConfigured ?? false}
          />
        ) : null}
        <FundamentalAnalysisPanel
          slice={{
            company,
            peers,
            incomeStatement,
            dividendSchedule: payload.dividendSchedule,
            outlook,
            series,
            ratioHistory: payload.ratioHistory,
            description,
            isin,
            listedSince,
            profileMeta,
            sessionDate,
            splitAdjusted: payload.splitMarkers.length > 0,
          }}
          close={price > 0 ? price : null}
          preferredPortfolioType={isAuthenticated ? preferredPortfolioType ?? null : null}
          rating={gatedVisitor ? undefined : { score: metrics.score, signal: metrics.signal.label, confidence: metrics.confidence }}
          gatedVisitor={gatedVisitor}
        />
        </>
      )}

      {resolvedTab === "projection" && (
        gatedVisitor ? (
          <LockedTeaser body={t("entitlements.projection")} callbackUrl={`/actions/${company.ticker}`} />
        ) : (
        <>
          <PortfolioTypePerspective perspective={analysisPerspective} compact />
          <CompanyProjectionPanel company={company} years={payload.years} metrics={metrics} />
          <OutlookSynthesisCard synthesis={outlook} />
        </>
        )
      )}

      {resolvedTab === "comparison" && (
        gatedVisitor ? (
          <LockedTeaser body={t("entitlements.comparison")} callbackUrl={`/actions/${company.ticker}`} />
        ) : (
        <>
          <PortfolioTypePerspective perspective={analysisPerspective} compact />
          <CompanyComparisonPanel
            company={company}
            companies={peers}
            years={payload.years}
            signalPatches={signalPatches}
          />
        </>
        )
      )}

    </div>
  );
}
