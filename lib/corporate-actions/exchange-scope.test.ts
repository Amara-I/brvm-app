// Phase 0.2 : une opération sur titres d'une place ne s'applique pas à un homonyme d'une autre place.
import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock("@/lib/prisma", () => ({ prisma: { corporateAction: { findMany: async () => rows.value } } }));

import { actionsByTicker, actionsForTicker, clearCorporateActionCache, inExchangeScope } from "./load";

function dbAction(id: string, ticker: string, exchange: string) {
  return {
    companyId: id,
    company: { ticker, exchange },
    type: "SPLIT",
    effectiveDate: new Date("2026-06-01T00:00:00.000Z"),
    oldShares: 1,
    newShares: 10,
    adjustPrices: true,
    sourceUrl: null,
    note: null,
  };
}

beforeEach(() => {
  clearCorporateActionCache();
  rows.value = [dbAction("ngx-eti", "ETI", "NGX"), dbAction("gse-eti", "ETI", "GSE")];
});

describe("opérations sur titres par place", () => {
  it("par défaut, toutes les places live comptent (GSE live depuis la phase 2.1)", async () => {
    const all = await actionsByTicker();
    expect(all.get("ETI")?.map((a) => a.companyId)).toEqual(["ngx-eti", "gse-eti"]);
  });

  it("une place explicite ne voit que ses opérations", async () => {
    expect((await actionsByTicker("NGX")).get("ETI")?.map((a) => a.companyId)).toEqual(["ngx-eti"]);
    expect((await actionsByTicker("GSE")).get("ETI")?.map((a) => a.companyId)).toEqual(["gse-eti"]);
    expect((await actionsByTicker("BRVM")).get("ETI")).toBeUndefined();
  });

  it("actionsForTicker : companyId d'abord, sinon (place, ticker)", async () => {
    expect((await actionsForTicker("ETI", "gse-eti")).map((a) => a.companyId)).toEqual(["gse-eti"]);
    expect((await actionsForTicker("ETI", undefined, "NGX")).map((a) => a.companyId)).toEqual(["ngx-eti"]);
    expect((await actionsForTicker("ETI", undefined, "GSE")).map((a) => a.companyId)).toEqual(["gse-eti"]);
    expect((await actionsForTicker("eti")).map((a) => a.companyId)).toEqual(["ngx-eti", "gse-eti"]);
  });

  it("une opération sans place reste BRVM (lignes historiques)", () => {
    expect(inExchangeScope({}, "BRVM")).toBe(true);
    expect(inExchangeScope({}, "NGX")).toBe(false);
    expect(inExchangeScope({ exchange: "GSE" })).toBe(true);
    expect(inExchangeScope({ exchange: "JSE" })).toBe(false);
  });
});
