// Chargeur de la fiche NGX : lit la base (société, cours, comptes, dividendes, événements,
// documents, pairs du secteur) et délègue tous les calculs à lib/ngx/sheet-model.ts.
// Lecture seule. Une table vide donne des sections vides, jamais des chiffres inventés.

import { displayIsin } from "@/lib/markets/display-isin";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { marketCachedLoader } from "@/lib/cache/market-cache";
import { isIndexLevelInstrument } from "@/lib/markets/instrument-type";
import { dedupeMarketDocuments } from "@/lib/markets/document-dedupe";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { loadLatestCanonicalPrice } from "@/lib/db/latest-canonical";
import {
  buildNgxSheet,
  computeCompanyMetrics,
  type CompanyInput,
  type DividendRowLike,
  type NgxSheetModel,
} from "@/lib/ngx/sheet-model";
import type { BrvmFundamentalAnalysis } from "@/lib/fundamental/brvm-analysis";
import { buildNgxFundamentalAnalysis, yearEndPrices } from "@/lib/fundamental/ngx-adapter";
import { ngxTechnicalAnalysis } from "@/lib/ngx/technical-signal";
import type { TechnicalAnalysis } from "@/lib/technical-analysis/types";
import type { RatioRowLike } from "@/lib/ngx/fundamentals";
import { loadNgxComparisonDataset } from "./ngx-comparison";
import type { NgxComparisonDataset } from "@/lib/ngx/comparison";
import { loadNgxCompany, type NgxCompanyPage } from "./ngx-browse";

const isoDay = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);
const numOrNull = (v: { toString(): string } | null | undefined): number | null => {
  if (v == null) return null;
  const n = Number(v.toString());
  return Number.isFinite(n) ? n : null;
};

function boardOf(meta: unknown): string | null {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
  const board = (meta as { board?: unknown }).board;
  return typeof board === "string" && board.trim() ? board.trim() : null;
}

type RatioDb = {
  year: number;
  revenue: Prisma.Decimal | null;
  operatingIncome: Prisma.Decimal | null;
  netIncome: Prisma.Decimal | null;
  fcf: Prisma.Decimal | null;
  debtRatio: Prisma.Decimal | null;
  isCanonical: boolean;
  source: string;
};
type DividendDb = {
  year: number;
  amount: Prisma.Decimal;
  exDate: Date | null;
  paymentDate: Date | null;
  isCanonical: boolean;
  source: string;
};

const toRatio = (r: RatioDb): RatioRowLike => ({
  year: r.year,
  revenue: numOrNull(r.revenue),
  operatingIncome: numOrNull(r.operatingIncome),
  netIncome: numOrNull(r.netIncome),
  fcf: numOrNull(r.fcf),
  debtRatio: numOrNull(r.debtRatio),
  isCanonical: r.isCanonical,
  source: r.source,
});
const toDividend = (d: DividendDb): DividendRowLike => ({
  year: d.year,
  amount: Number(d.amount),
  exDate: isoDay(d.exDate),
  paymentDate: isoDay(d.paymentDate),
  isCanonical: d.isCanonical,
  source: d.source,
});

export interface NgxSheetData {
  page: NgxCompanyPage;
  model: NgxSheetModel;
  /** Onglet Analyse fondamentale : même analyse que la BRVM, en nairas, pairs NGX. */
  fundamental: BrvmFundamentalAnalysis;
  /** Onglet Analyse Graphique et signal : analyse technique de la série présentée (₦). */
  technical: TechnicalAnalysis;
  /** Dernière clôture de chaque année (rendement historique des dividendes). */
  yearPrices: Record<number, number>;
  /** Onglets Projection future et Comparaison (pairs du même groupe sectoriel). */
  comparison: NgxComparisonDataset;
}

/**
 * Toutes les sociétés actives de la place avec leurs comptes, dividendes et dernier cours.
 * Les ETF (niveau indice) n'entrent pas dans l'univers : ni score, ni pairs, ni screener.
 */
async function loadNgxUniverseUncached(market: SecondaryMarketCode): Promise<NgxUniverse> {
  const allRows = await prisma.company.findMany({
    where: { exchange: market, isActive: true },
    select: {
      id: true,
      ticker: true,
      name: true,
      color: true,
      isin: true,
      description: true,
      listedSince: true,
      profileMeta: true,
      sector: { select: { slug: true, name: true } },
      financialRatios: {
        where: { year: { gte: 2010 } },
        select: {
          year: true,
          revenue: true,
          operatingIncome: true,
          netIncome: true,
          fcf: true,
          debtRatio: true,
          isCanonical: true,
          source: true,
        },
      },
      dividends: {
        select: {
          year: true,
          amount: true,
          exDate: true,
          paymentDate: true,
          isCanonical: true,
          source: true,
        },
      },
    },
  });

  const universeRows = allRows.filter((c) => !isIndexLevelInstrument(c.profileMeta));
  // Dernier cours canonique par PostgreSQL (LATERAL … LIMIT 1) : un `take` imbriqué
  // Prisma rapatriait tout l'historique de chaque société.
  const latest = await loadLatestCanonicalPrice(
    prisma,
    universeRows.map((c) => c.id)
  );
  const universe: CompanyInput[] = universeRows.map((c) => {
    const last = latest.get(c.id);
    const close = last ? Number(last.closePrice) : null;
    return {
      ticker: c.ticker,
      name: c.name,
      color: c.color,
      sectorSlug: c.sector.slug,
      sectorName: c.sector.name,
      board: boardOf(c.profileMeta),
      isin: displayIsin(c.isin, c.profileMeta),
      description: c.description,
      listedSince: isoDay(c.listedSince),
      profileMeta: c.profileMeta,
      close: close != null && close > 0 ? close : null,
      exchange: market,
      ratios: c.financialRatios.map(toRatio),
      dividends: c.dividends.map(toDividend),
    };
  });
  return { rows: universeRows.map((c) => ({ id: c.id, ticker: c.ticker })), universe };
}

