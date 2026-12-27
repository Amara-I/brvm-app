import { describe, expect, it } from "vitest";
import {
  LIVE_MARKET_CODES,
  MARKET_CODES,
  MARKET_REGISTRY,
  PRIMARY_MARKET_CODE,
  coerceLiveMarket,
  findMarket,
  getMarket,
  isLiveMarketCode,
  isMarketCode,
  isPrimaryMarket,
  liveMarketForCurrency,
  liveMarkets,
  liveMarketsWith,
  marketCurrencyCode,
  marketCurrencyLabel,
  marketSheetHref,
  marketSupports,
  parseLiveMarket,
  secondaryLiveMarketCodes,
  type MarketFeatures,
} from "./registry";

const FEATURES = Object.keys(MARKET_REGISTRY.BRVM.features) as Array<keyof MarketFeatures>;

describe("registre des places : forme", () => {
  it("déclare BRVM, NGX et GSE, chacune sous sa propre clé", () => {
    expect(MARKET_CODES).toEqual(["BRVM", "NGX", "GSE"]);
    for (const code of MARKET_CODES) {
      expect(MARKET_REGISTRY[code].code).toBe(code);
      expect(getMarket(code)).toBe(MARKET_REGISTRY[code]);
    }
    expect(Object.keys(MARKET_REGISTRY).sort()).toEqual([...MARKET_CODES].sort());
  });

  it("a une seule place primaire : la BRVM", () => {
    expect(MARKET_CODES.filter((c) => MARKET_REGISTRY[c].primary)).toEqual(["BRVM"]);
    expect(PRIMARY_MARKET_CODE).toBe("BRVM");
  });

  it("dérive les places live du drapeau `live`", () => {
    expect([...LIVE_MARKET_CODES]).toEqual(MARKET_CODES.filter((c) => MARKET_REGISTRY[c].live));
    expect(liveMarkets().map((m) => m.code)).toEqual(["BRVM", "NGX", "GSE"]);
    expect(secondaryLiveMarketCodes()).toEqual(["NGX", "GSE"]);
  });

  it.each(MARKET_CODES)("%s : champs cohérents", (code) => {
    const m = MARKET_REGISTRY[code];
    expect(m.label).toBe(code);
    expect(m.name.length).toBeGreaterThan(3);
    expect(m.countries.length).toBeGreaterThan(0);
    for (const c of m.countries) expect(c).toMatch(/^[A-Z]{2}$/);
    expect(m.currency.code).toMatch(/^[A-Z]{3}$/);
    expect(m.timezone).toMatch(/^Africa\//);
    expect(() => new Intl.DateTimeFormat("fr-FR", { timeZone: m.timezone })).not.toThrow();
    expect(m.session.openUtcMin).toBeGreaterThanOrEqual(0);
    expect(m.session.openUtcMin).toBeLessThan(m.session.closeUtcMin);
    expect(m.session.closeUtcMin).toBeLessThanOrEqual(24 * 60);
    if (m.session.preOpenUtcMin != null) expect(m.session.preOpenUtcMin).toBeLessThan(m.session.openUtcMin);
    expect(m.priceCollar.percent).toBeGreaterThan(0);
    expect(m.priceCollar.envVar).toMatch(/^[A-Z]+_PRICE_COLLAR_PERCENT$/);
    expect(m.routes.slug).toBe(code.toLowerCase());
    expect(m.indices.headlineCode).toMatch(/^[A-Z0-9_]+$/);
    expect(m.dataSources.documentHosts.length).toBeGreaterThan(0);
    expect(m.dataSources.crawlDelaySeconds).toBeGreaterThanOrEqual(2);
    expect(Object.keys(m.features).sort()).toEqual([...FEATURES].sort());
    for (const route of Object.values(m.routes)) {
      if (route === m.routes.slug) continue;
      expect(route.startsWith("/")).toBe(true);
    }
    if (!m.primary) {
      const base = `/marches/${m.routes.slug}`;
      expect(m.routes.overview).toBe(base);
      for (const route of [m.routes.indices, m.routes.screener, m.routes.listedCompanies, m.routes.dividends, m.routes.sheetPrefix]) {
        expect(route.startsWith(`${base}/`)).toBe(true);
      }
    }
  });

  it("une place live est routable, une place non live n'ouvre aucune fonctionnalité", () => {
    for (const code of MARKET_CODES) {
      const m = MARKET_REGISTRY[code];
      if (m.live) expect(m.routable).toBe(true);
      else for (const f of FEATURES) expect(m.features[f]).toBe(false);
    }
  });
});

describe("registre des places : valeurs BRVM / NGX inchangées", () => {
  it("BRVM", () => {
    const m = MARKET_REGISTRY.BRVM;
    expect(m.currency).toMatchObject({ code: "XOF", label: "FCFA", symbol: "FCFA", priceDecimals: 0 });
    expect(m.session).toMatchObject({ openUtcMin: 540, closeUtcMin: 930 });
    expect(m.priceCollar).toMatchObject({ percent: 7.5, envVar: "BRVM_PRICE_COLLAR_PERCENT" });
    expect(m.routes).toEqual({
      slug: "brvm",
      overview: "/marche",
      indices: "/indices",
      screener: "/screener",
      listedCompanies: "/societes-cotees",
      dividends: "/calendrier-dividendes",
      sheetPrefix: "/actions",
    });
    expect(m.indices.headlineCode).toBe("BRVM_COMPOSITE");
    expect(m.dataSources.documentHosts).toEqual(["www.brvm.org", "brvm.org"]);
  });

  it("NGX", () => {
    const m = MARKET_REGISTRY.NGX;
    expect(m.currency).toMatchObject({ code: "NGN", label: "NGN", symbol: "₦", priceDecimals: 2 });
    expect(m.session).toMatchObject({ openUtcMin: 510, closeUtcMin: 810 });
    expect(m.priceCollar).toMatchObject({ percent: 10, envVar: "NGX_PRICE_COLLAR_PERCENT" });
    expect(m.routes.overview).toBe("/marches/ngx");
    expect(m.routes.sheetPrefix).toBe("/marches/ngx/actions");
    expect(m.indices.headlineCode).toBe("NGX_ASI");
    expect(m.dataSources.documentHosts).toEqual(["doclib.ngxgroup.com", "www.mtn.ng"]);
    // NGX : pas de composition d'indice stockée, pas de calendrier d'événements ; simulation ouverte à toutes les places.
    expect(m.features.indexComposition).toBe(false);
    expect(m.features.events).toBe(false);
    expect(m.features.simulation).toBe(true);
  });
});

describe("GSE live (phase 2.1)", () => {
  const gse = MARKET_REGISTRY.GSE;

  it("porte les paramètres de marché du plan", () => {
    expect(gse.live).toBe(true);
    expect(gse.routable).toBe(true);
    expect(gse.currency).toMatchObject({ code: "GHS", label: "GH₵", priceDecimals: 2, fcfaConversion: "eurCross" });
    expect(gse.timezone).toBe("Africa/Accra");
    expect(gse.session).toEqual({ preOpenUtcMin: 570, openUtcMin: 600, closeUtcMin: 900 });
    expect(gse.priceCollar).toMatchObject({ percent: 10, absoluteFloor: { belowPrice: 0.1, maxMove: 0.01 } });
    expect(gse.indices.headlineCode).toBe("GSE_CI");
  });

  it("ouvre les écrans de la NGX et les modules de compte (portefeuille, alertes, export : phase 5.1)", () => {
    expect(LIVE_MARKET_CODES).toContain("GSE");
    const open = ["overview", "indices", "screener", "listedCompanies", "dividends", "companySheet", "scores", "signals", "valuation", "charts", "portfolio", "watchlist", "alerts", "news", "documents", "excelExport", "simulation"] as const;
    for (const f of FEATURES) {
      const expected = (open as readonly string[]).includes(f);
      expect(marketSupports("GSE", f), f).toBe(expected);
      expect(liveMarketsWith(f).includes("GSE"), f).toBe(expected);
    }
    expect(isLiveMarketCode("GSE")).toBe(true);
    expect(parseLiveMarket("gse")).toBe("GSE");
    expect(coerceLiveMarket("GSE")).toBe("GSE");
    expect(liveMarketForCurrency("GHS")).toBe("GSE");
    expect(gse.indices.auxiliaryCodes).toEqual(["GSE_MCAP"]);
    expect(gse.flag).toBe("🇬🇭");
  });
});

describe("helpers", () => {
  it("isMarketCode / isLiveMarketCode sont sensibles à la casse", () => {
    expect(isMarketCode("NGX")).toBe(true);
    expect(isMarketCode("ngx")).toBe(false);
    expect(isMarketCode("toString")).toBe(false);
    expect(isMarketCode(null)).toBe(false);
    expect(isLiveMarketCode("BRVM")).toBe(true);
    expect(isLiveMarketCode("brvm")).toBe(false);
  });

  it("findMarket / parseLiveMarket ignorent la casse et les espaces", () => {
    expect(findMarket(" ngx ")?.code).toBe("NGX");
    expect(findMarket("gse")?.code).toBe("GSE");
    expect(findMarket("JSE")).toBeNull();
    expect(parseLiveMarket(" brvm")).toBe("BRVM");
    expect(parseLiveMarket("NGX")).toBe("NGX");
    expect(parseLiveMarket("ALL")).toBeNull();
    expect(parseLiveMarket(undefined)).toBeNull();
  });

  it("coerceLiveMarket : place live exacte, sinon BRVM", () => {
    for (const raw of ["NGX", "BRVM", "ngx", "", null, undefined, "GSE", "XYZ"]) {
      expect(coerceLiveMarket(raw)).toBe(raw === "NGX" || raw === "GSE" ? raw : "BRVM");
    }
    expect(coerceLiveMarket(undefined, "NGX")).toBe("NGX");
  });

  it("devises et libellés", () => {
    expect(marketCurrencyCode("BRVM")).toBe("XOF");
    expect(marketCurrencyCode("NGX")).toBe("NGN");
    expect(marketCurrencyLabel("BRVM")).toBe("FCFA");
    expect(marketCurrencyLabel("NGX")).toBe("NGN");
    expect(liveMarketForCurrency("NGN")).toBe("NGX");
    expect(liveMarketForCurrency("XOF")).toBe("BRVM");
    expect(liveMarketForCurrency(null)).toBeNull();
  });

  it("fiches et place primaire", () => {
    expect(marketSheetHref("BRVM", " SNTS ")).toBe("/actions/SNTS");
    expect(marketSheetHref("NGX", "MTNN")).toBe("/marches/ngx/actions/MTNN");
    expect(marketSheetHref("NGX", "A B")).toBe("/marches/ngx/actions/A%20B");
    expect(isPrimaryMarket("BRVM")).toBe(true);
    expect(isPrimaryMarket("brvm")).toBe(true);
    expect(isPrimaryMarket("NGX")).toBe(false);
    expect(isPrimaryMarket(undefined)).toBe(false);
  });

  it("liveMarketsWith suit les drapeaux", () => {
    expect(liveMarketsWith("boursebot")).toEqual(["BRVM", "NGX"]);
    expect(liveMarketsWith("intradayQuotes")).toEqual(["BRVM", "NGX"]);
    expect(liveMarketsWith("alerts")).toEqual(["BRVM", "NGX", "GSE"]);
    expect(liveMarketsWith("portfolio")).toEqual(["BRVM", "NGX", "GSE"]);
    expect(liveMarketsWith("excelExport")).toEqual(["BRVM", "NGX", "GSE"]);
    expect(liveMarketsWith("indexComposition")).toEqual(["BRVM"]);
    expect(liveMarketsWith("simulation")).toEqual(["BRVM", "NGX", "GSE"]);
  });
});
