// Phase 1.2 — cours quotidiens GSE : tests sur fixtures réelles gse.com.gh
// (tables 39 et 47 lues le 01/12/2026). Aucune requête réseau, aucune base.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { indicativeFcfaFromEurCross, parseErApiRate } from "@/lib/markets/fx";
import { intradayMarkets, intradayWantsGse, intradayWindowOpen } from "@/lib/quotes/market-hours";
import { getConnectorFeatureFlags } from "../connector-config";
import { nextLiquidityMeta, readLiquidityMeta, withLiquidityMeta } from "../liquidity-meta";
import { collarConfigForExchange, filterCanonicalByCollar, withinAbsoluteFloor } from "../price-collar";
import { reconcilePriceBatch } from "../reconciliation";
import { planGseCompany } from "../run-gse-referential";
import { gseIndexPrints, GSE_INDEX_CODES, isGseMarketStatCode, parseGseMarketSummaryRows } from "./market-summary";
import { parseGseDailyRows, parseGseListedCompanies } from "./official-list";
import { gseIndexLevelQuotes, planGseLiquidityUpdates } from "./prepare";
import { buildGseReferential } from "./referential";
import { buildGseSessionQuotes, gseRowToSessionQuote } from "./session-quotes";
import { buildGseSessionSql, GSE_SESSION_BATCH } from "./session-sql";
import { parseWdtPayload } from "./wdt";

const FIX = path.join(__dirname, "__fixtures__");
const dailyJson = JSON.parse(readFileSync(path.join(FIX, "daily-shares-table39.json"), "utf8")) as unknown;
const summaryJson = JSON.parse(readFileSync(path.join(FIX, "market-summary-table47.json"), "utf8")) as unknown;
const listedHtml = readFileSync(path.join(FIX, "listed-companies.html"), "utf8");

const NOW = new Date("2026-12-01T18:00:00Z");
const FETCHED = "2026-12-01T18:00:00.000Z";

function dailyRows() {
  const page = parseWdtPayload(dailyJson, 14);
  if (!page) throw new Error("fixture table 39 illisible");
  return { rows: parseGseDailyRows(page.rows), received: page.rows.length };
}

function summaryRows() {
  const page = parseWdtPayload(summaryJson, 7);
  if (!page) throw new Error("fixture table 47 illisible");
  return parseGseMarketSummaryRows(page.rows);
}

function companies() {
  const { rows } = dailyRows();
  const ref = buildGseReferential(parseGseListedCompanies(listedHtml).rows, rows);
  return ref.securities.map((s) => {
    const plan = planGseCompany(s);
    return { id: `id:${plan.ticker}`, ticker: plan.ticker, profileMeta: plan.profileMeta as unknown };
  });
}

