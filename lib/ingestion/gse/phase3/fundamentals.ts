// GSE (phase 3) — fondamentaux revus à la main → lignes financial_ratios + profile_meta.gseFundamentals.
//
// Entrée : `fundamentals.reviewed.json`, saisi d'après les états financiers publiés sur gse.com.gh (une source
// et une page par exercice). Montants dans l'unité des comptes (`unit`, en général milliers de GH₵) ; BPA en GH₵.
// Sortie : montants en milliards de GH₵ (convention financial_ratios / NGX). Aucune valeur n'est inventée :
// un champ absent reste N/D.

import type { MetaRow, RatioRow } from "./sql";

export type GseFundamentalsConfidence = "high" | "medium" | "low";

export interface ReviewedYear {
  /** Chiffre d'affaires (ou produit net bancaire / primes nettes pour banques et assureurs). */
  revenue?: number | null;
  operatingIncome?: number | null;
  /** Résultat net part du groupe (sinon résultat net, voir `notes`). */
  netIncome?: number | null;
  /** Capitaux propres part du groupe à la clôture. */
  equity?: number | null;
  /** BPA de base publié, en GH₵. */
  eps?: number | null;
  sourceUrl: string;
  /** Pages du PDF (indicatif, pour la relecture). */
  pages?: string;
  confidence?: GseFundamentalsConfidence;
}

export interface ReviewedCompany {
  /** Multiplicateur de l'unité des montants : 1000 pour « GH¢'000 », 1 pour des cedis. */
  unit: number;
  scope?: "group" | "company";
  sharesOutstanding?: { value: number; asOf: string; sourceUrl: string } | null;
  years: Record<string, ReviewedYear>;
  notes?: string;
}

export interface ReviewedFundamentals {
  companies: Record<string, ReviewedCompany>;
}

export interface FundamentalsReport {
  companies: number;
  years: number;
  /** Sociétés avec au moins un BPA (ou résultat net + titres) et des capitaux propres : nombre de Graham calculable. */
  grahamReady: string[];
  missing: Record<string, string[]>;
  rejected: string[];
}

const toBn = (v: number | null | undefined, unit: number): number | null =>
  v == null || !Number.isFinite(v) ? null : (v * unit) / 1e9;

function pct(num: number | null, den: number | null): number | null {
  if (num == null || den == null || den <= 0) return null;
  const v = (num / den) * 100;
  // numeric(6,2) : |v| < 10 000
  return Math.abs(v) < 9999 ? Math.round(v * 100) / 100 : null;
}

export function buildFundamentalsRows(
  reviewed: ReviewedFundamentals,
  known: ReadonlySet<string>,
): { ratios: RatioRow[]; meta: MetaRow[]; report: FundamentalsReport } {
  const ratios: RatioRow[] = [];
  const meta: MetaRow[] = [];
  const report: FundamentalsReport = { companies: 0, years: 0, grahamReady: [], missing: {}, rejected: [] };
  for (const [ticker, c] of Object.entries(reviewed.companies).sort(([a], [b]) => a.localeCompare(b))) {
    if (!known.has(ticker)) {
      report.rejected.push(`${ticker} : inconnu du référentiel GSE`);
      continue;
    }
    if (!(c.unit > 0)) {
      report.rejected.push(`${ticker} : unité invalide`);
      continue;
    }
    const years: Record<string, Record<string, unknown>> = {};
    let hasEarnings = false;
    let hasEquity = false;
    const missing: string[] = [];
    for (const [key, y] of Object.entries(c.years).sort(([a], [b]) => Number(a) - Number(b))) {
      const year = Number(key);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        report.rejected.push(`${ticker} ${key} : exercice invalide`);
        continue;
      }
      const revenueBn = toBn(y.revenue, c.unit);
      const operatingIncomeBn = toBn(y.operatingIncome, c.unit);
      const netIncomeBn = toBn(y.netIncome, c.unit);
      const equityBn = toBn(y.equity, c.unit);
      if (y.eps != null && Math.abs(y.eps) > 1000) {
        report.rejected.push(`${ticker} ${year} : BPA ${y.eps} GH₵ invraisemblable (pesewas ?)`);
        continue;
      }
      if (netIncomeBn != null || y.eps != null) hasEarnings = true;
      if (equityBn != null && equityBn > 0) hasEquity = true;
      if (netIncomeBn == null) missing.push(`${year}:résultat net`);
      if (equityBn == null) missing.push(`${year}:capitaux propres`);
      ratios.push({
        ticker,
        year,
        revenueBn,
        operatingIncomeBn,
        netIncomeBn,
        netMarginPercent: pct(netIncomeBn, revenueBn),
        roePercent: pct(netIncomeBn, equityBn),
      });
      const conf = y.confidence ?? "high";
      years[String(year)] = {
        ...(equityBn != null ? { equityBn, equityConfidence: conf } : {}),
        ...(y.eps != null ? { epsNgn: y.eps, epsConfidence: conf } : {}),
        revenueBn,
        operatingIncomeBn,
        netIncomeBn,
        sourceUrl: y.sourceUrl,
        ...(y.pages ? { pages: y.pages } : {}),
      };
      report.years += 1;
    }
    if (!Object.keys(years).length) continue;
    report.companies += 1;
    if (hasEarnings && hasEquity && (c.sharesOutstanding?.value ?? 0) > 0) report.grahamReady.push(ticker);
    if (!c.sharesOutstanding) missing.push("titres en circulation");
    if (missing.length) report.missing[ticker] = missing;
    meta.push({
      ticker,
      gseFundamentals: {
        reportingCurrency: "GHS",
        scope: c.scope ?? "group",
        sharesOutstanding: c.sharesOutstanding ?? null,
        years,
        ...(c.notes ? { notes: c.notes } : {}),
      },
    });
  }
  return { ratios, meta, report };
}
