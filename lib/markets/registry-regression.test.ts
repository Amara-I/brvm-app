// Non-régression du registre des places (phase 0.1) : chaque helper refactoré
// doit rendre exactement ce qu'il rendait avant, pour BRVM et NGX. Ce fichier
// n'importe pas le registre : il passe aussi tel quel sur l'ancien code.
import { describe, expect, it } from "vitest";
import { LISTING_EXCHANGES, currencyForExchange, isListingExchange, onExchange } from "./listing-scope";
import {
  BRVM_NAV_HREFS,
  BRVM_NAV_PREFIXES,
  comingSoonExchanges,
  liveSecondaryExchanges,
  marketDividendsHref,
  marketIndicesHref,
  marketListedCompaniesHref,
  marketScreenerHref,
  parseComingSoonMarketSlug,
} from "./nav-structure";
import { DEFAULT_EXCHANGE_CODE, getExchange } from "./african-exchanges";
import { isHeadlineIndexForExchange } from "./index-catalog";
import { companyHref, indexHref, marketHomeHref, marketIndicesListHref } from "@/lib/search/routes";
import { intradayMarkets, intradayWindowOpen, marketPhase } from "@/lib/quotes/market-hours";
import { parseQuoteMarket } from "@/lib/quotes/types";
import { collarConfigForExchange } from "@/lib/ingestion/price-collar";
import { portfolioCurrencyOf, splitByCurrency } from "@/lib/portfolio/currency";
import { freshnessExchangeOf, isSessionOpen } from "@/lib/market/freshness";
import { alertExchangeOf, deepLinkFor } from "@/lib/notifications/logic";
import { chartMarketConfig, chartStorageKey, indexChartApiPath } from "@/lib/charts/chart-market";
import { chartCatalogHref } from "@/lib/charts/chart-catalog-core";
import { currencyOf } from "@/lib/boursebot/screen";
import { quoteRevalidationTags } from "@/lib/cache/revalidate-quotes";
import { trustedDocumentUrl } from "@/lib/finance-agent/document";
import { peerSheetHref } from "@/components/actions/FundamentalAnalysisPanel";
import { newsListQuerySchema } from "@/lib/api/query-schemas";

const at = (iso: string) => new Date(iso);

describe("périmètre et devises", () => {
  it("places live et défaut", () => {
    expect([...LISTING_EXCHANGES]).toEqual(["BRVM", "NGX", "GSE"]);
    expect(onExchange()).toEqual({ exchange: "BRVM" });
    expect(isListingExchange("NGX")).toBe(true);
    expect(isListingExchange("ngx")).toBe(false);
    expect(isListingExchange("GSE")).toBe(true);
    expect(isListingExchange("JSE")).toBe(false);
    expect(currencyForExchange("GSE")).toBe("GHS");
    expect(currencyForExchange("BRVM")).toBe("XOF");
    expect(currencyForExchange("NGX")).toBe("NGN");
    expect(DEFAULT_EXCHANGE_CODE).toBe("BRVM");
    expect(getExchange("GSE").live).toBe(true);
    expect(getExchange("NGX").live).toBe(true);
  });

  it("devise de portefeuille", () => {
    expect(portfolioCurrencyOf({ exchange: "BRVM" })).toBe("XOF");
    expect(portfolioCurrencyOf({ exchange: "NGX" })).toBe("NGN");
    expect(portfolioCurrencyOf({ exchange: "BRVM", currency: "NGN" })).toBe("NGN");
    expect(portfolioCurrencyOf({ exchange: null, currency: null })).toBe("XOF");
    expect(portfolioCurrencyOf({ exchange: "GSE", currency: "GHS" })).toBe("GHS");
    expect(portfolioCurrencyOf({ exchange: "JSE", currency: "ZAR" })).toBe("XOF");
    const split = splitByCurrency(["a", "b", "c"], (x) => (x === "b" ? "NGN" : "XOF"));
    expect(split).toEqual({ XOF: ["a", "c"], NGN: ["b"], GHS: [] });
    expect(Object.keys(split)).toEqual(["XOF", "NGN", "GHS"]);
  });

  it("BourseBot : libellé de devise", () => {
    expect(currencyOf("BRVM")).toBe("FCFA");
    expect(currencyOf("NGX")).toBe("NGN");
  });
});

