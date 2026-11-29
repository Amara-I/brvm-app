import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { appendNewerCloses, loadNewerCanonicalCloses } from "./append-newer-closes";
import type { AdjustmentAction } from "@/lib/corporate-actions/types";

const pt = (time: string, value: number) => ({ time, value, volume: null });

describe("appendNewerCloses : cache complété par les séances canoniques récentes", () => {
  it("ajoute seulement les séances postérieures au cache, triées et sans doublon", () => {
    const cached = [pt("2026-11-19", 100), pt("2026-11-20", 101)];
    const out = appendNewerCloses(cached, [
      pt("2026-11-27", 96),
      pt("2026-11-20", 999),
      pt("2026-11-23", 99),
      pt("2026-11-24", 0),
      pt("2026-11-23", 98),
    ]);
    expect(out.map((p) => [p.time, p.value])).toEqual([
      ["2026-11-19", 100],
      ["2026-11-20", 101],
      ["2026-11-23", 98],
      ["2026-11-27", 96],
    ]);
    expect(cached).toHaveLength(2);
  });

  it("ajuste les nouveaux cours bruts d'un fractionnement tombé dans l'écart", () => {
    const split: AdjustmentAction = {
      ticker: "X",
      kind: "SPLIT",
      effectiveDate: "2026-11-25",
      factor: 10,
      oldShares: 1,
      newShares: 10,
      adjustPrices: true,
      label: "Fractionnement 1:10",
    };
    const out = appendNewerCloses([pt("2026-11-20", 10)], [pt("2026-11-24", 100), pt("2026-11-26", 10.5)], [split]);
    expect(out.find((p) => p.time === "2026-11-24")!.value).toBeCloseTo(10);
    expect(out.find((p) => p.time === "2026-11-26")!.value).toBeCloseTo(10.5);
  });

  it("série vide : renvoie les points récents", () => {
    expect(appendNewerCloses([], [pt("2026-11-27", 5)])).toHaveLength(1);
  });
});

describe("loadNewerCanonicalCloses", () => {
  const now = new Date("2026-11-29T12:00:00.000Z");
  function fakeDb(rows: Array<{ companyId: string; date: string; close: number }>) {
    const calls: unknown[] = [];
    const db = {
      priceHistory: {
        findMany: async (args: unknown) => {
          calls.push(args);
          return rows.map((r) => ({ companyId: r.companyId, date: new Date(`${r.date}T00:00:00.000Z`), closePrice: r.close, volume: 10 }));
        },
      },
    };
    return { db: db as unknown as Pick<PrismaClient, "priceHistory">, calls };
  }

  it("une requête, à partir du cache le plus ancien, répartie par ticker", async () => {
    const { db, calls } = fakeDb([
      { companyId: "z", date: "2026-11-21", close: 50 },
      { companyId: "a", date: "2026-11-27", close: 7 },
      { companyId: "z", date: "2026-11-27", close: 52 },
      { companyId: "a", date: "2026-11-26", close: 6 },
    ]);
    const out = await loadNewerCanonicalCloses(
      db,
      [
        { companyId: "a", ticker: "AAA", lastDay: "2026-11-26" },
        { companyId: "z", ticker: "ZENITHBANK", lastDay: "2026-11-20" },
      ],
      now
    );
    expect(calls).toHaveLength(1);
    const where = (calls[0] as { where: { date: { gt: Date } } }).where;
    expect(where.date.gt.toISOString().slice(0, 10)).toBe("2026-11-20");
    expect(out.get("AAA")!.map((p) => p.time)).toEqual(["2026-11-27"]);
    expect(out.get("ZENITHBANK")!.map((p) => p.time)).toEqual(["2026-11-21", "2026-11-27"]);
  });

  it("ignore les caches trop anciens ou vides (pas de requête)", async () => {
    const { db, calls } = fakeDb([]);
    const out = await loadNewerCanonicalCloses(
      db,
      [
        { companyId: "a", ticker: "AAA", lastDay: "2025-01-02" },
        { companyId: "b", ticker: "BBB", lastDay: null },
      ],
      now
    );
    expect(out.size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
