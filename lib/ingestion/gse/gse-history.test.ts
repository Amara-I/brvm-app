// Phase 1.3 — historique GSE : fenêtre, garde-fous de liquidité, collier,
// couverture et SQL par lots. Aucune requête réseau, aucune base.
import { describe, expect, it } from "vitest";
import { buildGseHistory, buildGseIndexHistory, findGseCopiedSessions, findGseOrphanQuotes, findGseRoundTripSpikes, gseHistoryFrom, resolveGseDuplicates, weekdaysBetween } from "./history";
import { buildHistoryForm } from "./history-load";
import { buildGseHistorySql, GSE_HISTORY_5Y_BATCH } from "./history-sql";
import type { GseMarketSummaryRow } from "./market-summary";
import type { GseDailyRow } from "./official-list";

function row(date: string, ticker: string, close: number, prev: number, volume: number, extra: Partial<GseDailyRow> = {}): GseDailyRow {
  return {
    date,
    ticker,
    rawCode: ticker,
    suspended: false,
    yearHigh: null,
    yearLow: null,
    prevCloseVwap: prev,
    open: null,
    last: null,
    closeVwap: close,
    change: null,
    bid: null,
    offer: null,
    volume,
    value: null,
    ...extra,
  };
}

/** Volume propre à chaque séance (deux vraies séances n'ont pas les mêmes volumes). */
function seed(date: string): number {
  return Number(date.replace(/-/g, "")) % 997;
}

/** Séance complète : 30 titres T01..T30 au cours 1, + lignes données. */
function session(date: string, extra: GseDailyRow[] = []): GseDailyRow[] {
  const filler = Array.from({ length: 30 }, (_, i) => row(date, `T${String(i + 1).padStart(2, "0")}`, 1, 1, 100 + i + seed(date)));
  return [...extra, ...filler];
}

describe("gseHistoryFrom / weekdaysBetween", () => {
  it("recule de N ans (29/02 → 28/02)", () => {
    expect(gseHistoryFrom("2026-12-03")).toBe("2021-12-03");
    expect(gseHistoryFrom("2024-02-29", 1)).toBe("2023-02-28");
  });
  it("liste les jours ouvrés", () => {
    expect(weekdaysBetween("2026-11-27", "2026-12-01")).toEqual(["2026-11-27", "2026-11-30", "2026-12-01"]);
  });
});

describe("buildGseHistory", () => {
  const rows = [
    ...session("2021-12-01", [row("2021-12-01", "MTNGH", 1.0, 1.0, 1000)]),
    ...session("2021-12-03", [row("2021-12-03", "MTNGH", 1.05, 1.0, 500)]),
    // Séance sans échange : cours reporté (VWAP veille), variation 0, volume 0.
    ...session("2021-12-06", [row("2021-12-06", "MTNGH", 0, 1.05, 0), row("2021-12-06", "ZZZ", 2, 2, 10)]),
    // Écart hors collier (+50 %) : journalisé, ligne conservée.
    ...session("2021-12-07", [row("2021-12-07", "MTNGH", 1.6, 1.05, 10)]),
    // Séance incomplète (< 25 titres) : écartée.
    row("2021-12-08", "MTNGH", 1.6, 1.6, 10),
    // Hors fenêtre.
    ...session("2021-12-10", [row("2021-12-10", "MTNGH", 1.6, 1.6, 10)]),
  ];
  const known = new Set(["MTNGH", ...Array.from({ length: 30 }, (_, i) => `T${String(i + 1).padStart(2, "0")}`)]);
  const res = buildGseHistory(rows, { from: "2021-12-02", to: "2021-12-09", knownTickers: known, fetchedAt: "x" });

  it("respecte la fenêtre et écarte les séances incomplètes", () => {
    expect(res.sessions.map((s) => s.date)).toEqual(["2021-12-03", "2021-12-06", "2021-12-07"]);
    expect(res.droppedSessions.map((d) => d.date)).toEqual(["2021-12-08"]);
  });

  it("garde-fous de liquidité : séance sans échange = cours reporté", () => {
    const q = res.quotes.find((x) => x.ticker === "MTNGH" && x.date === "2021-12-06")!;
    expect(q).toMatchObject({ closePrice: 1.05, volume: 0, changePercent: 0, noTrade: true });
  });

  it("journalise l'écart hors collier sans jeter la ligne", () => {
    expect(res.collarOutliers.map((c) => `${c.ticker}@${c.date}`)).toEqual(["MTNGH@2021-12-07"]);
    expect(res.quotes.some((x) => x.ticker === "MTNGH" && x.date === "2021-12-07")).toBe(true);
  });

  it("isole les tickers hors référentiel", () => {
    expect(res.unknownTickers).toEqual([{ ticker: "ZZZ", rows: 1, first: "2021-12-06", last: "2021-12-06" }]);
    expect(res.quotes.some((x) => x.ticker === "ZZZ")).toBe(false);
  });

  it("mesure la couverture et les jours ouvrés sans séance", () => {
    const mtn = res.coverage.find((c) => c.ticker === "MTNGH")!;
    expect(mtn).toMatchObject({ first: "2021-12-03", last: "2021-12-07", rows: 3, noTrade: 1, missingSessions: 0 });
    expect(res.missingWeekdays).toEqual([]);
  });
});

