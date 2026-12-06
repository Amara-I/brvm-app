// Construction pure des entrées BRVM du module de valorisation (testée sans base).
// BPA = résultat net (Mds FCFA) × 1e9 / titres actuels (restatés après division) ;
// ANPA = fonds propres (résultat / ROE publié) / titres, sinon cours / PBR (fiabilité moindre).
import { historicalPerMedian, usablePbr, usablePer } from "@/lib/fundamental/valuation-methods";
import { median } from "./graham";
import { valuationGroupFor } from "./classify";
import type { KSample } from "./graham";
import type { FairValue, ValuationCompanyInput, YearValue } from "./types";

export interface BrvmRawCompany {
  ticker: string;
  name: string;
  sector: string;
  /** Titres en circulation, déjà restatés après division. */
  shares: number | null;
  price: number | null;
  /** Résultat net par exercice (Mds FCFA). */
  income: ReadonlyArray<{ year: number; netIncome: number | null }>;
  /** Ratios canoniques par exercice. */
  ratios: ReadonlyArray<{ year: number; per: number | null; pbRatio: number | null; roe: number | null }>;
  currentPbr: number | null;
  currentRoe: number | null;
  currentDebtRatio: number | null;
  /** Dividende par action par exercice (déjà ajusté des divisions). */
  dividends: Record<number, number>;
}

/** Âge maximal (années) d'un exercice pour alimenter ANPA, PER courant ou dividende. */
const FRESH_YEARS = 2;
/** Pairs minimum pour un rendement sectoriel ; sinon médiane de la place. */
const SECTOR_YIELD_MIN_PEERS = 4;
const HIST_PB_MIN_YEARS = 3;
const YIELD_MAX = 25;
/** Un PER historique médian sous ce seuil trahit une donnée incohérente. */
const HIST_PER_MIN = 3;

function finite(x: number | null | undefined): x is number {
  return x != null && Number.isFinite(x);
}

function latest<T extends { year: number }>(rows: readonly T[], pick: (r: T) => number | null): { year: number; value: number } | null {
  let best: { year: number; value: number } | null = null;
  for (const r of rows) {
    const v = pick(r);
    if (!finite(v)) continue;
    if (!best || r.year > best.year) best = { year: r.year, value: v };
  }
  return best;
}

export interface BrvmBuild {
  input: ValuationCompanyInput;
  sample: KSample;
  /** Rendement courant (%), pour la médiane sectorielle. */
  yieldPercent: number | null;
  dps: number | null;
}

