// Évaluation des alertes GSE (Prisma et chargeurs simulés — pas une certification de la base).
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rules: vi.fn(),
  ruleUpdate: vi.fn(),
  companies: vi.fn(),
  prevPrice: vi.fn(),
  holdings: vi.fn(),
  prefRows: vi.fn(),
  indexFind: vi.fn(),
  indexValue: vi.fn(),
  eventFind: vi.fn(),
  latest: vi.fn(),
  priceEval: vi.fn(),
  emit: vi.fn(),
  flush: vi.fn(),
  prefs: vi.fn(),
  screener: vi.fn(),
  brvmDataset: vi.fn(),
  watchlist: vi.fn(),
  dividends: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    alertRule: { findMany: m.rules, update: m.ruleUpdate },
    company: { findMany: m.companies },
    priceHistory: { findFirst: m.prevPrice },
    portfolioHolding: { findMany: m.holdings },
    notificationPreference: { findMany: m.prefRows },
    marketIndex: { findUnique: m.indexFind },
    marketIndexValue: { findFirst: m.indexValue },
    notificationEvent: { findFirst: m.eventFind },
    watchlistItem: { findMany: m.watchlist },
    dividend: { findMany: m.dividends },
  },
}));
vi.mock("@/lib/alerts/evaluate-price-alerts", () => ({ evaluateActivePriceAlerts: m.priceEval }));
vi.mock("@/lib/api/latest-data", () => ({ getLatestCanonicalPrices: m.latest }));
vi.mock("@/lib/notifications/emit", () => ({ emitNotification: m.emit, flushPendingNotificationEmails: m.flush }));
vi.mock("@/lib/notifications/prefs", () => ({ getPrefsMap: m.prefs }));
vi.mock("@/lib/markets/ngx-screener", () => ({ loadNgxScreener: m.screener }));
vi.mock("@/lib/api/companies-full-dataset", () => ({ loadCompaniesFullDataset: m.brvmDataset }));
vi.mock("@/lib/api/market-spark-series", () => ({ getMarketSparkSeriesByTicker: async () => ({}) }));
vi.mock("@/lib/calc/market-summary-stats", () => ({ allCompaniesWithMetrics: () => [] }));
vi.mock("@/lib/corporate-actions/load", () => ({ actionsForTicker: async () => [] }));

import { evaluateAllAlerts } from "./evaluate-all";
import { DEFAULT_PREFS } from "./types";

const NOW = new Date("2026-12-18T17:05:00.000Z"); // vendredi, après la clôture GSE (15:00 UTC)

// ETI existe à la NGX et à la GSE : le ticker seul n'est pas une clé.
const ETI_NGX = { id: "c-eti-ngx", ticker: "ETI", exchange: "NGX" };
const ETI_GSE = { id: "c-eti-gse", ticker: "ETI", exchange: "GSE" };
const GCB = { id: "c-gcb", ticker: "GCB", exchange: "GSE" };
const COMPANIES = [ETI_NGX, ETI_GSE, GCB];

function rule(over: Record<string, unknown>) {
  return { id: "r1", userId: "u1", enabled: true, ticker: null, companyId: null, indexCode: null, params: {}, lastFireKey: null, lastFiredAt: null, ...over };
}

beforeEach(() => {
  vi.resetAllMocks();
  m.priceEval.mockResolvedValue({ checked: 0, triggered: 0, alertIds: [], fired: [] });
  m.rules.mockResolvedValue([]);
  m.companies.mockImplementation(async (args: { where: { exchange?: { in: string[] }; ticker?: { in: string[] } } }) =>
    COMPANIES.filter(
      (c) =>
        (!args.where.ticker || args.where.ticker.in.includes(c.ticker)) &&
        (!args.where.exchange || args.where.exchange.in.includes(c.exchange)),
    ),
  );
  m.latest.mockImplementation(async (ids: string[]) => {
    const rows = new Map<string, unknown>();
    const price: Record<string, [number, number]> = { "c-gcb": [5.5, 8.2], "c-eti-gse": [0.55, 1.5], "c-eti-ngx": [20, 1] };
    for (const id of ids) {
      const p = price[id];
      if (p) rows.set(id, { companyId: id, closePrice: p[0], date: new Date("2026-12-18T00:00:00Z"), changePercent: p[1] });
    }
    return rows;
  });
  m.prevPrice.mockResolvedValue({ closePrice: 5.08, date: new Date("2026-12-17T00:00:00Z") });
  m.holdings.mockResolvedValue([]);
  m.watchlist.mockResolvedValue([]);
  m.dividends.mockResolvedValue([]);
  m.prefRows.mockResolvedValue([]);
  m.eventFind.mockResolvedValue(null);
  m.prefs.mockImplementation(async (ids: string[]) => new Map(ids.map((id) => [id, { ...DEFAULT_PREFS, signalEnabled: true, watchlistEnabled: true, portfolioEnabled: true }])));
  m.emit.mockResolvedValue({ created: true, id: "ev1", emailed: false });
  m.flush.mockResolvedValue({ sent: 0, skipped: 0 });
});