describe("table 39 → cotations de séance", () => {
  it("garde les deux séances complètes de la fixture (80 lignes, page non pleine)", () => {
    const { rows } = dailyRows();
    const built = buildGseSessionQuotes(rows, { now: NOW, fetchedAt: FETCHED });
    expect(built.latestSession).toBe("2026-12-01");
    expect(built.sessions.map((s) => s.date)).toEqual(["2026-12-01", "2026-11-30"]);
    expect(built.droppedSessions).toEqual([]);
    expect(built.warnings).toEqual([]);
  });

  it("écarte la séance la plus ancienne quand la page lue est pleine (probablement tronquée)", () => {
    const { rows, received } = dailyRows();
    const built = buildGseSessionQuotes(rows, { requestedRows: received, receivedRows: received, now: NOW, fetchedAt: FETCHED });
    expect(built.sessions.map((s) => s.date)).toEqual(["2026-12-01"]);
    expect(built.droppedSessions).toEqual([{ date: "2026-11-30", rows: 40, reason: "séance en bout de page (probablement tronquée)" }]);
  });

  it("séance du 01/12/2026 : 40 cours, 9 sans échange, 2 suspendus", () => {
    const built = buildGseSessionQuotes(dailyRows().rows, { now: NOW, fetchedAt: FETCHED, maxSessions: 1 });
    expect(built.sessions).toEqual([{ date: "2026-12-01", rows: 40, quotes: 40, noTrade: 9, suspended: 2, unpriced: [] }]);
    const noTrade = built.quotes.filter((q) => q.noTrade).map((q) => q.ticker).sort();
    expect(noTrade).toEqual(["AADS", "AGA", "ALLGH", "ALW", "CMLT", "CPC", "PBC", "SCB", "SCBPREF"]);
    expect(built.quotes.filter((q) => q.suspended).map((q) => q.ticker).sort()).toEqual(["ALW", "PBC"]);
  });

  it("titre échangé : clôture = VWAP, variation vs VWAP précédent", () => {
    const built = buildGseSessionQuotes(dailyRows().rows, { now: NOW, fetchedAt: FETCHED, maxSessions: 1 });
    expect(built.quotes.find((q) => q.ticker === "ACCESS")).toMatchObject({
      closePrice: 16.9,
      prevClose: 18.75,
      changePercent: -9.87,
      volume: 2672,
      noTrade: false,
      source: "GSE_OFFICIEL",
      date: "2026-12-01",
    });
  });

  it("séance sans échange : cours reporté, variation 0, volume 0 (pas un mouvement)", () => {
    const built = buildGseSessionQuotes(dailyRows().rows, { now: NOW, fetchedAt: FETCHED, maxSessions: 1 });
    const aga = built.quotes.find((q) => q.ticker === "AGA")!;
    expect(aga).toMatchObject({ closePrice: 37, changePercent: 0, volume: 0, noTrade: true });
    // Sans échange, le VWAP précédent prime sur un VWAP de ligne divergent.
    const row = { ...dailyRows().rows.find((r) => r.ticker === "ALLGH" && r.date === "2026-12-01")!, closeVwap: 6, prevCloseVwap: 5.3 };
    expect(gseRowToSessionQuote(row, FETCHED)).toMatchObject({ closePrice: 5.3, changePercent: 0, volume: 0, noTrade: true });
  });

  it("ligne sans aucun cours exploitable : écartée, jamais un zéro", () => {
    const row = { ...dailyRows().rows[0]!, closeVwap: null, prevCloseVwap: 0, volume: 0 };
    expect(gseRowToSessionQuote(row, FETCHED)).toBeNull();
  });

  it("séance trop ancienne (> 10 j) : rien n'est retenu", () => {
    const built = buildGseSessionQuotes(dailyRows().rows, { now: new Date("2026-12-20T12:00:00Z") });
    expect(built.quotes).toEqual([]);
    expect(built.warnings[0]).toMatch(/vieille de 19 jours/);
  });

  it("séance hors bornes (25-60 titres) : écartée avec avertissement", () => {
    const rows = dailyRows().rows.filter((r) => r.date === "2026-12-01").slice(0, 10);
    const built = buildGseSessionQuotes(rows, { now: NOW });
    expect(built.quotes).toEqual([]);
    expect(built.droppedSessions[0]).toMatchObject({ date: "2026-12-01", rows: 10 });
    expect(built.warnings[0]).toMatch(/écartée/);
  });

  it("doublon (même titre, même séance) : la première ligne gagne", () => {
    const { rows } = dailyRows();
    const dup = { ...rows.find((r) => r.ticker === "ACCESS" && r.date === "2026-12-01")!, closeVwap: 99 };
    const built = buildGseSessionQuotes([...rows, dup], { now: NOW, maxSessions: 1 });
    expect(built.quotes.filter((q) => q.ticker === "ACCESS")).toHaveLength(1);
    expect(built.quotes.find((q) => q.ticker === "ACCESS")!.closePrice).toBe(16.9);
  });
});

