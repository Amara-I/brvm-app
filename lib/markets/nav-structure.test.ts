import { describe, expect, it } from "vitest";
import { AFRICAN_EXCHANGES } from "./african-exchanges";
import {
  BRVM_NAV_HREFS,
  GLOBAL_NAV_HREFS,
  comingSoonExchanges,
  comingSoonMarketHref,
  isBrvmNavPath,
  isComingSoonMarketNavPath,
  isComingSoonMarketPath,
  isComingSoonMarketSectionOpen,
  isGlobalNavPath,
  marketIndicesHref,
  marketDividendsHref,
  marketListedCompaniesHref,
  marketScreenerHref,
  parseComingSoonMarketPath,
  parseComingSoonMarketSlug,
} from "./nav-structure";

describe("isBrvmNavPath", () => {
  it("reconnaît les anciennes pages du groupe Marché", () => {
    for (const href of BRVM_NAV_HREFS) {
      expect(isBrvmNavPath(href)).toBe(true);
    }
  });

  it("reconnaît les fiches sociétés BRVM", () => {
    expect(isBrvmNavPath("/actions/SNTS")).toBe(true);
    expect(isBrvmNavPath("/actions")).toBe(true);
  });

  it("reconnaît les pages Indices BRVM", () => {
    expect(BRVM_NAV_HREFS).toContain("/indices");
    expect(isBrvmNavPath("/indices")).toBe(true);
    expect(isBrvmNavPath("/indices/BRVM_COMPOSITE")).toBe(true);
  });

  it("ne range pas les pages globales sous BRVM", () => {
    for (const href of GLOBAL_NAV_HREFS) {
      expect(isBrvmNavPath(href)).toBe(false);
    }
    expect(isBrvmNavPath("/outils")).toBe(false);
    expect(isBrvmNavPath("/actualites")).toBe(false);
    expect(isBrvmNavPath("/education")).toBe(false);
    expect(isBrvmNavPath("/connexion")).toBe(false);
    expect(isBrvmNavPath("/marches/ngx")).toBe(false);
  });

  it("ignore un pathname vide", () => {
    expect(isBrvmNavPath(null)).toBe(false);
    expect(isBrvmNavPath(undefined)).toBe(false);
    expect(isBrvmNavPath("")).toBe(false);
  });
});

describe("isGlobalNavPath", () => {
  it("identifie Portefeuille, Simulation et Graphes", () => {
    expect(isGlobalNavPath("/portefeuille")).toBe(true);
    expect(isGlobalNavPath("/simulation")).toBe(true);
    expect(isGlobalNavPath("/graphes")).toBe(true);
    expect(isGlobalNavPath("/portefeuille/demo")).toBe(true);
  });

  it("place Graphes parmi les entrées transverses, plus dans le groupe BRVM", () => {
    expect(GLOBAL_NAV_HREFS).toEqual(["/portefeuille", "/simulation", "/graphes"]);
    expect(BRVM_NAV_HREFS).not.toContain("/graphes");
    expect(isBrvmNavPath("/graphes")).toBe(false);
  });

  it("ne prend pas les pages BRVM pour globales", () => {
    expect(isGlobalNavPath("/marche")).toBe(false);
    expect(isGlobalNavPath("/screener")).toBe(false);
  });
});

describe("comingSoonExchanges", () => {
  it("liste les mêmes places « bientôt » que les pastilles du marché", () => {
    const codes = comingSoonExchanges().map((e) => e.code);
    expect(codes).toEqual(["BVMAC", "NSE", "JSE", "TSE"]);
    expect(codes).not.toContain("GSE");
    expect(codes).not.toContain("BRVM");
    expect(codes).not.toContain("NGX");
    expect(AFRICAN_EXCHANGES.filter((e) => e.live).map((e) => e.code)).toEqual(["BRVM", "NGX", "GSE"]);
  });
});