describe("routes et navigation", () => {
  it("liens de fiches, indices et vues d'ensemble", () => {
    expect(companyHref({ ticker: "SNTS" })).toBe("/actions/SNTS");
    expect(companyHref({ ticker: "SNTS", exchange: "BRVM" })).toBe("/actions/SNTS");
    expect(companyHref({ ticker: "MTNN", exchange: "ngx" })).toBe("/marches/ngx/actions/MTNN");
    expect(indexHref({ code: "BRVM_30" })).toBe("/indices/BRVM_30");
    expect(indexHref({ code: "NGX_ASI", exchange: "NGX" })).toBe("/marches/ngx/indices/NGX_ASI");
    expect(marketHomeHref("BRVM")).toBe("/marche");
    expect(marketHomeHref("NGX")).toBe("/marches/ngx");
    expect(marketIndicesListHref("BRVM")).toBe("/indices");
    expect(marketIndicesListHref("NGX")).toBe("/marches/ngx/indices");
    expect(peerSheetHref("BRVM", "SNTS")).toBe("/actions/SNTS");
    expect(peerSheetHref("NGX", "MTNN")).toBe("/marches/ngx/actions/MTNN");
  });

  it("menus", () => {
    expect([...BRVM_NAV_HREFS]).toEqual(["/marche", "/indices", "/screener", "/societes-cotees", "/calendrier-dividendes"]);
    expect([...BRVM_NAV_PREFIXES]).toEqual([...BRVM_NAV_HREFS, "/actions"]);
    expect(liveSecondaryExchanges().map((e) => e.code)).toEqual(["NGX", "GSE"]);
    expect(comingSoonExchanges().map((e) => e.code)).not.toContain("GSE");
    expect(parseComingSoonMarketSlug("gse")).toBeNull();
    expect(parseComingSoonMarketSlug("ngx")).toBeNull();
    expect(marketIndicesHref("BRVM")).toBe("/indices");
    expect(marketIndicesHref("NGX")).toBe("/marches/ngx/indices");
    expect(marketIndicesHref("GSE")).toBe("/marches/gse/indices");
    expect(marketScreenerHref("NGX")).toBe("/marches/ngx/screener");
    expect(marketDividendsHref("NGX")).toBe("/marches/ngx/dividendes");
    expect(marketListedCompaniesHref("NGX")).toBe("/marches/ngx/societes");
    expect(marketScreenerHref("GSE")).toBe("/marches/gse/screener");
    expect(marketDividendsHref("GSE")).toBe("/marches/gse/dividendes");
    expect(marketListedCompaniesHref("GSE")).toBe("/marches/gse/societes");
    for (const code of ["BRVM", "JSE"] as const) {
      expect(marketScreenerHref(code)).toBeNull();
      expect(marketDividendsHref(code)).toBeNull();
      expect(marketListedCompaniesHref(code)).toBeNull();
    }
  });

  it("liens profonds des notifications", () => {
    expect(alertExchangeOf("NGX")).toBe("NGX");
    expect(alertExchangeOf("ngx")).toBe("BRVM");
    expect(alertExchangeOf(null)).toBe("BRVM");
    expect(deepLinkFor({ type: "PRIX", ticker: "MTNN", exchange: "NGX" })).toBe("/marches/ngx/actions/MTNN");
    expect(deepLinkFor({ type: "PRIX", ticker: "MTNN", exchange: "NGX", preferChart: true })).toBe("/marches/ngx/actions/MTNN#ngx-chart");
    expect(deepLinkFor({ type: "INDICES", indexCode: "NGX_ASI", exchange: "NGX" })).toBe("/marches/ngx/indices/NGX_ASI");
    expect(deepLinkFor({ type: "INDICES", exchange: "NGX" })).toBe("/marches/ngx/indices");
    expect(deepLinkFor({ type: "SIGNAUX", exchange: "NGX" })).toBe("/marches/ngx/screener");
    expect(deepLinkFor({ type: "PRIX", exchange: "NGX" })).toBe("/marches/ngx");
    expect(deepLinkFor({ type: "PORTEFEUILLE", ticker: "MTNN", exchange: "NGX" })).toBe("/portefeuille");
    expect(deepLinkFor({ type: "PRIX", ticker: "SNTS", exchange: "BRVM" })).toBe("/actions/SNTS");
    expect(deepLinkFor({ type: "PRIX", ticker: "SNTS", preferChart: true })).toBe("/graphes?ticker=SNTS");
    expect(deepLinkFor({ type: "INDICES", indexCode: "BRVM_30", exchange: "BRVM" })).toBe("/indices/BRVM_30");
    expect(deepLinkFor({ type: "SIGNAUX", exchange: "BRVM" })).toBe("/screener");
    expect(deepLinkFor({ type: "PRIX" })).toBe("/marche");
    expect(deepLinkFor({ type: "SYSTEME", exchange: "NGX" })).toBe("/notifications");
  });

  it("graphes", () => {
    expect(chartStorageKey("NGX", "MTNN")).toBe("NGX:MTNN");
    expect(chartStorageKey("BRVM", "SNTS")).toBe("SNTS");
    expect(chartStorageKey(undefined, "SNTS")).toBe("SNTS");
    expect(indexChartApiPath("NGX_ASI", "ngx", "1Y")).toBe("/api/charts/indices/NGX_ASI?range=1Y&interval=1D&exchange=NGX");
    expect(indexChartApiPath("BRVM_30", "BRVM", "1Y", "1W")).toBe("/api/charts/indices/BRVM_30?range=1Y&interval=1W&exchange=BRVM");
    expect(indexChartApiPath("GSE_CI", "GSE", "1Y")).toBe("/api/charts/indices/GSE_CI?range=1Y&interval=1D&exchange=GSE");
    expect(indexChartApiPath("X", "JSE", "1Y")).toBe("/api/charts/indices/X?range=1Y&interval=1D");
    expect(chartMarketConfig("GSE")).toMatchObject({ id: "GSE", currency: "GHS", priceDecimals: 2, accountTools: false });
    expect(chartCatalogHref({ kind: "company", symbol: "mtngh", exchange: "GSE" })).toBe("/marches/gse/actions/MTNGH?tab=charts");
    expect(chartCatalogHref({ kind: "index", symbol: "gse_ci", exchange: "GSE" })).toBe("/marches/gse/indices/GSE_CI?vue=graphe");
    expect(chartMarketConfig(undefined)).toMatchObject({ id: "BRVM", currency: "XOF", priceDecimals: 0 });
    expect(chartMarketConfig("NGX")).toMatchObject({ id: "NGX", currency: "NGN", priceDecimals: 2 });
    expect(chartCatalogHref({ kind: "company", symbol: "snts", exchange: "BRVM" })).toBe("/graphes?ticker=SNTS");
    expect(chartCatalogHref({ kind: "company", symbol: "mtnn", exchange: "NGX" })).toBe("/marches/ngx/actions/MTNN?tab=charts");
    expect(chartCatalogHref({ kind: "index", symbol: "ngx_asi", exchange: "NGX" })).toBe("/marches/ngx/indices/NGX_ASI?vue=graphe");
    expect(chartCatalogHref({ kind: "index", symbol: "brvm_30" })).toBe("/indices/BRVM_30");
  });

  it("indice phare par place", () => {
    expect(isHeadlineIndexForExchange("NGX_ASI", "NGX")).toBe(true);
    expect(isHeadlineIndexForExchange("NGX_BNK10", "NGX")).toBe(false);
    expect(isHeadlineIndexForExchange("BRVM_COMPOSITE")).toBe(true);
    expect(isHeadlineIndexForExchange("BRVM_30", "BRVM")).toBe(true);
    expect(isHeadlineIndexForExchange("NGX_ASI", "BRVM")).toBe(false);
  });
});

