// Construction pure des entrées NGX (et places secondaires) du module de valorisation.
// Base de titres : celle d'AUJOURD'HUI, comme le PER / PBR par capitalisation et la valeur indicative
// de la fiche (impliedEps / impliedBvps) : le nombre de Graham se compare au cours actuel, il doit donc
// être sur la même base (les attributions gratuites passées sont ainsi neutralisées).
import { usablePbr, usablePer } from "@/lib/fundamental/valuation-methods";
import { buildFinancialYears, quotePerReportingUnit, parseNgxProfileMeta } from "@/lib/ngx/fundamentals";
import type { CompanyInput, CompanyMetrics } from "@/lib/ngx/sheet-model";
import { valuationGroupFor } from "./classify";
import { median, type KSample } from "./graham";
import type { ValuationCompanyInput, YearValue } from "./types";

const FRESH_YEARS = 2;
const SECTOR_YIELD_MIN_PEERS = 4;
const YIELD_MAX = 25;

function finite(x: number | null | undefined): x is number {
  return x != null && Number.isFinite(x);
}

interface Built {
  input: ValuationCompanyInput;
  sample: KSample;
  yieldPercent: number | null;
  dps: number | null;
}

function dividendsByYear(rows: CompanyInput["dividends"]): YearValue[] {
  const best = new Map<number, { amount: number; canonical: boolean }>();
  for (const r of rows) {
    if (!Number.isInteger(r.year) || !finite(r.amount)) continue;
    const prev = best.get(r.year);
    if (!prev || (r.isCanonical && !prev.canonical)) best.set(r.year, { amount: r.amount, canonical: r.isCanonical });
  }
  return [...best.entries()].sort((a, b) => a[0] - b[0]).map(([year, v]) => ({ year, value: v.amount }));
}

function buildOne(c: CompanyInput, m: CompanyMetrics, exchange: string, asOfYear: number): Built {
  const meta = parseNgxProfileMeta(c.profileMeta);
  const years = buildFinancialYears(c.ratios, meta);
  const shares = meta.sharesOutstanding?.value ?? null;
  const toNgn = quotePerReportingUnit(meta, exchange);
  const price = finite(c.close) && c.close > 0 ? c.close : null;

  const epsHistory: YearValue[] =
    shares && shares > 0 && toNgn != null
      ? years
          .filter((y) => finite(y.netIncomeBn))
          .map((y) => ({ year: y.year, value: ((y.netIncomeBn as number) * toNgn * 1e9) / shares }))
      : [];
  const netIncomeHistory: YearValue[] = years.map((y) => ({ year: y.year, value: y.netIncomeBn }));
  const bvps = m.pbrStatus === "ok" && finite(m.impliedBvps) ? m.impliedBvps : null;

  const pe = m.perStatus === "ok" ? usablePer(m.per) : null;
  const pb = m.pbrStatus === "ok" ? usablePbr(m.pbr) : null;

  const dividendHistory = dividendsByYear(c.dividends);
  const lastDiv = [...dividendHistory].reverse().find((d) => finite(d.value) && (d.value as number) > 0);
  const dps = lastDiv && asOfYear - lastDiv.year <= FRESH_YEARS ? (lastDiv.value as number) : null;
  const yieldPercent = dps != null && price != null ? (dps / price) * 100 : null;
  const latestDebt = [...years].reverse().find((y) => finite(y.debtRatioPercent));
  const sector = c.sectorName || c.sectorSlug;

  return {
    input: {
      exchange,
      ticker: c.ticker,
      name: c.name,
      sector,
      price,
      asOfYear,
      epsHistory,
      netIncomeHistory,
      bvps,
      bvpsSource: bvps != null ? "equity" : null,
      dividendHistory,
      debtToEquityPercent: latestDebt?.debtRatioPercent ?? null,
      currentRatio: null,
      roePercent: m.roePercent,
      otherFairValues: [],
    },
    sample: {
      exchange,
      group: valuationGroupFor({ ticker: c.ticker, name: c.name, sector }),
      peTimesPb: pe != null && pb != null ? pe * pb : null,
    },
    yieldPercent: yieldPercent != null && yieldPercent > 0 && yieldPercent <= YIELD_MAX ? yieldPercent : null,
    dps,
  };
}

export function buildSecondaryInputs(
  universe: ReadonlyArray<{ c: CompanyInput; m: CompanyMetrics }>,
  exchange: string,
  asOfYear: number,
): { inputs: ValuationCompanyInput[]; samples: KSample[] } {
  const built = universe.map(({ c, m }) => buildOne(c, m, exchange, asOfYear));
  const exchangeMedian = median(built.map((b) => b.yieldPercent).filter((v): v is number => v != null));
  const bySector = new Map<string, number[]>();
  for (const b of built) {
    if (b.yieldPercent == null) continue;
    const list = bySector.get(b.input.sector) ?? [];
    list.push(b.yieldPercent);
    bySector.set(b.input.sector, list);
  }
  for (const b of built) {
    if (b.dps == null) continue;
    const peers = bySector.get(b.input.sector) ?? [];
    const ref = peers.length >= SECTOR_YIELD_MIN_PEERS ? median(peers) : exchangeMedian;
    if (ref != null && ref > 0) b.input.otherFairValues.push({ method: "DIVIDEND", value: b.dps / (ref / 100) });
  }
  return { inputs: built.map((b) => b.input), samples: built.map((b) => b.sample) };
}
