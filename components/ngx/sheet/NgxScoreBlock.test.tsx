import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { createI18n } from "@/lib/i18n/create-i18n";
import { fixtureCompany, fixtureSeries, fixtureSheetInput } from "@/lib/ngx/__fixtures__";
import { buildNgxSheet } from "@/lib/ngx/sheet-model";
vi.mock("@/lib/i18n/get-i18n", () => ({ getI18n: () => createI18n("fr") }));
import { getI18n } from "@/lib/i18n/get-i18n";
import NgxScoreBlock from "./NgxScoreBlock";

function render(exchange: "GSE" | "NGX", everyN: number, accounts = true) {
  const input = fixtureSheetInput();
  const base = fixtureCompany("DEMOGSE", 4.2, accounts ? { netIncome: [30, 40, 50, 60], revenue: [200, 220, 250, 300], equity: 500, shares: 1e9 } : {});
  const company = { ...base, exchange };
  const series = fixtureSeries(420, 4, 0.0004, 40_000).map((p, i) => ({ ...p, volume: i % everyN === 0 ? 40_000 : 0 }));
  const model = buildNgxSheet({ ...input, company, universe: [company], universeMetrics: undefined, series });
  const { t, format } = getI18n();
  return renderToStaticMarkup(<NgxScoreBlock score={model.score} t={t} format={format} locale="fr" currencySymbol="GH₵" />);
}

it("GSE titre quasi inactif : note explicative « très peu échangé », pas de texte « graphique seul » sans note", () => {
  const html = render("GSE", 5, false);
  expect(html).toContain("très peu échangé");
  expect(html).not.toContain("ne repose que sur le cours");
  expect(html).not.toContain("NaN");
});

it("GSE titre actif ou NGX : aucune mention d'inactivité", () => {
  expect(render("GSE", 1)).not.toContain("très peu échangé");
  expect(render("NGX", 5, false)).not.toContain("très peu échangé");
});