describe("table 47 → indices GSE-CI / GSE-FSI + capitalisation", () => {
  it("lit les séances par date décroissante", () => {
    const rows = summaryRows();
    expect(rows[0]).toEqual({ date: "2026-12-01", volume: 1654163, gseCi: 13714.58, marketCapGhsM: 255834.35, gseFsi: 6828.15 });
    expect(rows).toHaveLength(8);
  });

  it("calcule les niveaux et variations du 01/12/2026", () => {
    const prints = gseIndexPrints(summaryRows()).filter((p) => p.date === "2026-12-01");
    expect(prints).toEqual([
      { code: "GSE_CI", name: "GSE Composite Index (GSE-CI)", date: "2026-12-01", value: 13714.58, changePercent: -0.09, volume: 1654163 },
      { code: "GSE_FSI", name: "GSE Financial Stocks Index (GSE-FSI)", date: "2026-12-01", value: 6828.15, changePercent: -0.65, volume: null },
      { code: "GSE_MCAP", name: "GSE — Capitalisation boursière (GH₵ millions)", date: "2026-12-01", value: 255834.35, changePercent: -0.33, volume: null },
    ]);
  });

  it("la plus ancienne séance lue n'a pas de variation ; la capitalisation n'est pas un indice", () => {
    const prints = gseIndexPrints(summaryRows());
    expect(prints.filter((p) => p.date === "2026-11-20").every((p) => p.changePercent === null)).toBe(true);
    expect(isGseMarketStatCode(GSE_INDEX_CODES.marketCap)).toBe(true);
    expect(isGseMarketStatCode("GSE_CI")).toBe(false);
  });

  it("ignore les lignes sans niveau et les doublons de date", () => {
    const rows = parseGseMarketSummaryRows([
      ["3", "Tuesday", "01/12/2026", "10", "100", "1000", "50"],
      ["2", "Tuesday", "01/12/2026", "10", "999", "1000", "50"],
      ["1", "Monday", "30/11/2026", "0", "", "", ""],
    ]);
    expect(rows).toEqual([{ date: "2026-12-01", volume: 10, gseCi: 100, marketCapGhsM: 1000, gseFsi: 50 }]);
  });
});

describe("ETF au niveau des indices + équivalent FCFA indicatif", () => {
  const fx = parseErApiRate({ result: "success", time_last_update_unix: 1764547201, rates: { GHS: 12.957126, NGN: 1680 } }, "GHS", NOW)!;

  it("GLD est un instrument « niveau indice » avec son dernier cours", () => {
    const built = buildGseSessionQuotes(dailyRows().rows, { now: NOW, fetchedAt: FETCHED });
    const etfs = gseIndexLevelQuotes(companies(), built.quotes);
    expect(etfs).toHaveLength(1);
    expect(etfs[0]).toMatchObject({ ticker: "GLD", date: "2026-12-01", closePrice: 462.29, volume: 5, noTrade: false });
  });

  it("EUR→GHS (open.er-api.com) et FCFA = GH₵ × 655,957 / GHS par EUR", () => {
    expect(fx).toMatchObject({ currency: "GHS", perEur: 12.957126, source: "open.er-api.com" });
    expect(indicativeFcfaFromEurCross(462.29, fx.perEur)).toBe(23404);
    expect(indicativeFcfaFromEurCross(1, fx.perEur)).toBe(51);
  });

  it("refuse un taux absent, hors bornes ou une réponse en échec", () => {
    expect(parseErApiRate({ result: "error" }, "GHS")).toBeNull();
    expect(parseErApiRate({ result: "success", rates: {} }, "GHS")).toBeNull();
    expect(parseErApiRate({ result: "success", rates: { GHS: 0.5 } }, "GHS")).toBeNull();
    expect(parseErApiRate({ result: "success", rates: { GHS: 5000 } }, "GHS")).toBeNull();
    expect(indicativeFcfaFromEurCross(10, 0)).toBeNull();
  });
});

