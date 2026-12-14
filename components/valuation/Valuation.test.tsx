import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import I18nProvider from "@/components/i18n/I18nProvider";
import { fr } from "@/lib/i18n/messages/fr";
import { en } from "@/lib/i18n/messages/en";
import { DEFAULT_VALUATION_CONFIG, computeValuationScore, evaluateCompany, type ValuationCompanyInput } from "@/lib/valuation";
import GrahamValuationSection from "./GrahamValuationSection";
import ValuationScoreCompare from "./ValuationScoreCompare";

const render = (node: React.ReactNode, locale: "fr" | "en" = "fr") =>
  renderToStaticMarkup(
    <I18nProvider locale={locale} messages={(locale === "en" ? en : fr) as typeof fr}>
      {node}
    </I18nProvider>,
  );

const input: ValuationCompanyInput = {
  exchange: "BRVM",
  ticker: "TEST",
  name: "Test",
  sector: "Industrie",
  price: 800,
  asOfYear: 2026,
  epsHistory: [2023, 2024, 2025].map((year, i) => ({ year, value: 90 + i * 10 })),
  netIncomeHistory: [2023, 2024, 2025].map((year) => ({ year, value: 10 })),
  bvps: 500,
  bvpsSource: "equity",
  dividendHistory: [{ year: 2025, value: 40 }],
  debtToEquityPercent: 30,
  currentRatio: null,
  roePercent: 18,
  otherFairValues: [{ method: "HIST_PE", value: 1000 }],
};
const calib = { byKey: { "BRVM:others": { k: 22.5, peers: 8 } } };

describe("section Valorisation Graham", () => {
  const result = evaluateCompany(input, calib, DEFAULT_VALUATION_CONFIG);
  const score = computeValuationScore(
    { valuationPoints: result.details.valuationPoints, technicalScore: 55, riskScore: 40, qualityPoints: result.details.qualityPoints },
    DEFAULT_VALUATION_CONFIG.weights,
  );

  it.each(["fr", "en"] as const)("rend toutes les valeurs (%s)", (locale) => {
    const html = render(
      <GrahamValuationSection result={result} score={score} price={800} currency="XOF" asOf="2026-12-06" referenceYieldConfigured={false} />,
      locale,
    );
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).toContain(locale === "fr" ? "Valorisation Graham" : "Graham valuation");
    expect(html).toContain(locale === "fr" ? "+2 (fortement sous-évalué)" : "+2 (strongly undervalued)");
    expect(html).toContain(locale === "fr" ? "Masquée" : "Hidden");
    expect(html).toContain(locale === "fr" ? "Fiabilité : Haute" : "Reliability: High");
    expect(html).toContain("Formule de croissance Graham : indicative");
  });

  it("indisponible : raison explicite", () => {
    const gse = evaluateCompany({ ...input, exchange: "GSE" }, calib, { ...DEFAULT_VALUATION_CONFIG, disabledExchanges: ["GSE"] });
    const html = render(
      <GrahamValuationSection result={gse} score={null} price={800} currency="GHS" asOf={null} referenceYieldConfigured={false} />,
    );
    expect(html).toContain("Valorisation indisponible");
    expect(html).toContain("pour cette place");
  });

  it("les deux scores côte à côte", () => {
    const html = render(
      <ValuationScoreCompare
        classicScore={62}
        classicSignal="ACHAT"
        classicConfidence="Moyenne"
        valuation={score}
        valuationConfidence={result.confidence}
      />,
    );
    expect(html).toContain("Score classique");
    expect(html).toContain("Score valorisation");
    expect(html).not.toContain("NaN");
    const none = render(
      <ValuationScoreCompare classicScore={62} classicSignal="ACHAT" classicConfidence="Moyenne" valuation={null} valuationConfidence="unavailable" />,
    );
    expect(none).toContain("Valorisation indisponible");
  });
});