describe("séances, collier, fraîcheur", () => {
  it("phases de séance BRVM / NGX", () => {
    // Lundi 30/11/2026.
    expect(marketPhase("BRVM", at("2026-11-30T08:59:00Z"))).toBe("offHours");
    expect(marketPhase("BRVM", at("2026-11-30T09:00:00Z"))).toBe("open");
    expect(marketPhase("BRVM", at("2026-11-30T15:29:00Z"))).toBe("open");
    expect(marketPhase("BRVM", at("2026-11-30T15:30:00Z"))).toBe("afterClose");
    expect(marketPhase("NGX", at("2026-11-30T08:29:00Z"))).toBe("offHours");
    expect(marketPhase("NGX", at("2026-11-30T08:30:00Z"))).toBe("open");
    expect(marketPhase("NGX", at("2026-11-30T13:30:00Z"))).toBe("afterClose");
    expect(marketPhase("NGX", at("2026-11-29T10:00:00Z"))).toBe("weekend");
    expect(intradayWindowOpen("NGX", at("2026-11-30T14:29:00Z"))).toBe(true);
    expect(intradayWindowOpen("NGX", at("2026-11-30T14:30:00Z"))).toBe(false);
    expect(intradayWindowOpen("BRVM", at("2026-11-30T16:29:00Z"))).toBe(true);
  });

  it("places intrajournalières", () => {
    expect(intradayMarkets(undefined)).toEqual(["BRVM"]);
    expect(intradayMarkets("all")).toEqual(["BRVM", "NGX"]);
    expect(intradayMarkets(" ngx ")).toEqual(["NGX"]);
    expect(intradayMarkets("BRVM")).toEqual(["BRVM"]);
    expect(intradayMarkets("GSE")).toEqual(["BRVM"]);
    expect(parseQuoteMarket("ngx")).toBe("NGX");
    expect(parseQuoteMarket("GSE")).toBe("GSE");
    expect(parseQuoteMarket("JSE")).toBeNull();
  });

  it("collier", () => {
    expect(collarConfigForExchange().collarPercent).toBe(7.5);
    expect(collarConfigForExchange("BRVM").slackPercent).toBe(0.5);
    expect(collarConfigForExchange("NGX").collarPercent).toBe(10);
  });

  it("fraîcheur", () => {
    expect(freshnessExchangeOf("NGX")).toBe("NGX");
    expect(freshnessExchangeOf("ngx")).toBeNull();
    expect(freshnessExchangeOf("GSE")).toBe("GSE");
    expect(freshnessExchangeOf("JSE")).toBeNull();
    expect(isSessionOpen("NGX", at("2026-11-30T13:30:00Z"))).toBe(true);
    expect(isSessionOpen("NGX", at("2026-11-30T13:31:00Z"))).toBe(false);
    expect(isSessionOpen("BRVM", at("2026-11-30T15:30:00Z"))).toBe(true);
  });
});