function buildOne(raw: BrvmRawCompany, asOfYear: number): BrvmBuild {
  const shares = finite(raw.shares) && raw.shares > 0 ? raw.shares : null;
  const price = finite(raw.price) && raw.price > 0 ? raw.price : null;
  const epsHistory: YearValue[] = shares
    ? raw.income
        .filter((r) => finite(r.netIncome))
        .map((r) => ({ year: r.year, value: ((r.netIncome as number) * 1e9) / shares }))
    : [];
  const netIncomeHistory: YearValue[] = raw.income.map((r) => ({ year: r.year, value: r.netIncome }));
  const lastAccountsYear = latest(raw.income, (r) => r.netIncome)?.year ?? null;

  // ANPA : dernier exercice frais avec résultat et ROE publiés.
  let bvps: number | null = null;
  let bvpsSource: ValuationCompanyInput["bvpsSource"] = null;
  if (shares) {
    const roeByYear = new Map(raw.ratios.map((r) => [r.year, r.roe]));
    const candidates = raw.income
      .filter((r) => finite(r.netIncome) && asOfYear - r.year <= FRESH_YEARS)
      .sort((a, b) => b.year - a.year);
    for (const row of candidates) {
      const roe = roeByYear.get(row.year);
      if (!finite(roe) || roe === 0 || row.netIncome === 0) continue;
      const equityBn = (row.netIncome as number) / (roe / 100);
      bvps = (equityBn * 1e9) / shares;
      bvpsSource = "equity";
      break;
    }
  }
  if (bvps == null && price != null) {
    const pbr = usablePbr(raw.currentPbr);
    if (pbr != null) {
      bvps = price / pbr;
      bvpsSource = "pbr";
    }
  }

  const epsLatest = latest(epsHistory, (r) => r.value);
  const freshEps = epsLatest && asOfYear - epsLatest.year <= FRESH_YEARS ? epsLatest.value : null;
  const pe = price != null && freshEps != null && freshEps > 0 ? usablePer(price / freshEps) : null;
  const pb = price != null && bvps != null && bvps > 0 ? usablePbr(price / bvps) : null;

  const otherFairValues: FairValue[] = [];
  const histPer = historicalPerMedian(raw.ratios, lastAccountsYear);
  if (histPer && histPer.median >= HIST_PER_MIN && freshEps != null && freshEps > 0) {
    otherFairValues.push({ method: "HIST_PE", value: histPer.median * freshEps });
  }
  const pbHistory = raw.ratios
    .filter((r) => lastAccountsYear == null || r.year <= lastAccountsYear)
    .map((r) => usablePbr(r.pbRatio))
    .filter((v): v is number => v != null);
  if (pbHistory.length >= HIST_PB_MIN_YEARS && bvps != null && bvps > 0 && bvpsSource === "equity") {
    const m = median(pbHistory);
    if (m != null) otherFairValues.push({ method: "HIST_PB", value: m * bvps });
  }

  const dividendHistory: YearValue[] = Object.entries(raw.dividends)
    .map(([y, v]) => ({ year: Number(y), value: finite(v) ? v : null }))
    .filter((d) => Number.isInteger(d.year))
    .sort((a, b) => a.year - b.year);
  const lastDiv = latest(dividendHistory, (d) => d.value);
  const dps = lastDiv && lastDiv.value > 0 && asOfYear - lastDiv.year <= FRESH_YEARS ? lastDiv.value : null;
  const yieldPercent = dps != null && price != null ? (dps / price) * 100 : null;

  return {
    input: {
      exchange: "BRVM",
      ticker: raw.ticker,
      name: raw.name,
      sector: raw.sector,
      price,
      asOfYear,
      epsHistory,
      netIncomeHistory,
      bvps,
      bvpsSource,
      dividendHistory,
      debtToEquityPercent: finite(raw.currentDebtRatio) ? raw.currentDebtRatio : null,
      currentRatio: null,
      roePercent: finite(raw.currentRoe) ? raw.currentRoe : null,
      otherFairValues,
    },
    sample: {
      exchange: "BRVM",
      group: valuationGroupFor(raw),
      peTimesPb: pe != null && pb != null ? pe * pb : null,
    },
    yieldPercent: yieldPercent != null && yieldPercent > 0 && yieldPercent <= YIELD_MAX ? yieldPercent : null,
    dps,
  };
}

/** Entrées de toutes les sociétés + échantillon de calibration de K + juste valeur « dividende ». */
export function buildBrvmInputs(
  companies: readonly BrvmRawCompany[],
  asOfYear: number,
): { inputs: ValuationCompanyInput[]; samples: KSample[] } {
  const built = companies.map((c) => buildOne(c, asOfYear));
  const exchangeYields = built.map((b) => b.yieldPercent).filter((v): v is number => v != null);
  const exchangeMedian = median(exchangeYields);
  const bySector = new Map<string, number[]>();
  for (const b of built) {
    if (b.yieldPercent == null) continue;
    const list = bySector.get(b.input.sector) ?? [];
    list.push(b.yieldPercent);
    bySector.set(b.input.sector, list);
  }
  for (const b of built) {
    if (b.dps == null) continue;
    const sectorYields = bySector.get(b.input.sector) ?? [];
    const ref = sectorYields.length >= SECTOR_YIELD_MIN_PEERS ? median(sectorYields) : exchangeMedian;
    if (ref != null && ref > 0) b.input.otherFairValues.push({ method: "DIVIDEND", value: b.dps / (ref / 100) });
  }
  return { inputs: built.map((b) => b.input), samples: built.map((b) => b.sample) };
}