export interface NgxUniverse {
  rows: Array<{ id: string; ticker: string }>;
  universe: CompanyInput[];
}

/** Univers relu directement en base (sans cache), juste après une ingestion. */
export function loadNgxUniverseFresh(market: SecondaryMarketCode = "NGX"): Promise<NgxUniverse> {
  return loadNgxUniverseUncached(market);
}

const loadUniverseCached = marketCachedLoader(loadNgxUniverseUncached, "ngx-universe-v2");

/** Univers (screener, fiches, vue d'ensemble), mis en cache 10 min et invalidé après chaque ingestion de la place. */
export function loadNgxUniverse(market: SecondaryMarketCode = "NGX"): Promise<NgxUniverse> {
  return loadUniverseCached(market);
}

export async function loadNgxSheet(ticker: string, market: SecondaryMarketCode = "NGX"): Promise<NgxSheetData | null> {
  const page = await loadNgxCompany(ticker, market);
  if (!page || page.indexLevel) return null;

  const { rows: universeRows, universe } = await loadNgxUniverse(market);

  const me = universe.find((c) => c.ticker === page.ticker);
  const meRow = universeRows.find((c) => c.ticker === page.ticker);
  if (!me || !meRow) return null;
  // Le cours de la fiche vient de la série présentée (ajustée des opérations sur titres).
  me.close = page.close;

  const [events, documents, rawYearEnds] = await Promise.all([
    prisma.companyEvent.findMany({
      where: { companyId: meRow.id },
      orderBy: { eventDate: "desc" },
      take: 60,
      select: {
        title: true,
        eventType: true,
        eventDate: true,
        endDate: true,
        comment: true,
        url: true,
        sourceName: true,
      },
    }),
    prisma.companyDocument.findMany({
      where: { companyId: meRow.id },
      orderBy: { publishedAt: "desc" },
      // GSE : la même publication existe sous /pressrelease/ et /financial-statement/ ; on lit plus
      // large pour garder 40 documents distincts après dédoublonnage.
      take: market === "GSE" ? 80 : 40,
      select: {
        title: true,
        filename: true,
        url: true,
        docType: true,
        periodLabel: true,
        publishedAt: true,
        sourceName: true,
      },
    }),
    // Dernière clôture brute de chaque année (PER historique = cours de fin d'exercice ÷ BPA publié).
    prisma.$queryRaw<Array<{ y: number; close: Prisma.Decimal }>>`
      SELECT DISTINCT ON (EXTRACT(YEAR FROM date)) EXTRACT(YEAR FROM date)::int AS y, close_price AS close
      FROM price_history
      WHERE company_id = ${meRow.id} AND is_canonical AND close_price > 0
      ORDER BY EXTRACT(YEAR FROM date), date DESC`.catch(() => [] as Array<{ y: number; close: Prisma.Decimal }>),
  ]);
  const rawYearEndPrices: Record<number, number> = {};
  for (const r of rawYearEnds) {
    const v = Number(r.close);
    if (Number.isInteger(Number(r.y)) && Number.isFinite(v) && v > 0) rawYearEndPrices[Number(r.y)] = v;
  }

  const today = new Date().toISOString().slice(0, 10);
  const universeMetrics = universe.map((c) => ({ c, m: computeCompanyMetrics(c, today) }));
  const series = page.series.map((p) => ({
    time: p.time,
    value: p.value,
    volume: p.volume ?? null,
  }));
  const model = buildNgxSheet({
    company: me,
    previousClose: page.previousClose,
    changePercent: page.changePercent,
    volume: page.volume,
    sessionDate: page.sessionDate,
    indicativeFcfa: page.indicativeFcfa,
    series,
    events: events.map((e) => ({
      title: e.title,
      eventType: e.eventType,
      eventDate: e.eventDate.toISOString().slice(0, 10),
      endDate: isoDay(e.endDate),
      comment: e.comment,
      url: e.url,
      sourceName: e.sourceName,
    })),
    documents: dedupeMarketDocuments(market, documents).slice(0, 40).map((d) => ({
      title: d.title,
      filename: d.filename,
      url: d.url,
      docType: d.docType,
      periodLabel: d.periodLabel,
      publishedAt: isoDay(d.publishedAt),
      sourceName: d.sourceName,
    })),
    universe,
    universeMetrics,
    today,
  });
  const fundamental = buildNgxFundamentalAnalysis({ market, company: me, model, universe, universeMetrics, series, today, rawYearEndPrices });
  const technical = ngxTechnicalAnalysis(series, market);
  const yearPrices = yearEndPrices(series);
  const comparison = await loadNgxComparisonDataset({
    market,
    company: me,
    universeMetrics,
    ownYearPrices: yearPrices,
  });
  return { page, model, fundamental, technical, yearPrices, comparison };
}
