// Audit hors ligne de l'analyse GSE (phase 4.1) : rejoue le moteur de score, de signal et de
// valorisation sur un export JSON de données réelles (lecture seule, aucun accès base).
//
//   npm run gse:analysis-audit -- <export.json> [--json out.json]
//
// L'export contient { companies, ratios, divs, series } (voir docs/gse-analyse.md). Sert à vérifier
// la distribution des scores et des signaux AVANT publication (même méthode que la PR #155).
import { readFileSync, writeFileSync } from "fs";
import { isIndexLevelInstrument } from "@/lib/markets/instrument-type";
import { buildNgxSheet, computeCompanyMetrics, type CompanyInput } from "@/lib/ngx/sheet-model";
import { ngxTechnicalSignal } from "@/lib/ngx/technical-signal";
import { DEFAULT_VALUATION_CONFIG } from "@/lib/valuation/config";
import { evaluateCompany } from "@/lib/valuation/engine";
import { calibrateK } from "@/lib/valuation/graham";
import { buildSecondaryInputs } from "@/lib/valuation/ngx-inputs";

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const day = (v: unknown): string | null => (typeof v === "string" && v ? v.slice(0, 10) : null);

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && a !== args[args.indexOf("--json") + 1]);
if (!file) throw new Error("usage : gse:analysis-audit <export.json> [--json out.json]");
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const data = JSON.parse(readFileSync(file, "utf8")) as {
  companies: Row[];
  ratios: Row[];
  divs: Row[];
  series: Record<string, Array<{ time: string; value: number; volume: number | null }>>;
};

const all = Object.values(data.series).flat();
const today = all.reduce((m, p) => (p.time > m ? p.time : m), "0000-00-00");

const universe: CompanyInput[] = data.companies
  .filter((c) => !isIndexLevelInstrument(c.profile_meta))
  .map((c) => {
    const ticker = String(c.ticker);
    const series = data.series[ticker] ?? [];
    const close = series.length ? series[series.length - 1]!.value : null;
    return {
      ticker,
      name: String(c.name),
      color: (c.color as string) ?? null,
      sectorSlug: String(c.sector_slug),
      sectorName: String(c.sector_name),
      board: ((c.profile_meta as Row | null)?.board as string) ?? null,
      isin: (c.isin as string) ?? null,
      description: (c.description as string) ?? null,
      listedSince: day(c.listed_since),
      profileMeta: c.profile_meta,
      close,
      exchange: "GSE",
      ratios: data.ratios
        .filter((r) => r.ticker === ticker)
        .map((r) => ({
          year: Number(r.year),
          revenue: num(r.revenue),
          operatingIncome: num(r.operating_income),
          netIncome: num(r.net_income),
          fcf: num(r.fcf),
          debtRatio: num(r.debt_ratio),
          isCanonical: r.is_canonical === true,
          source: String(r.source),
        })),
      dividends: data.divs
        .filter((d) => d.ticker === ticker)
        .map((d) => ({
          year: Number(d.year),
          amount: Number(d.amount),
          exDate: day(d.ex_date),
          paymentDate: day(d.payment_date),
          isCanonical: d.is_canonical === true,
          source: String(d.source),
        })),
    };
  });

const universeMetrics = universe.map((c) => ({ c, m: computeCompanyMetrics(c, today) }));
const { inputs, samples } = buildSecondaryInputs(universeMetrics, "GSE", Number(today.slice(0, 4)));
const calibration = calibrateK(samples, DEFAULT_VALUATION_CONFIG.calibration);

const rows = universe.map((company) => {
  const series = data.series[company.ticker] ?? [];
  const model = buildNgxSheet({
    company,
    previousClose: null,
    changePercent: null,
    volume: null,
    sessionDate: null,
    indicativeFcfa: null,
    series,
    events: [],
    documents: [],
    universe,
    universeMetrics,
    today,
  });
  const tech = ngxTechnicalSignal(series, "GSE");
  const valuation = evaluateCompany(inputs.find((i) => i.ticker === company.ticker)!, calibration, DEFAULT_VALUATION_CONFIG);
  const last60 = series.slice(-60);
  const traded60 = last60.length ? last60.filter((p) => (p.volume ?? 0) > 0).length / last60.length : null;
  const s = model.score;
  return {
    ticker: company.ticker,
    traded60,
    mode: s.mode,
    overall: s.overall,
    band: s.band,
    confidence: s.confidence,
    anomaly: s.priceAnomaly,
    pillars: Object.fromEntries(Object.entries(s.pillars).map(([k, p]) => [k, p.score])),
    liquidityPts: s.pillars.risk.components.find((c) => c.key === "liquidity")?.points ?? null,
    signal: tech?.signal.label ?? null,
    signalConfidence: tech?.confidence ?? null,
    illiquid: tech?.illiquid ?? null,
    guard: tech?.guard ?? null,
    scoreIlliquid: s.illiquid,
    scoreThin: s.thinTrading,
    valuation: valuation.available === false ? "indisponible" : (valuation.confidence ?? "?"),
    valuationReason: (valuation as { nullReason?: string }).nullReason ?? null,
    trading: model.policies.find((p) => p.type === "TRADING")?.verdict ?? null,
  };
});

const tally = (pick: (r: (typeof rows)[number]) => unknown) => {
  const out: Record<string, number> = {};
  for (const r of rows) out[String(pick(r))] = (out[String(pick(r))] ?? 0) + 1;
  return out;
};
console.table(rows.map((r) => ({ ...r, pillars: JSON.stringify(r.pillars) })));
console.log("séance de référence", today, "titres", rows.length);
console.log("signal technique", tally((r) => r.signal));
console.log("confiance du signal", tally((r) => r.signalConfidence));
console.log("note (tranche)", tally((r) => r.band));
console.log("confiance de la note", tally((r) => r.confidence));
console.log("mode", tally((r) => r.mode));
console.log("garde-fou du signal", tally((r) => r.guard));
console.log("note : titre inactif / peu échangé", tally((r) => (r.scoreIlliquid ? "inactif" : r.scoreThin ? "peu échangé" : "normal")));
console.log("valorisation", tally((r) => r.valuation));
console.log("conclusion Trading", tally((r) => r.trading));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 2));