describe("resolveGseDuplicates", () => {
  it("garde la ligne cohérente avec les voisins, pas la ressaisie mal datée", () => {
    // Séance de 2025 ressaisie au 24/09/2024 (lue en premier : identifiant plus récent).
    const rows = [
      row("2024-09-23", "MTNGH", 2.2, 2.2, 10),
      row("2024-09-24", "MTNGH", 4.12, 4.1, 109367),
      row("2024-09-24", "MTNGH", 2.2, 2.2, 28549),
      row("2024-09-25", "MTNGH", 2.21, 2.2, 10),
    ];
    const res = resolveGseDuplicates(rows);
    expect(res.rows.filter((r) => r.date === "2024-09-24").map((r) => r.closeVwap)).toEqual([2.2]);
    expect(res.resolutions).toEqual([{ ticker: "MTNGH", date: "2024-09-24", candidates: [4.12, 2.2], kept: 2.2, previous: 2.2, next: 2.21 }]);
  });
  it("sans voisin, la première ligne lue gagne (règle de la 1.2)", () => {
    const res = resolveGseDuplicates([row("2024-09-24", "X", 3, 3, 1), row("2024-09-24", "X", 5, 5, 1)]);
    expect(res.rows.map((r) => r.closeVwap)).toEqual([3]);
  });
});

describe("findGseRoundTripSpikes / pics écartés", () => {
  it("repère un aller-retour > 25 % entre deux voisins concordants et l'écarte du lot", () => {
    const rows = [
      ...session("2023-01-06", [row("2023-01-06", "TOTAL", 4, 4, 10)]),
      ...session("2023-01-09", [row("2023-01-09", "TOTAL", 9, 9, 100)]),
      ...session("2023-01-10", [row("2023-01-10", "TOTAL", 4, 4, 10)]),
    ];
    const res = buildGseHistory(rows, { from: "2023-01-01", to: "2023-01-31", fetchedAt: "x" });
    expect(res.spikes).toEqual([{ ticker: "TOTAL", date: "2023-01-09", previous: 4, close: 9, next: 4, window: 1, noTrade: false }]);
    expect(res.quotes.some((q) => q.ticker === "TOTAL" && q.date === "2023-01-09")).toBe(false);
    const kept = buildGseHistory(rows, { from: "2023-01-01", to: "2023-01-31", fetchedAt: "x", dropSpikes: false });
    expect(kept.quotes.some((q) => q.ticker === "TOTAL" && q.date === "2023-01-09")).toBe(true);
    expect(findGseRoundTripSpikes(kept.quotes.filter((q) => q.ticker !== "TOTAL"))).toEqual([]);
  });
  it("repère un cours aberrant sur deux séances, ignore le bruit d'un pas de cotation", () => {
    const q = (date: string, ticker: string, closePrice: number) =>
      ({ ticker, date, closePrice, volume: 0, source: "GSE_OFFICIEL", fetchedAt: "x", noTrade: true, suspended: false, lastTradePrice: null, openPrice: null, bid: null, offer: null, valueTraded: null }) as const;
    const quotes = [
      q("2025-06-02", "SIC", 1.01), q("2025-06-03", "SIC", 1.0), q("2025-06-04", "SIC", 0.5), q("2025-06-05", "SIC", 0.39), q("2025-06-09", "SIC", 1.04), q("2025-06-10", "SIC", 1.03),
      q("2022-04-12", "IIL", 0.04), q("2022-04-13", "IIL", 0.05), q("2022-04-14", "IIL", 0.04),
    ];
    expect(findGseRoundTripSpikes(quotes).map((x) => `${x.ticker}@${x.date}/${x.window}`)).toEqual(["SIC@2025-06-04/2", "SIC@2025-06-05/2"]);
  });
});

