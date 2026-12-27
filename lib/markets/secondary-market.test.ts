import { describe, expect, it } from "vitest";
import { listingLiquidityFlag, listingLiquidityOf } from "@/lib/markets/listing-liquidity";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import {
  coerceSecondaryMarket,
  parseSecondaryMarketSlug,
  resolveMarketCopyPath,
  secondaryIndexHref,
  secondaryMarketCodes,
  secondarySheetHref,
} from "@/lib/markets/secondary-market";
import { routableSecondaryMarket } from "@/lib/markets/secondary-route";
import { ngxChartApiPath, ngxSymbolHref } from "@/lib/charts/chart-market";

describe("places secondaires (registre)", () => {
  it("ne contiennent que des places live hors place historique", () => {
    for (const code of secondaryMarketCodes()) {
      expect(MARKET_REGISTRY[code].live).toBe(true);
      expect(MARKET_REGISTRY[code].primary).toBe(false);
    }
    expect(secondaryMarketCodes()).toContain("NGX");
  });

  it("résout le segment /marches/{slug} seulement pour une place servie", () => {
    expect(parseSecondaryMarketSlug("ngx")).toBe("NGX");
    expect(parseSecondaryMarketSlug("NGX")).toBe("NGX");
    expect(parseSecondaryMarketSlug("brvm")).toBeNull();
    expect(parseSecondaryMarketSlug("jse")).toBeNull();
    expect(routableSecondaryMarket("ngx", "companySheet")).toBe("NGX");
    expect(routableSecondaryMarket("jse", "overview")).toBeNull();
  });

  it("garde NGX par défaut pour ?exchange= absent ou inconnu", () => {
    expect(coerceSecondaryMarket(null)).toBe("NGX");
    expect(coerceSecondaryMarket("BRVM")).toBe("NGX");
    expect(coerceSecondaryMarket("ngx")).toBe("NGX");
  });

  it("construit les liens d'après les routes du registre (URL NGX inchangées)", () => {
    expect(secondarySheetHref("NGX", "MTNN")).toBe("/marches/ngx/actions/MTNN");
    expect(secondaryIndexHref("NGX", "NGX_ASI")).toBe("/marches/ngx/indices/NGX_ASI");
    expect(ngxSymbolHref("NGX30", "index", "NGX")).toBe("/marches/ngx/indices/NGX30");
    expect(ngxChartApiPath("MTNN", "1A", "1D", "NGX")).toBe("/api/ngx/charts/MTNN?range=1A&interval=1D");
    expect(ngxChartApiPath("MTNN", "1A")).toBe("/api/ngx/charts/MTNN?range=1A&interval=1D");
  });

  it("textes : une clé ngx.* lit la surcharge de la place si elle existe", () => {
    const messages = { ngx: { market: { title: "NGX", lead: "Nigeria" } }, gse: { market: { title: "GSE" } } };
    // Le type n'autorise que les places live : on vérifie le mécanisme avec un code forcé.
    const gse = "GSE" as Parameters<typeof resolveMarketCopyPath>[1];
    expect(resolveMarketCopyPath(messages, gse, "ngx.market.title")).toBe("gse.market.title");
    expect(resolveMarketCopyPath(messages, gse, "ngx.market.lead")).toBe("ngx.market.lead");
    expect(resolveMarketCopyPath(messages, gse, "market.overview")).toBe("market.overview");
    expect(resolveMarketCopyPath(messages, "NGX", "ngx.market.title")).toBe("ngx.market.title");
  });
});

describe("GSE servie par le moteur secondaire (2.1)", () => {
  it("résout /marches/gse et toutes ses pages", () => {
    expect(secondaryMarketCodes()).toEqual(["NGX", "GSE"]);
    expect(parseSecondaryMarketSlug("gse")).toBe("GSE");
    for (const feature of ["overview", "indices", "screener", "listedCompanies", "dividends", "companySheet"] as const) {
      expect(routableSecondaryMarket("gse", feature)).toBe("GSE");
    }
    expect(coerceSecondaryMarket("GSE")).toBe("GSE");
    expect(coerceSecondaryMarket(null)).toBe("NGX");
  });

  it("ouvre portefeuille, alertes et export (5.1) puis BourseBot (5.2) et simulation ; intraday reste fermé", () => {
    const f = MARKET_REGISTRY.GSE.features;
    expect([f.portfolio, f.alerts, f.excelExport]).toEqual([true, true, true]);
    expect(f.boursebot).toBe(true);
    expect(f.simulation).toBe(true);
    expect([f.intradayQuotes, f.events]).toEqual([false, false]);
    expect(f.watchlist).toBe(true);
  });

  it("construit les liens GSE (clé place + ticker, ETI/TOTAL distincts de la NGX)", () => {
    expect(secondarySheetHref("GSE", "ETI")).toBe("/marches/gse/actions/ETI");
    expect(secondarySheetHref("NGX", "ETI")).toBe("/marches/ngx/actions/ETI");
    expect(secondaryIndexHref("GSE", "GSE_CI")).toBe("/marches/gse/indices/GSE_CI");
    expect(ngxChartApiPath("ETI", "1A", "1D", "GSE")).toBe("/api/ngx/charts/ETI?range=1A&interval=1D&exchange=GSE");
    expect(ngxSymbolHref("GSE_CI", "index", "GSE")).toBe("/marches/gse/indices/GSE_CI");
  });
});

describe("drapeaux de liquidité", () => {
  it("absents quand la place ne les publie pas", () => {
    expect(listingLiquidityOf({})).toBeNull();
    expect(listingLiquidityFlag(null)).toBeNull();
  });

  it("suspension prioritaire, puis séance sans échange", () => {
    const suspended = listingLiquidityOf({ listingStatus: "SUSPENDED" });
    expect(listingLiquidityFlag(suspended)).toBe("suspended");
    const noTrade = listingLiquidityOf({
      liquidity: { lastSession: "2026-12-04", lastTradeDate: "2026-11-20", noTradeStreak: 9, noTradeLastSession: true },
    });
    expect(noTrade).toMatchObject({ noTradeStreak: 9, lastTradeDate: "2026-11-20", suspended: false });
    expect(listingLiquidityFlag(noTrade)).toBe("noTrade");
    const traded = listingLiquidityOf({ liquidity: { lastSession: "2026-12-04", noTradeStreak: 0, noTradeLastSession: false } });
    expect(listingLiquidityFlag(traded)).toBeNull();
  });
});
