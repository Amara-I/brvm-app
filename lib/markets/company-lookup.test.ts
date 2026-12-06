// Phase 0.2 : clé (place, ticker). ETI et TOTAL existent à la NGX et à la GSE.
import { describe, expect, it } from "vitest";
import {
  LIVE_FIRST_ORDER,
  chartAnalysisTicker,
  chartSeriesUniqueWhere,
  companyUniqueWhere,
  listingMapKey,
  liveTickerWhere,
  marketRank,
  parseOptionalLiveExchange,
  pickListing,
} from "./company-lookup";
import {
  DB_MARKET_CODES,
  LIVE_MARKET_CODES,
  isDbMarketCode,
  isLiveMarketCode,
  usesBareSymbolKeys,
  type DbMarketCode,
  type HiddenDbMarketCode,
} from "./registry";
import { dedupeSymbol } from "@/lib/notifications/dedupe";

describe("clé unique société / série (place, ticker)", () => {
  it("cible l'index composite, jamais le ticker seul", () => {
    expect(companyUniqueWhere("NGX", " eti ")).toEqual({ uniq_company_exchange_ticker: { exchange: "NGX", ticker: "ETI" } });
    expect(companyUniqueWhere("GSE", "ETI")).toEqual({ uniq_company_exchange_ticker: { exchange: "GSE", ticker: "ETI" } });
    expect(chartSeriesUniqueWhere("BRVM", "COMPANY", "snts", "MAX")).toEqual({
      uniq_chart_series_exchange_kind_symbol_range: { exchange: "BRVM", kind: "COMPANY", symbol: "SNTS", rangeKey: "MAX" },
    });
  });

  it("borne une recherche par ticker à la place demandée, sinon aux places live", () => {
    expect(liveTickerWhere("eti", "NGX")).toEqual({ ticker: "ETI", exchange: "NGX" });
    expect(liveTickerWhere("snts")).toEqual({ ticker: "SNTS", exchange: { in: ["BRVM", "NGX", "GSE"] } });
    expect(liveTickerWhere("snts", null).exchange).toEqual({ in: [...LIVE_MARKET_CODES] });
    // Ordre de l'enum Postgres (BRVM, NGX, GSE) = ordre du registre.
    expect(LIVE_FIRST_ORDER).toEqual({ exchange: "asc" });
  });

  it("refuse une place inconnue venue d'un client, garde le défaut sans place", () => {
    expect(parseOptionalLiveExchange(undefined)).toBeNull();
    expect(parseOptionalLiveExchange("")).toBeNull();
    expect(parseOptionalLiveExchange("ngx")).toBe("NGX");
    expect(parseOptionalLiveExchange("BRVM")).toBe("BRVM");
    expect(parseOptionalLiveExchange("GSE")).toBe("GSE");
    expect(parseOptionalLiveExchange("JSE")).toBe("invalid");
    expect(parseOptionalLiveExchange("FAUX")).toBe("invalid");
    expect(parseOptionalLiveExchange(42)).toBe("invalid");
  });

  it("départage des homonymes : place demandée, sinon BRVM puis NGX puis GSE", () => {
    const rows = [
      { exchange: "GSE", id: "gse-eti" },
      { exchange: "NGX", id: "ngx-eti" },
    ];
    expect(pickListing(rows)?.id).toBe("ngx-eti");
    expect(pickListing(rows, "GSE")?.id).toBe("gse-eti");
    expect(pickListing(rows, "BRVM")).toBeNull();
    expect(pickListing([])).toBeNull();
    expect(marketRank("BRVM")).toBeLessThan(marketRank("NGX"));
    expect(marketRank("NGX")).toBeLessThan(marketRank("GSE"));
    expect(listingMapKey("GSE", "eti")).toBe("GSE:ETI");
  });
});

describe("clés « symbole seul » héritées (aucun changement BRVM/NGX)", () => {
  it("analyses graphiques : ticker nu pour BRVM et NGX, préfixé pour la GSE", () => {
    expect(chartAnalysisTicker("BRVM", "snts")).toBe("SNTS");
    expect(chartAnalysisTicker("NGX", "ETI")).toBe("ETI");
    expect(chartAnalysisTicker(undefined, "SNTS")).toBe("SNTS");
    expect(chartAnalysisTicker("GSE", "ETI")).toBe("GSE:ETI");
  });

  it("anti-doublon des notifications : clés existantes inchangées, GSE préfixée", () => {
    expect(dedupeSymbol("BRVM", "SNTS")).toBe("SNTS");
    expect(dedupeSymbol("NGX", "ETI")).toBe("ETI");
    expect(dedupeSymbol(null, "SNTS")).toBe("SNTS");
    expect(dedupeSymbol("GSE", "ETI")).toBe("GSE_ETI");
    expect(usesBareSymbolKeys("GSE")).toBe(false);
  });
});

describe("garde-fou registre ↔ enum Prisma", () => {
  it("la GSE est live (phase 2.1) : toutes les places en base sont servies", () => {
    expect([...DB_MARKET_CODES]).toEqual(["BRVM", "NGX", "GSE"]);
    expect(isDbMarketCode("GSE")).toBe(true);
    expect(isLiveMarketCode("GSE")).toBe(true);
    expect(LIVE_MARKET_CODES).toContain("GSE");
    // Contrôle de type : plus aucune place en base n'est cachée.
    const hidden: HiddenDbMarketCode[] = [];
    const db: DbMarketCode = "GSE";
    expect(hidden).toHaveLength(0);
    expect(db).toBe("GSE");
  });
});