describe("findGseCopiedSessions", () => {
  // Séance du 17/03/2025 recopiée au 05/06/2025 (cours et volumes identiques).
  const traded = (date: string, base: number) =>
    ["A", "B", "C", "D", "E", "F"].map((t, i) => row(date, t, base + i, base + i, 100 + i * 7 + seed(date)));
  const rows = [
    ...traded("2025-03-14", 1),
    ...traded("2025-03-17", 1).map((r) => ({ ...r, volume: (r.volume ?? 0) + 500 })),
    ...traded("2025-03-18", 1),
    ...traded("2025-06-04", 3),
    ...traded("2025-03-17", 1).map((r) => ({ ...r, date: "2025-06-05", volume: (r.volume ?? 0) + 500 })),
    ...traded("2025-06-09", 3),
  ];
  it("écarte la copie (cours hors de ses voisines), garde l'origine", () => {
    const res = findGseCopiedSessions(rows).copies;
    expect(res).toEqual([{ date: "2025-06-05", copyOf: "2025-03-17", matched: 6, traded: 6, misfit: 6, originMisfit: 0 }]);
    const hist = buildGseHistory(
      rows.flatMap((r) => [r, ...Array.from({ length: 24 }, (_, i) => row(r.date, `Z${i}`, 1, 1, 0))]).filter(
        (r, i, all) => all.findIndex((x) => x.date === r.date && x.ticker === r.ticker) === i,
      ),
      { from: "2025-01-01", to: "2025-12-31", fetchedAt: "x" },
    );
    expect(hist.sessions.map((s) => s.date)).not.toContain("2025-06-05");
    expect(hist.droppedSessions.find((d) => d.date === "2025-06-05")?.reason).toMatch(/copie de la séance du 2025-03-17/);
  });
});

describe("findGseOrphanQuotes", () => {
  it("écarte une cotation isolée avant la vraie cotation du titre", () => {
    const dates = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10));
    const q = (date: string) =>
      ({ ticker: "ALLGH", date, closePrice: 6.12, volume: 1, source: "GSE_OFFICIEL", fetchedAt: "x", noTrade: false, suspended: false, lastTradePrice: null, openPrice: null, bid: null, offer: null, valueTraded: null }) as const;
    const quotes = [q(dates[0]!), ...dates.slice(30).map(q)];
    expect(findGseOrphanQuotes(quotes, dates)).toEqual([{ ticker: "ALLGH", date: dates[0], closePrice: 6.12, gapBefore: null, gapAfter: 30 }]);
  });
});

describe("buildGseIndexHistory", () => {
  const rows: GseMarketSummaryRow[] = [
    { date: "2021-12-01", volume: 1, gseCi: 100, gseFsi: 50, marketCapGhsM: 1000 },
    { date: "2021-12-02", volume: 2, gseCi: 110, gseFsi: null, marketCapGhsM: 1100 },
  ];
  it("calcule la variation du premier jour sur la séance précédente", () => {
    const prints = buildGseIndexHistory(rows, { from: "2021-12-02", to: "2021-12-31" });
    expect(prints.find((p) => p.code === "GSE_CI")).toMatchObject({ date: "2021-12-02", value: 110, changePercent: 10, volume: 2 });
    expect(prints.some((p) => p.date === "2021-12-01")).toBe(false);
  });
});

describe("buildGseHistorySql", () => {
  const res = buildGseHistory(
    [...session("2022-12-30"), ...session("2023-01-03", [row("2023-01-03", "O'X", 1, 1, 1)])],
    { from: "2022-01-01", to: "2023-12-31", fetchedAt: "x" },
  );
  const sql = buildGseHistorySql({
    quotes: res.quotes,
    prints: [{ code: "GSE_CI", name: "GSE Composite Index (GSE-CI)", date: "2023-01-03", value: 1, changePercent: null, volume: null }],
    from: "2022-01-01",
    to: "2023-12-31",
    generatedAt: "t",
    source: "test",
  });

  it("découpe par année + indices, sans DDL ni écrasement", () => {
    expect(sql.parts.map((p) => p.file)).toEqual(["apply.part1-cours-2022.sql", "apply.part2-cours-2023.sql", "apply.part3-indices.sql"]);
    expect(sql.parts[1]!.rows).toBe(31);
    for (const p of sql.parts) {
      expect(p.sql).toMatch(/BEGIN;[\s\S]*COMMIT;/);
      expect(p.sql).toContain("DO NOTHING");
      expect(p.sql).not.toMatch(/\b(CREATE|ALTER|DROP|TRUNCATE)\b/);
    }
    expect(sql.apply.match(/INSERT INTO price_history/g)).toHaveLength(2);
    expect(sql.apply.match(/^BEGIN;$/gm)).toHaveLength(1);
    expect(sql.apply).toContain("'O''X'");
  });

  it("rollback ciblé sur les identifiants du lot", () => {
    expect(GSE_HISTORY_5Y_BATCH.pricePrefix).toBe("gse_h5_");
    expect(sql.rollback).toContain("DELETE FROM price_history WHERE id LIKE 'gse\\_h5\\_%'");
    expect(sql.rollback).not.toMatch(/date IN|date BETWEEN/);
  });
});

describe("buildHistoryForm", () => {
  it("trie par date puis identifiant (pagination stable)", () => {
    const f = buildHistoryForm("n", 2000, 1000);
    expect(f).toMatchObject({ start: "2000", length: "1000", "order[0][column]": "1", "order[0][dir]": "desc", "order[1][column]": "0", wdtNonce: "n" });
  });
});