describe("caches et sources", () => {
  it("étiquettes d'invalidation", () => {
    const brvm = quoteRevalidationTags({ markets: ["BRVM"] });
    const ngx = quoteRevalidationTags({ markets: ["NGX"] });
    expect(brvm).toContain("companies-full");
    expect(ngx).not.toContain("companies-full");
    expect(ngx.length).toBe(brvm.length);
  });

  it("hôtes de documents fiables", () => {
    expect(trustedDocumentUrl("https://www.brvm.org/sites/default/files/a.pdf", "BRVM")).toBe(true);
    expect(trustedDocumentUrl("https://doclib.ngxgroup.com/a.pdf", "NGX")).toBe(true);
    expect(trustedDocumentUrl("https://doclib.ngxgroup.com/a.pdf", "BRVM")).toBe(false);
    expect(trustedDocumentUrl("https://gse.com.gh/a.pdf", "NGX")).toBe(false);
  });

  it("schéma de requête : places live seulement", () => {
    expect(newsListQuerySchema.safeParse({ exchange: "NGX" }).success).toBe(true);
    expect(newsListQuerySchema.safeParse({ exchange: "GSE" }).success).toBe(true);
    expect(newsListQuerySchema.safeParse({ exchange: "JSE" }).success).toBe(false);
  });
});
