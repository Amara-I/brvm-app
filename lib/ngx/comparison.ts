import { MARKET_REGISTRY } from "@/lib/markets/registry";
/**
 * Pairs et jeu de données « Projection / Comparaison » pour une fiche NGX.
 * Aucune lecture base ici : les cours annuels et les métriques sont fournis
 * par l’appelant. Une donnée absente reste vide ou nulle (affichage N/D).
 * Les pairs sont les sociétés NGX du même groupe sectoriel (banques séparées
 * des assureurs), triées par capitalisation décroissante.
 */

import type { CompanyFullDataset } from "@/lib/api/companies-full-dataset";
import { calcMetrics, type CalcMetricsResult } from "@/lib/calc/calc-metrics";
import { adjustmentFingerprint, adjustSeries } from "@/lib/corporate-actions/adjust";
import type { AdjustmentAction } from "@/lib/corporate-actions/types";
import type { ChartSeriesMetaPayload } from "@/lib/charts/chart-series-cache";
import { cleanNgxName, ngxSectorGroup, type NgxSectorGroup } from "@/lib/ngx/sectors";
import { computeCompanyMetrics, type CompanyInput, type CompanyMetrics, type DividendRowLike } from "@/lib/ngx/sheet-model";

export const NGX_FLAG = "🇳🇬";

/** Pays affiché pour une place secondaire (NGX par défaut, comportement historique). */
export function comparisonCountry(exchange: string | null | undefined): { country: string; flag: string } {
  const code = String(exchange ?? "NGX").toUpperCase();
  if (code === "GSE") return { country: "Ghana", flag: MARKET_REGISTRY.GSE.flag };
  return { country: "Nigeria", flag: NGX_FLAG };
}
export const NGX_DEFAULT_COLOR = "#D4A843";
/** Même plafond que la comparaison BRVM. */
export const NGX_COMPARISON_MAX_SELECTED = 3;

/** Familles NGX → secteurs du profil de risque (lib/calc/risk-analysis.ts). */
export const NGX_RISK_SECTOR: Record<NgxSectorGroup, string> = {
  BANKING: "Banques",
  INSURANCE: "Services Financiers",
  FINANCIAL_SERVICES: "Services Financiers",
  CONSUMER_GOODS: "Conso. Base",
  OIL_GAS: "Énergie",
  INDUSTRIAL_GOODS: "Industrie",
  ICT: "Télécoms",
  AGRICULTURE: "Agriculture",
  HEALTHCARE: "Santé",
  CONSTRUCTION_REAL_ESTATE: "Construction et immobilier",
  SERVICES: "Services",
  CONGLOMERATES: "Conglomérats",
  NATURAL_RESOURCES: "Ressources naturelles",
  UTILITIES: "Services Publics",
  OTHER: "Autres",
};