describe("evaluateAllAlerts — GSE", () => {
  it("variation du jour GSE : corps en GH₵, lien vers la fiche GSE, aucune mention de collier BRVM", async () => {
    m.rules.mockResolvedValue([rule({ id: "r-gcb", kind: "DAILY_MOVE", ticker: "GCB", companyId: "c-gcb", params: { percent: 5 } })]);
    const summary = await evaluateAllAlerts({ exchanges: ["GSE"], now: NOW, skipEmailFlush: true });
    expect(m.companies).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ exchange: { in: ["GSE"] } }) }),
    );
    expect(summary.rules.triggered).toBe(1);
    const input = m.emit.mock.calls[0][0];
    expect(input).toMatchObject({ type: "PRIX", ticker: "GCB", exchange: "GSE", alertRuleId: "r-gcb" });
    expect(input.body).toContain("GH₵");
    expect(input.body).not.toContain("FCFA");
    expect(input.body).not.toContain("BRVM");
  });

  it("homonymes : la règle ETI (société GSE) lit le cours GSE (0,55), pas celui de l'ETI NGX", async () => {
    m.rules.mockResolvedValue([rule({ id: "r-eti", kind: "DAILY_MOVE", ticker: "ETI", companyId: "c-eti-gse", params: { percent: 1 } })]);
    m.prevPrice.mockResolvedValue({ closePrice: 0.5419, date: new Date("2026-12-17T00:00:00Z") });
    await evaluateAllAlerts({ exchanges: ["NGX", "GSE"], now: NOW, skipEmailFlush: true });
    const input = m.emit.mock.calls[0][0];
    expect(input).toMatchObject({ ticker: "ETI", exchange: "GSE" });
    expect(input.body).toContain("0,55");
    expect(input.dedupeKey).toContain("R-ETI");
  });

  it("signal GSE : screener de la place GSE interrogé, clé anti-doublon préfixée GSE_, payload.exchange", async () => {
    m.rules.mockResolvedValue([rule({ id: "r-sig", kind: "SIGNAL_ENTRY", ticker: "GCB", companyId: "c-gcb", params: { signal: "ACHAT FORT" } })]);
    m.screener.mockResolvedValue({ rows: [{ ticker: "GCB", overall: 66, technical: { signal: { label: "ACHAT FORT" } } }] });
    const summary = await evaluateAllAlerts({ exchanges: ["GSE"], now: NOW, skipEmailFlush: true });
    expect(m.screener).toHaveBeenCalledWith(expect.objectContaining({ market: "GSE" }));
    expect(m.brvmDataset).not.toHaveBeenCalled();
    expect(summary.signals).toEqual({ checked: 1, triggered: 1 });
    const input = m.emit.mock.calls.map((c) => c[0]).find((i) => i.type === "SIGNAUX");
    expect(input).toMatchObject({ ticker: "GCB", exchange: "GSE", alertRuleId: "r-sig" });
    expect(input.dedupeKey).toBe(`SIGNAL:GSE_GCB:ACHAT_FORT:${"2026-12-18"}`);
    expect(input.payload).toMatchObject({ signal: "ACHAT FORT", exchange: "GSE" });
    // La lecture du dernier signal est bornée à la place GSE (homonyme NGX ignoré).
    expect(m.eventFind).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ payload: { path: ["exchange"], equals: "GSE" } }) }),
    );
  });

  it("signal : ETI de la NGX et ETI de la GSE suivis par le même utilisateur → un signal chacun, jamais mélangés", async () => {
    m.watchlist.mockResolvedValue([
      { userId: "u1", companyId: "c-eti-ngx", ticker: "ETI" },
      { userId: "u1", companyId: "c-eti-gse", ticker: "ETI" },
    ]);
    m.screener.mockImplementation(async (opts: { market: string }) => ({
      rows: [{ ticker: "ETI", overall: opts.market === "GSE" ? 61 : 55, technical: { signal: { label: opts.market === "GSE" ? "ACHAT FORT" : "CONSERVER" } } }],
    }));
    await evaluateAllAlerts({ exchanges: ["NGX", "GSE"], now: NOW, skipEmailFlush: true });
    const signals = m.emit.mock.calls.map((c) => c[0]).filter((i) => i.type === "SIGNAUX");
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ ticker: "ETI", exchange: "GSE" });
  });

  it("watchlist GSE : mouvement et détachement de dividende notifiés en GH₵", async () => {
    m.watchlist.mockResolvedValue([{ userId: "u1", companyId: "c-gcb", ticker: "GCB" }]);
    m.dividends.mockResolvedValue([{ companyId: "c-gcb", year: 2025, amount: 0.62, exDate: new Date("2026-12-21T00:00:00Z") }]);
    await evaluateAllAlerts({ exchanges: ["GSE"], now: NOW, skipEmailFlush: true });
    const sent = m.emit.mock.calls.map((c) => c[0]);
    const move = sent.find((i) => i.payload?.kind === "watchlist_move");
    expect(move.body).toContain("GH₵");
    const div = sent.find((i) => i.payload?.kind === "watchlist_dividend");
    expect(div.body).toContain("0,62");
    expect(div.body).toContain("GH₵");
    expect(div.body).not.toContain("FCFA");
    expect(div.dedupeKey).toBe("WL_DIV:GSE_GCB:2025:2026-12-21");
  });

  it("portefeuille : ligne GSE notifiée en GH₵ au cron quotidien, clé préfixée GSE_", async () => {
    m.holdings.mockResolvedValue([
      { companyId: "c-gcb", company: { ticker: "GCB" }, portfolio: { userId: "u1" }, buyDate: null, createdAt: new Date("2026-01-01"), notes: null, targetPrice: 5, stopPrice: null },
    ]);
    await evaluateAllAlerts({ now: NOW, skipEmailFlush: true });
    const pf = m.emit.mock.calls.map((c) => c[0]).filter((i) => i.type === "PORTEFEUILLE");
    expect(pf.map((i) => i.dedupeKey).sort()).toEqual(["PF_MOVE:GSE_GCB:2026-12-18", "PF_TARGET:GSE_GCB:5"]);
    for (const input of pf) expect(input.body).toContain("GH₵");
  });
});
