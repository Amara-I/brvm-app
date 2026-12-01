// Phase 0.2 : `chart_series` est unique par (place, type, symbole, fenêtre).
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

vi.mock("../corporate-actions/load", () => ({ actionsByTicker: vi.fn(async () => new Map()) }));
vi.mock("../corporate-actions/present-series", () => ({
  presentCompanyCloses: async (_db: unknown, _id: string, _t: string, points: unknown[]) => ({ points, actions: [], fingerprint: "none" }),
}));

import { actionsByTicker } from "../corporate-actions/load";
import { readCachedChartSeries, refreshChartSeries, tipLatestChartPoints } from "./refresh-chart-series";

describe("lecture du cache par place", () => {
  it("BRVM par défaut (appels historiques), place explicite sinon", async () => {
    const findUnique = vi.fn(async () => null);
    const db = { chartSeries: { findUnique } } as unknown as PrismaClient;
    await readCachedChartSeries(db, "COMPANY", "snts", "1A");
    expect(findUnique).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { uniq_chart_series_exchange_kind_symbol_range: { exchange: "BRVM", kind: "COMPANY", symbol: "SNTS", rangeKey: "1A" } },
    }));
    await readCachedChartSeries(db, "COMPANY", "ETI", "MAX", "NGX");
    expect(findUnique).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { uniq_chart_series_exchange_kind_symbol_range: { exchange: "NGX", kind: "COMPANY", symbol: "ETI", rangeKey: "MAX" } },
    }));
  });
});

describe("écriture sans ON CONFLICT (compatible avant/après migration)", () => {
  it("met à jour la ligne de la place, crée les fenêtres absentes, n'écrase jamais l'homonyme", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ date: new Date(Date.UTC(2026, 9, 1 + i)), closePrice: 10 + i, volume: 1, source: "NGX_OFFICIEL" }));
    const findMany = vi.fn(async (args: { where: Record<string, unknown>; select: Record<string, boolean> }) =>
      args.select.rangeKey ? [{ id: "ngx-eti-max", rangeKey: "MAX" }] : []
    );
    const create = vi.fn(async () => ({}));
    const update = vi.fn(async () => ({}));
    const db = {
      company: { findMany: async () => [{ id: "ngx-eti", ticker: "ETI", exchange: "NGX" }] },
      marketIndex: { findMany: async () => [] },
      chartSeries: { findMany, create, update },
      priceHistory: { findMany: async () => rows },
      $queryRaw: async () => [],
    } as unknown as PrismaClient;
    const summary = await refreshChartSeries({ exchange: "NGX", kinds: ["COMPANY"], force: true, logger: () => undefined }, db);
    expect(summary.companiesUpdated).toBe(1);
    // Lecture des ids existants bornée à la place et au symbole.
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ exchange: "NGX", kind: "COMPANY", symbol: "ETI" }),
    }));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "ngx-eti-max" } }));
    expect(update).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(6);
    for (const call of create.mock.calls as unknown as Array<[{ data: { exchange: string; symbol: string } }]>) {
      expect(call[0].data).toEqual(expect.objectContaining({ exchange: "NGX", symbol: "ETI" }));
    }
  });
});

describe("tip incrémental", () => {
  it("borne les sociétés et les fractionnements à la place (BRVM par défaut)", async () => {
    const companyFindMany = vi.fn(async () => []);
    const db = { company: { findMany: companyFindMany }, marketIndex: { findMany: async () => [] } } as unknown as PrismaClient;
    await tipLatestChartPoints({ companyTickers: ["SNTS"], logger: () => undefined }, db);
    expect(companyFindMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { isActive: true, exchange: "BRVM", ticker: { in: ["SNTS"] } } }));
    expect(actionsByTicker).toHaveBeenLastCalledWith("BRVM");
    await tipLatestChartPoints({ companyTickers: ["ETI"], exchange: "NGX", logger: () => undefined }, db);
    expect(companyFindMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { isActive: true, exchange: "NGX", ticker: { in: ["ETI"] } } }));
    expect(actionsByTicker).toHaveBeenLastCalledWith("NGX");
  });
});