function finite(n: number | null | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

export type NgxPeerRow = { c: CompanyInput; m: CompanyMetrics };

/** Pairs du même groupe sectoriel, hors titre lui-même, capitalisation décroissante. */
export function selectNgxSectorPeers(universeMetrics: readonly NgxPeerRow[], ticker: string): NgxPeerRow[] {
  const me = universeMetrics.find((x) => x.c.ticker === ticker);
  if (!me) return [];
  const group = ngxSectorGroup(me.c.ticker, me.c.sectorSlug || me.c.sectorName, me.c.exchange);
  return universeMetrics
    .filter(
      (x) =>
        x.c.ticker !== ticker && ngxSectorGroup(x.c.ticker, x.c.sectorSlug || x.c.sectorName, x.c.exchange) === group,
    )
    .sort(
      (a, b) =>
        (b.m.marketCapBn ?? -1) - (a.m.marketCapBn ?? -1) || a.c.ticker.localeCompare(b.c.ticker),
    );
}

export function countPositiveYears(prices: Record<number, number>): number {
  return Object.values(prices).filter((v) => typeof v === "number" && v > 0).length;
}

/**
 * Tickers sélectionnés par défaut : le titre, puis les pairs du secteur
 * qui ont au moins deux années de cours, puis les autres, dans la limite de 3.
 */
export function defaultNgxComparisonTickers(
  ticker: string,
  peers: ReadonlyArray<{ ticker: string; prices: Record<number, number> }>,
  max = NGX_COMPARISON_MAX_SELECTED,
): string[] {
  const withHistory = peers.filter((p) => countPositiveYears(p.prices) >= 2);
  const rest = peers.filter((p) => countPositiveYears(p.prices) < 2);
  return [ticker, ...withHistory.map((p) => p.ticker), ...rest.map((p) => p.ticker)].slice(0, max);
}

/** Années civiles continues entre la plus ancienne et la plus récente clôture positive. */
export function comparisonYearsFromPrices(maps: ReadonlyArray<Record<number, number>>): number[] {
  const years: number[] = [];
  for (const prices of maps) {
    for (const [raw, value] of Object.entries(prices)) {
      const year = Number(raw);
      if (Number.isInteger(year) && typeof value === "number" && value > 0) years.push(year);
    }
  }
  if (years.length === 0) return [];
  const start = Math.min(...years);
  const end = Math.max(...years);
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

/** Dividendes par année ; une ligne canonique écrase une ligne non canonique du même exercice. */
export function dividendsByYear(rows: readonly DividendRowLike[]): Record<number, number> {
  const out: Record<number, number> = {};
  const sorted = [...rows].sort(
    (a, b) => a.year - b.year || Number(a.isCanonical) - Number(b.isCanonical),
  );
  for (const row of sorted) {
    if (Number.isInteger(row.year) && finite(row.amount)) out[row.year] = row.amount;
  }
  return out;
}

function applyYearlyAdjustment(
  closes: Record<string, number>,
  actions: readonly AdjustmentAction[],
  alreadyAdjusted: boolean,
): Record<number, number> {
  const points = Object.entries(closes)
    .map(([year, value]) => ({ time: `${year}-12-31`, value: Number(value) }))
    .filter((p) => /^\d{4}-/.test(p.time) && p.value > 0);
  const series = alreadyAdjusted ? points : adjustSeries(points, [...actions]);
  const out: Record<number, number> = {};
  for (const point of series) out[Number(point.time.slice(0, 4))] = point.value;
  return out;
}

/** Clôtures annuelles d’une ligne `chart_series.meta`, ajustées si l’empreinte est absente ou périmée. */
export function yearlyClosesFromChartMeta(
  meta: unknown,
  actions: readonly AdjustmentAction[] = [],
): Record<number, number> {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const rec = meta as ChartSeriesMetaPayload;
  const closes = rec.yearlyCloses ?? {};
  const alreadyAdjusted =
    typeof rec.adjustmentFingerprint === "string" &&
    rec.adjustmentFingerprint === adjustmentFingerprint([...actions]);
  return applyYearlyAdjustment(closes, actions, alreadyAdjusted);
}

/** Clôtures annuelles brutes (price_history), toujours passées à l’ajustement des opérations sur titres. */
export function yearlyClosesFromRawMap(
  closes: Record<string, number>,
  actions: readonly AdjustmentAction[] = [],
): Record<number, number> {
  return applyYearlyAdjustment(closes, actions, false);
}

export function toNgxComparisonCompany(args: {
  company: CompanyInput;
  metrics: CompanyMetrics;
  prices: Record<number, number>;
}): CompanyFullDataset {
  const { company, metrics, prices } = args;
  const group = ngxSectorGroup(company.ticker, company.sectorSlug || company.sectorName, company.exchange);
  return {
    ticker: company.ticker,
    name: cleanNgxName(company.name),
    // Pays et drapeau de la place de la société (la GSE affichait « Nigeria » et 🇳🇬).
    country: comparisonCountry(company.exchange).country,
    countryFlag: comparisonCountry(company.exchange).flag,
    // Groupe sectoriel (pas le libellé officiel) : la comparaison BRVM filtre sur `sector`,
    // et les banques ne doivent pas être mêlées aux assureurs.
    sector: group,
    per: finite(metrics.per) ? metrics.per : 0,
    mktcap: finite(metrics.marketCapBn) ? metrics.marketCapBn : 0,
    roe: finite(metrics.roePercent) ? metrics.roePercent : null,
    netMargin: finite(metrics.netMarginPercent) ? metrics.netMarginPercent : null,
    debtRatio: null,
    pbRatio: finite(metrics.pbr) ? metrics.pbr : null,
    revenueGrowth: finite(metrics.revenueCagrPercent) ? metrics.revenueCagrPercent : null,
    fcf: null,
    prevPer: null,
    prevMktcap: null,
    prevRoe: null,
    prevNetMargin: null,
    prevDebtRatio: null,
    prevPbRatio: null,
    prevRevenueGrowth: null,
    prevFcf: null,
    prices,
    dividends: dividendsByYear(company.dividends),
    color: company.color?.trim() || NGX_DEFAULT_COLOR,
    dataSource: null,
    lastSyncedAt: null,
  };
}

export function metricsForNgxComparisonCompany(company: CompanyFullDataset, years: number[]): CalcMetricsResult {
  const group = company.sector as NgxSectorGroup;
  return calcMetrics({
    years,
    prices: company.prices,
    dividends: company.dividends,
    per: company.per,
    mktcap: company.mktcap,
    sector: NGX_RISK_SECTOR[group] ?? company.sector,
  });
}

export interface NgxComparisonDataset {
  company: CompanyFullDataset;
  /** Titre courant en tête, puis les pairs du même groupe, capi. décroissante. */
  peers: CompanyFullDataset[];
  years: number[];
  metrics: CalcMetricsResult;
}

/** Assemble le jeu projeté / comparé à partir des cours annuels déjà chargés. */
export function buildNgxComparisonDataset(args: {
  company: CompanyInput;
  universeMetrics: readonly NgxPeerRow[];
  yearPricesByTicker: Record<string, Record<number, number>>;
}): NgxComparisonDataset {
  const { company, universeMetrics, yearPricesByTicker } = args;
  const ownMetrics =
    universeMetrics.find((x) => x.c.ticker === company.ticker)?.m ??
    computeCompanyMetrics(company, new Date().toISOString().slice(0, 10));
  const peers = selectNgxSectorPeers(universeMetrics, company.ticker);
  const ownPrices = yearPricesByTicker[company.ticker] ?? {};
  const own = toNgxComparisonCompany({ company, metrics: ownMetrics, prices: ownPrices });
  const peerCompanies = peers.map((row) =>
    toNgxComparisonCompany({
      company: row.c,
      metrics: row.m,
      prices: yearPricesByTicker[row.c.ticker] ?? {},
    }),
  );
  // Pairs avec un historique utilisable d’abord, pour la sélection par défaut du panneau.
  const ranked = [...peerCompanies].sort((a, b) => {
    const ha = countPositiveYears(a.prices) >= 2 ? 0 : 1;
    const hb = countPositiveYears(b.prices) >= 2 ? 0 : 1;
    if (ha !== hb) return ha - hb;
    return (b.mktcap || 0) - (a.mktcap || 0) || a.ticker.localeCompare(b.ticker);
  });
  const list = [own, ...ranked];
  const years = comparisonYearsFromPrices(list.map((c) => c.prices));
  return {
    company: own,
    peers: list,
    years,
    metrics: metricsForNgxComparisonCompany(own, years),
  };
}