describe("coming-soon market routes", () => {
  it("construit un href hors /marche", () => {
    expect(comingSoonMarketHref("NGX")).toBe("/marches/ngx");
    expect(comingSoonMarketHref("BVMAC")).toBe("/marches/bvmac");
  });

  it("n'accepte que les places non live", () => {
    expect(parseComingSoonMarketSlug("ngx")).toBeNull();
    expect(parseComingSoonMarketSlug("JSE")?.code).toBe("JSE");
    expect(parseComingSoonMarketSlug("brvm")).toBeNull();
    expect(parseComingSoonMarketSlug("unknown")).toBeNull();
  });

  it("détecte les pages bientôt sans les confondre avec /marche", () => {
    expect(isComingSoonMarketPath("/marches/ngx")).toBe(false);
    expect(isComingSoonMarketPath("/marches/tse")).toBe(true);
    expect(isComingSoonMarketPath("/marche")).toBe(false);
    expect(isComingSoonMarketPath("/marche/ngx")).toBe(false);
    expect(isComingSoonMarketPath("/marches/brvm")).toBe(false);
  });

  it("range le slot Indices sous chaque place bientôt", () => {
    expect(marketIndicesHref("BRVM")).toBe("/indices");
    expect(marketIndicesHref("NGX")).toBe("/marches/ngx/indices");
    expect(marketScreenerHref("NGX")).toBe("/marches/ngx/screener");
    expect(marketScreenerHref("BRVM")).toBeNull();
    expect(marketDividendsHref("NGX")).toBe("/marches/ngx/dividendes");
    expect(marketDividendsHref("BRVM")).toBeNull();
    expect(marketDividendsHref("JSE")).toBeNull();
    expect(marketListedCompaniesHref("NGX")).toBe("/marches/ngx/societes");
    expect(marketListedCompaniesHref("BRVM")).toBeNull();
    expect(marketListedCompaniesHref("JSE")).toBeNull();
    expect(isBrvmNavPath("/marches/ngx/societes")).toBe(false);
    expect(isBrvmNavPath("/marches/ngx/dividendes")).toBe(false);
    expect(isComingSoonMarketPath("/marches/ngx/indices")).toBe(false);
    expect(isComingSoonMarketPath("/marches/jse/indices")).toBe(true);
    expect(parseComingSoonMarketPath("/marches/jse/indices")?.code).toBe("JSE");
    expect(isBrvmNavPath("/marches/ngx/indices")).toBe(false);
  });

  it("identifie la place bientôt active sans confondre les voisines", () => {
    expect(isComingSoonMarketNavPath("/marches/ngx", "NGX")).toBe(false);
    expect(isComingSoonMarketNavPath("/marches/jse", "JSE")).toBe(true);
    expect(isComingSoonMarketNavPath("/marches/jse/indices", "JSE")).toBe(true);
    expect(isComingSoonMarketNavPath("/marches/jse", "NGX")).toBe(false);
    expect(isComingSoonMarketNavPath("/marche", "NGX")).toBe(false);
    expect(isComingSoonMarketNavPath(null, "NGX")).toBe(false);
  });

  it("ferme les places bientôt par défaut et les ouvre sur la route active", () => {
    expect(isComingSoonMarketSectionOpen("/portefeuille", "JSE", undefined)).toBe(false);
    expect(isComingSoonMarketSectionOpen("/marches/jse", "JSE", undefined)).toBe(true);
    expect(isComingSoonMarketSectionOpen("/marches/jse/indices", "JSE", undefined)).toBe(true);
    expect(isComingSoonMarketSectionOpen("/marches/jse", "TSE", undefined)).toBe(false);
    expect(isComingSoonMarketSectionOpen("/marches/jse", "JSE", false)).toBe(false);
    expect(isComingSoonMarketSectionOpen("/portefeuille", "JSE", true)).toBe(true);
    expect(isComingSoonMarketSectionOpen("/marches/ngx", "NGX", undefined)).toBe(false);
  });
});
