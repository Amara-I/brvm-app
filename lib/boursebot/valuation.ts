// Valorisation d'une société pour BourseBot : fourchette de valeurs indicatives,
// projection 2026–2028 (lib/fundamental/forward-valuation.ts) et lecture par
// type de portefeuille, telles qu'affichées sur l'onglet Analyse fondamentale.
// Réservé aux membres (même règle que la fiche : le teaser visiteur retire la projection).
import { marketCurrencyLabel } from "@/lib/markets/registry";
import type { BrvmFundamentalAnalysis } from "@/lib/fundamental/brvm-analysis";
import { can, type Viewer } from "@/lib/entitlements/viewer";
import { companyLink } from "./links";
import type { Exchange } from "./screen";

export interface ValuationSource {
  ticker: string;
  name: string;
  exchange: Exchange;
  price: number | null;
  sessionDate: string | null;
  analysis: Pick<
    BrvmFundamentalAnalysis,
    "valuation" | "policies" | "adapted" | "partial" | "unfavorable" | "insufficient" | "dividends" | "performance" | "staleAccountsYear"
  >;
}

export const VALUATION_MEMBERS_NOTE_FR =
  "Valorisation, projection 2026–2028 et lecture par type de portefeuille réservées aux membres : créer un compte gratuit sur /inscription.";

const METHOD_FR: Record<string, string> = {
  SECTOR_PER: "PER du secteur",
  SECTOR_PBR: "PBR du secteur",
  DIVIDEND_YIELD: "Rendement du secteur",
  DDM: "Actualisation des dividendes (Gordon)",
  HISTORICAL_PE: "PER historique médian",
  GORDON: "Actualisation des dividendes (Gordon)",
};

const VERDICT_FR: Record<string, string> = {
  BELOW: "cours sous la fourchette (décote apparente)",
  WITHIN: "cours dans la fourchette",
  ABOVE: "cours au-dessus de la fourchette (prime apparente)",
  UNKNOWN: "N/D",
};

const POLICY_FR: Record<string, string> = {
  FAVORABLE: "adapté",
  MIXED: "partiellement adapté",
  UNFAVORABLE: "peu adapté",
  INSUFFICIENT: "données insuffisantes",
};

function r(value: number | null | undefined, digits = 2): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export function presentValuation(src: ValuationSource, viewer: Viewer) {
  const base = {
    found: true as const,
    ticker: src.ticker,
    name: src.name,
    exchange: src.exchange,
    currency: marketCurrencyLabel(src.exchange),
    price: r(src.price),
    sessionDate: src.sessionDate ?? "N/D",
    href: companyLink(src.ticker, src.exchange),
  };
  if (viewer.gated || !can(viewer, "sheet.projection")) {
    return { ...base, membersOnly: true as const, note: VALUATION_MEMBERS_NOTE_FR };
  }
  const { valuation, dividends, performance } = src.analysis;
  const s = valuation.summary;
  const f = valuation.forward;
  return {
    ...base,
    membersOnly: false as const,
    staleAccountsYear: src.analysis.staleAccountsYear,
    fairValue: {
      verdict: VERDICT_FR[s.verdict] ?? "N/D",
      low: r(s.low),
      high: r(s.high),
      mid: r(s.mid),
      gapToMidPercent: r(s.gapToMidPercent, 1),
      methods: valuation.estimates.map((e) => ({
        method: METHOD_FR[e.method] ?? e.method,
        value: r(e.value),
        priceGapPercent: r(e.priceGapPercent, 1),
        lowConfidence: e.lowConfidence,
      })),
      historicalPer: valuation.historicalPer
        ? { median: r(valuation.historicalPer.median, 1), fromYear: valuation.historicalPer.fromYear, toYear: valuation.historicalPer.toYear }
        : null,
    },
    forward:
      f && !f.skipReason
        ? {
            baseYear: f.baseYear,
            baseEps: r(f.baseEps),
            baseDps: r(f.baseDps),
            growthPercent: r(f.growthClippedPercent, 1),
            years: f.years.map((y) => ({
              year: y.year,
              eps: r(y.eps),
              dps: r(y.dps),
              forwardPer: r(y.forwardPer, 1),
              forwardYieldPercent: r(y.forwardYieldPercent, 2),
            })),
            fairValueRange: { low: r(f.low), high: r(f.high), mid: r(f.mid), gapToMidPercent: r(f.gapToMidPercent, 1) },
            method: "Estimation OuestBourse : BPA 2025 prolongé au rythme de croissance historique borné (−10 % à +15 %/an), PER historique médian et Gordon (k = 10 %).",
          }
        : { value: "N/D", reason: f?.skipReason ?? "missing" },
    dividends: {
      currentDps: r(dividends.currentDps),
      currentDpsYear: dividends.currentDpsYear,
      yieldPercent: r(dividends.currentYieldPercent),
      payoutPercent: r(dividends.payoutPercent, 1),
      growthCagrPercent: r(dividends.growthCagrPercent, 1),
      yearsPaid: dividends.yearsPaid,
    },
    growth: {
      revenueCagrPercent: r(performance.revenueCagr.cagr, 1),
      netIncomeCagrPercent: r(performance.netIncomeCagr.cagr, 1),
      cagrYears: performance.revenueCagr.fromYear != null ? `${performance.revenueCagr.fromYear}–${performance.revenueCagr.toYear}` : null,
      roePercent: r(performance.roePercent, 1),
      netMarginPercent: r(performance.latestNetMarginPercent, 1),
    },
    portfolioTypes: src.analysis.policies.map((p) => ({
      type: p.type,
      verdict: POLICY_FR[p.verdict] ?? p.verdict,
      criteriaMet: `${p.okCount}/${p.evaluated}`,
    })),
    disclaimer: "Valeurs indicatives calculées par OuestBourse à partir des comptes publiés ; pas un objectif de cours ni un conseil.",
  };
}