describe("drapeaux de liquidité (profile_meta.liquidity)", () => {
  it("compte les séances consécutives sans échange et la dernière séance traitée", () => {
    const a = nextLiquidityMeta(null, [
      { date: "2026-11-30", noTrade: false },
      { date: "2026-12-01", noTrade: true },
    ])!;
    expect(a).toEqual({ lastSession: "2026-12-01", lastTradeDate: "2026-11-30", noTradeStreak: 1, noTradeLastSession: true, suspended: false });
    const b = nextLiquidityMeta(a, [{ date: "2026-12-02", noTrade: true, suspended: true }])!;
    expect(b).toMatchObject({ noTradeStreak: 2, lastTradeDate: "2026-11-30", suspended: true });
    const c = nextLiquidityMeta(b, [{ date: "2026-12-03", noTrade: false }])!;
    expect(c).toMatchObject({ noTradeStreak: 0, lastTradeDate: "2026-12-03", noTradeLastSession: false });
  });

  it("idempotent : relancer sur la même séance ne change rien", () => {
    const a = nextLiquidityMeta(null, [{ date: "2026-12-01", noTrade: true }])!;
    expect(nextLiquidityMeta(a, [{ date: "2026-12-01", noTrade: true }])).toBeNull();
  });

  it("lecture tolérante et fusion sans perdre les autres champs", () => {
    expect(readLiquidityMeta(null)).toBeNull();
    expect(readLiquidityMeta({ liquidity: { lastSession: "bad" } })).toBeNull();
    const meta = withLiquidityMeta({ board: "MAIN" }, { lastSession: "2026-12-01", lastTradeDate: null, noTradeStreak: 3, noTradeLastSession: true, suspended: false });
    expect(meta).toMatchObject({ board: "MAIN", liquidity: { noTradeStreak: 3 } });
    expect(readLiquidityMeta(meta)?.noTradeStreak).toBe(3);
  });

  it("plan sur la fixture : un drapeau par titre coté, rien au second passage", () => {
    const cos = companies();
    const built = buildGseSessionQuotes(dailyRows().rows, { now: NOW, fetchedAt: FETCHED });
    const plans = planGseLiquidityUpdates(cos, built.quotes);
    expect(plans).toHaveLength(40);
    expect(plans.find((p) => p.ticker === "AGA")!.liquidity).toMatchObject({ lastSession: "2026-12-01", noTradeLastSession: true });
    const after = cos.map((c) => ({ ...c, profileMeta: plans.find((p) => p.id === c.id)?.profileMeta ?? c.profileMeta }));
    expect(planGseLiquidityUpdates(after, built.quotes)).toEqual([]);
  });
});

describe("collier GSE (±10 %, ±0,01 GH₵ sous 0,10 GH₵)", () => {
  it("expose le plancher absolu du registre", () => {
    const cfg = collarConfigForExchange("GSE");
    expect(cfg.collarPercent).toBe(10);
    expect(cfg.absoluteFloor).toEqual({ belowPrice: 0.1, maxMove: 0.01 });
    expect(collarConfigForExchange("NGX").absoluteFloor).toBeUndefined();
  });

  it("sous 0,10 GH₵, un pas de 0,01 passe même s'il dépasse 10 %", () => {
    const cfg = collarConfigForExchange("GSE");
    expect(withinAbsoluteFloor(cfg, 0.05, 0.06)).toBe(true);
    expect(withinAbsoluteFloor(cfg, 0.05, 0.07)).toBe(false);
    expect(withinAbsoluteFloor(cfg, 0.2, 0.21)).toBe(false);
  });

  it("filtre : pas de 0,01 accepté sous le seuil, saut de +50 % refusé", () => {
    const base = { source: "GSE_OFFICIEL" as const, fetchedAt: FETCHED, volume: 100 };
    const raw = [
      { ...base, ticker: "MMH", closePrice: 0.06, date: "2026-12-01" },
      { ...base, ticker: "ACCESS", closePrice: 30, date: "2026-12-01" },
    ];
    const { reconciled } = reconcilePriceBatch(raw);
    const res = filterCanonicalByCollar(reconciled, {
      previousByTicker: new Map([
        ["MMH", { date: "2026-11-30", closePrice: 0.05 }],
        ["ACCESS", { date: "2026-11-30", closePrice: 20 }],
      ]),
      rawQuotes: raw,
      config: collarConfigForExchange("GSE"),
    });
    expect(res.accepted.map((r) => r.ticker)).toEqual(["MMH"]);
    expect(res.rejected.map((r) => r.ticker)).toEqual(["ACCESS"]);
  });

  it("aucune cotation de la séance réelle n'est rejetée (variations publiées ≤ 10 %)", () => {
    const built = buildGseSessionQuotes(dailyRows().rows, { now: NOW, fetchedAt: FETCHED });
    const { reconciled } = reconcilePriceBatch(built.quotes);
    const res = filterCanonicalByCollar(reconciled, { previousByTicker: new Map(), rawQuotes: built.quotes, config: collarConfigForExchange("GSE") });
    expect(res.rejected).toEqual([]);
  });
});

