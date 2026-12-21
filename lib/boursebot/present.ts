// Mise en forme des résultats d'outils de BourseBot, AVEC les droits du lecteur.
// Un visiteur (viewer.gated) ne reçoit jamais score, signal, ratio ni projection :
// ces champs ne sont même pas lus pour lui. Mêmes règles que le reste du site
// (lib/entitlements) : cours, variation, séance, source et dernier dividende seulement.
import type { Viewer } from "@/lib/entitlements/viewer";
import { dataSourceLabel } from "@/lib/api/data-source-label";
import { marketCurrencyLabel } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { companyLink } from "./links";

export const ND = "N/D" as const;
export const MEMBERS_ONLY_NOTE_FR =
  "Score, signal, ratios et projections réservés aux membres : créer un compte gratuit sur /inscription.";

type Num = number | null | undefined;

function num(value: Num, digits = 2): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function positive(value: Num, digits = 2): number | null {
  const n = num(value, digits);
  return n != null && n > 0 ? n : null;
}

function parseNumberish(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export interface DividendInfo {
  year: number;
  amount: number;
  exDate: string | null;
  paymentDate: string | null;
}

/** Sous-ensemble lu de `CompanySheetPayload` (BRVM). */
export interface BrvmSheetLike {
  company: {
    ticker: string;
    name: string;
    sector: string;
    country: string;
    per: number;
    mktcap: number;
    roe: number | null;
    netMargin: number | null;
    debtRatio: number | null;
    pbRatio: number | null;
    revenueGrowth: number | null;
    dividends: Record<number, number>;
    dataSource: string | null;
  };
  series: Array<{ time: string; value: number }>;
  sessionDate: string | null;
  dayChangePercent: number | null;
  dividendSchedule: Array<DividendInfo & { source?: string }>;
  metrics: {
    score: number;
    signal: { label: string };
    confidence: string;
    signalSummary: string;
    signalReasons: Array<{ kind: string; text: string }>;
    horizonScores: { court: number; moyen: number; long: number };
    technicalScore: number;
    fundamentalScore: number;
    dividendYieldPercent: string | number;
    riskAnalysis: { riskTier: string };
    technical: {
      available: boolean;
      rsi14: number | null;
      sma20: number | null;
      sma50: number | null;
      sma200: number | null;
      macd: { macd: number; signal: number; histogram: number } | null;
      maCross: string;
    };
  };
  technicalAnalysis: {
    barsUsed: number;
    signal: {
      label: string;
      confidence: string;
      stage?: string;
      entryKind?: string | null;
      triggeredAt?: string | null;
      extensionAtr?: number | null;
    };
  };
}

/** Sous-ensemble lu de `NgxSheetData`. */
export interface NgxSheetLike {
  page: { ticker: string; name: string; sectorName: string; sourceLabel: string };
  model: {
    header: { close: number | null; changePercent: number | null; sessionDate: string | null };
    price: {
      metrics: {
        per: number | null;
        perYear: number | null;
        pbr: number | null;
        eps: number | null;
        epsYear: number | null;
        yieldPercent: number | null;
        roePercent: number | null;
        netMarginPercent: number | null;
        marketCapBn: number | null;
      };
    };
    dividends: {
      currentDps: number | null;
      currentDpsYear: number | null;
      currentStatus: string;
    };
    score: {
      overall: number | null;
      band: string | null;
      confidence: string;
      pillars: Record<string, { score: number | null }>;
    };
  };
  technical: BrvmSheetLike["technicalAnalysis"];
}

function lastDividendBrvm(sheet: BrvmSheetLike): DividendInfo | null {
  const rows = [...sheet.dividendSchedule].sort((a, b) => {
    const da = a.exDate ?? `${a.year}-12-31`;
    const db = b.exDate ?? `${b.year}-12-31`;
    return da === db ? a.year - b.year : da < db ? -1 : 1;
  });
  const last = rows[rows.length - 1];
  if (last) return { year: last.year, amount: last.amount, exDate: last.exDate, paymentDate: last.paymentDate };
  const years = Object.keys(sheet.company.dividends).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const year = years[years.length - 1];
  return year != null ? { year, amount: sheet.company.dividends[year]!, exDate: null, paymentDate: null } : null;
}

function signalBlock(signal: BrvmSheetLike["technicalAnalysis"]["signal"]) {
  return {
    label: signal.label,
    confidence: signal.confidence,
    stage: signal.stage ?? null,
    trigger: signal.entryKind ?? null,
    triggeredAt: signal.triggeredAt ?? null,
    extensionAtr: num(signal.extensionAtr ?? null),
  };
}

export function brvmSnapshot(sheet: BrvmSheetLike, viewer: Viewer) {
  const last = sheet.series[sheet.series.length - 1];
  const dividend = lastDividendBrvm(sheet);
  const base = {
    found: true as const,
    ticker: sheet.company.ticker,
    name: sheet.company.name,
    exchange: "BRVM",
    currency: "FCFA",
    sector: sheet.company.sector || ND,
    country: sheet.company.country || ND,
    price: positive(last?.value),
    dayChangePercent: num(sheet.dayChangePercent),
    sessionDate: sheet.sessionDate ?? last?.time?.slice(0, 10) ?? null,
    source: dataSourceLabel(sheet.company.dataSource),
    lastDividend: dividend
      ? { ...dividend, amount: num(dividend.amount), label: dividend.amount === 0 ? "Pas de dividende" : null }
      : null,
    href: companyLink(sheet.company.ticker, "BRVM"),
  };
  if (viewer.gated) {
    return { ...base, membersOnly: true as const, note: MEMBERS_ONLY_NOTE_FR };
  }
  const m = sheet.metrics;
  const t = m.technical;
  return {
    ...base,
    membersOnly: false as const,
    score: { value: num(m.score, 0), outOf: 100, technical: num(m.technicalScore, 0), fundamental: num(m.fundamentalScore, 0), horizons: m.horizonScores },
    signal: {
      ...signalBlock(sheet.technicalAnalysis.signal),
      label: m.signal.label,
      confidence: m.confidence,
      summary: m.signalSummary || null,
      reasons: m.signalReasons.slice(0, 6).map((r) => ({ kind: r.kind, text: r.text })),
    },
    indicators: t.available
      ? { rsi14: num(t.rsi14, 1), sma20: num(t.sma20), sma50: num(t.sma50), sma200: num(t.sma200), macd: t.macd ? { macd: num(t.macd.macd), signal: num(t.macd.signal), histogram: num(t.macd.histogram) } : null, maCross: t.maCross }
      : ND,
    ratios: {
      per: positive(sheet.company.per),
      pbr: positive(sheet.company.pbRatio),
      roePercent: num(sheet.company.roe),
      netMarginPercent: num(sheet.company.netMargin),
      debtRatioPercent: num(sheet.company.debtRatio),
      revenueGrowthPercent: num(sheet.company.revenueGrowth),
      dividendYieldPercent: positive(parseNumberish(m.dividendYieldPercent)),
      marketCapBnFcfa: positive(sheet.company.mktcap),
    },
    riskTier: m.riskAnalysis.riskTier,
  };
}

/** Fiche d'une place secondaire (NGX par défaut ; GSE en GH₵) : devise et lien tirés du registre. */
export function ngxSnapshot(sheet: NgxSheetLike, viewer: Viewer, market: SecondaryMarketCode = "NGX") {
  const h = sheet.model.header;
  const d = sheet.model.dividends;
  const base = {
    found: true as const,
    ticker: sheet.page.ticker,
    name: sheet.page.name,
    exchange: market,
    currency: marketCurrencyLabel(market),
    sector: sheet.page.sectorName || ND,
    price: positive(h.close),
    dayChangePercent: num(h.changePercent),
    sessionDate: h.sessionDate,
    source: sheet.page.sourceLabel || ND,
    lastDividend:
      d.currentDps != null && d.currentDpsYear != null
        ? { year: d.currentDpsYear, amount: num(d.currentDps), status: d.currentStatus, label: d.currentDps === 0 ? "Pas de dividende" : null }
        : null,
    href: companyLink(sheet.page.ticker, market),
  };
  if (viewer.gated) {
    return { ...base, membersOnly: true as const, note: MEMBERS_ONLY_NOTE_FR };
  }
  const s = sheet.model.score;
  const pm = sheet.model.price.metrics;
  const pillars = Object.fromEntries(Object.entries(s.pillars).map(([k, p]) => [k, num(p.score, 0)]));
  return {
    ...base,
    membersOnly: false as const,
    score: { value: num(s.overall, 0), outOf: 100, band: s.band, confidence: s.confidence, pillars },
    signal: sheet.technical.barsUsed > 0 ? signalBlock(sheet.technical.signal) : ND,
    ratios: {
      per: positive(pm.per),
      perYear: pm.perYear,
      pbr: positive(pm.pbr),
      eps: num(pm.eps),
      epsYear: pm.epsYear,
      dividendYieldPercent: num(pm.yieldPercent),
      roePercent: num(pm.roePercent),
      netMarginPercent: num(pm.netMarginPercent),
      ...(market === "NGX"
        ? { marketCapBnNgn: positive(pm.marketCapBn) }
        : { marketCapBnGhs: positive(pm.marketCapBn) }),
    },
  };
}

export type CompanySnapshot = ReturnType<typeof brvmSnapshot> | ReturnType<typeof ngxSnapshot>;
