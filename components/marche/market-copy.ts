import type { RiskPillarKey } from "@/lib/calc/risk-analysis";
import type { Locale } from "@/lib/i18n/config";
import type { TFunc } from "@/lib/i18n/create-i18n";
import type { LabelsApi } from "@/lib/i18n/labels";

const PILLAR_SHORT_EN: Record<RiskPillarKey, string> = {
  marche: "market",
  liquidite: "liquidity",
  fondamental: "fundamental",
  operationnel: "operational",
};

/** Résumé de risque : le français reste la phrase calculée, l'anglais est reconstruit. */
export function displayRiskSummary(
  analysis: {
    riskTier: string;
    riskScore: number;
    summary: string;
    pillars: Array<{ key: string; score: number | null }>;
  },
  locale: Locale,
  labels: LabelsApi
): string {
  if (locale !== "en") return analysis.summary;
  const tier = labels.riskTier(analysis.riskTier);
  const head = `${tier} risk (score ${analysis.riskScore}/100).`;
  const scored = analysis.pillars.filter((p) => p.score != null).slice(0, 3);
  if (scored.length === 0) return `${head} Insufficient data for a pillar breakdown.`;
  const parts = scored.map((p) => `${PILLAR_SHORT_EN[p.key as RiskPillarKey] ?? p.key} ${p.score}`);
  return `${head} Pillars: ${parts.join(", ")}.`;
}

export function displayPillarNote(note: string, locale: Locale, labels: LabelsApi): string {
  const out = labels.riskNote(note);
  if (locale !== "en") return out;
  return out
    .replace(/\u202f/g, ",")
    .replace(/“([^”]+)”/g, (_, name: string) => `“${labels.sector(name)}”`);
}

export function translateDataSourceLabel(label: string, t: TFunc): string {
  if (label === "BRVM officiel") return t("market.sources.brvm");
  if (label === "NGX officiel") return t("market.sources.ngx");
  if (label === "GSE officiel") return t("market.sources.gse");
  if (label === "Saisie manuelle") return t("market.sources.manual");
  return label;
}

type MessagePath = Parameters<TFunc>[0];

const EXCHANGE_NAME_KEYS: Readonly<Record<string, MessagePath>> = {
  BRVM: "market.exchange.brvmName",
  BVMAC: "market.exchange.bvmacName",
  NGX: "market.exchange.ngxName",
  GSE: "market.exchange.gseName",
};

const EXCHANGE_REGION_KEYS: Readonly<Record<string, MessagePath>> = {
  BRVM: "market.exchange.brvmRegion",
  JSE: "market.exchange.jseRegion",
  TSE: "market.exchange.tseRegion",
  NGX: "market.exchange.ngxRegion",
  GSE: "market.exchange.gseRegion",
};

export function translateExchangeName(code: string, fallback: string, t: TFunc): string {
  const key = EXCHANGE_NAME_KEYS[code];
  return key ? t(key) : fallback;
}

export function translateExchangeRegion(code: string, fallback: string, t: TFunc): string {
  const key = EXCHANGE_REGION_KEYS[code];
  return key ? t(key) : fallback;
}