describe("SQL du premier chargement (relu, appliqué à la main) + rollback", () => {
  const built = buildGseSessionQuotes(dailyRows().rows, { now: NOW, fetchedAt: FETCHED, maxSessions: 1 });
  const prints = gseIndexPrints(summaryRows()).filter((p) => p.date === "2026-12-01");
  const fx = { date: "2026-12-01", currency: "GHS" as const, perEur: 12.957126, source: "open.er-api.com" };
  const liquidity = planGseLiquidityUpdates(companies(), built.quotes).map((l) => ({ ticker: l.ticker, liquidity: l.liquidity }));
  const sql = buildGseSessionSql({ quotes: built.quotes, prints, fx, liquidity, generatedAt: FETCHED });

  it("apply : idempotent, sans DDL, borné à la place GSE", () => {
    expect(sql.apply).toMatch(/^-- Phase 1\.2 GSE/);
    expect(sql.apply).toContain("BEGIN;");
    expect(sql.apply).toContain("COMMIT;");
    expect(sql.apply).not.toMatch(/\b(CREATE|ALTER|DROP|TRUNCATE)\b/);
    expect(sql.apply).toContain("ON CONFLICT (company_id, date, source) DO UPDATE");
    expect(sql.apply).toContain("JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker");
    expect(sql.apply).toContain("ON CONFLICT (market_index_id, date, source) DO UPDATE");
    expect(sql.apply).toContain("'GSE'::exchange_code");
    expect(sql.apply).toContain("ON CONFLICT (date, base_currency, quote_currency)");
    expect(sql.apply.match(/^ {2}\('[A-Z]+', '2026-12-01', [\d.]+, /gm)).toHaveLength(40);
    expect(sql.apply).toContain("('AGA', '2026-12-01', 37, 0, 0)");
    expect(sql.apply).toContain("('GSE_CI', '2026-12-01', 13714.58, -0.09, 1654163)");
  });

  it("rollback : supprime seulement les lignes GSE_OFFICIEL du lot", () => {
    expect(sql.rollback).toContain(`Rollback du lot ${GSE_SESSION_BATCH}`);
    expect(sql.rollback).toContain("c.exchange = 'GSE' AND ph.source = 'GSE_OFFICIEL' AND ph.date IN ('2026-12-01')");
    expect(sql.rollback).toContain("DELETE FROM fx_rates WHERE id = 'gse_fx_eur_ghs_2026-12-01'");
    expect(sql.rollback).toContain("profile_meta - 'liquidity' WHERE exchange = 'GSE'");
    expect(sql.rollback).not.toMatch(/exchange\s*(=|<>)\s*'(BRVM|NGX)'/);
  });

  it("verify : contrôles en lecture seule", () => {
    expect(sql.verify).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    expect(sql.verify).toContain("cours_gse_hors_gse");
  });
});

describe("interrupteur et créneaux (cron existant, défaut OFF)", () => {
  afterEach(() => {
    delete process.env.INGESTION_ENABLE_GSE;
  });

  it("INGESTION_ENABLE_GSE est désactivé par défaut", () => {
    delete process.env.INGESTION_ENABLE_GSE;
    expect(getConnectorFeatureFlags().gse).toBe(false);
    process.env.INGESTION_ENABLE_GSE = "true";
    expect(getConnectorFeatureFlags().gse).toBe(true);
    process.env.INGESTION_ENABLE_GSE = "0";
    expect(getConnectorFeatureFlags().gse).toBe(false);
  });

  it("market=GSE / ALL demande la GSE sans l'ajouter aux places live lues", () => {
    expect(intradayWantsGse("GSE")).toBe(true);
    expect(intradayWantsGse("all")).toBe(true);
    expect(intradayWantsGse("BRVM")).toBe(false);
    expect(intradayWantsGse(null)).toBe(false);
    expect(intradayMarkets("ALL")).not.toContain("GSE");
  });

  it("séance GSE 10:00-15:00 UTC en semaine", () => {
    expect(intradayWindowOpen("GSE", new Date("2026-12-01T11:00:00Z"))).toBe(true);
    expect(intradayWindowOpen("GSE", new Date("2026-12-01T08:00:00Z"))).toBe(false);
    expect(intradayWindowOpen("GSE", new Date("2026-12-05T11:00:00Z"))).toBe(false);
  });
});
