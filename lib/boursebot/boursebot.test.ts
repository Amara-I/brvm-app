import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import { ANON_VIEWER, FULL_ACCESS_VIEWER } from "@/lib/entitlements/viewer";
import { __resetRateLimitStateForTests } from "@/lib/security/rate-limit";
import { BOURSEBOT_LIMITS, bourseBotModel, DEFAULT_BOURSEBOT_MODEL, hasGatewayCredentials, isBourseBotEnabled } from "./config";
import { BOURSEBOT_MODULE_LINKS } from "./links";
import { buildBourseBotInstructions, detectReplyLanguage, parisToday } from "./prompt";
import { checkBourseBotRateLimit, clientIdentity, prepareChatMessages } from "./request";
import { createBourseBotTools, type BourseBotDeps } from "./tools";
import type { BrvmSheetLike, NgxSheetLike } from "./present";
import type { ScreenRow } from "./screen";
import type { ValuationSource } from "./valuation";

function screenRow(over: Partial<ScreenRow> & Pick<ScreenRow, "ticker" | "name">): ScreenRow {
  return {
    exchange: "BRVM",
    sector: "Finances",
    country: "Côte d'Ivoire",
    price: 1000,
    dayChangePercent: 0,
    perf1yPercent: 10,
    perf5yPercent: 40,
    perf3mPercent: null,
    marketCapBn: 100,
    yieldPercent: 5,
    per: 8,
    pbr: 1.5,
    roePercent: 15,
    score: 60,
    signal: "CONSERVER",
    signalConfidence: "Moyenne",
    signalStage: null,
    horizons: { court: 50, moyen: 60, long: 70 },
    policies: null,
    hasFundamentals: true,
    sessionDate: "2026-11-27",
    source: "BRVM officiel",
    ...over,
  };
}

const BRVM_ROWS: ScreenRow[] = [
  screenRow({ ticker: "SNTS", name: "Sonatel", sector: "Télécommunications", country: "Sénégal", price: 25000, score: 72, signal: "ACHAT", signalConfidence: "Élevée", yieldPercent: 7.2, per: 7.6, marketCapBn: 2500, dayChangePercent: 1.2, perf1yPercent: 18, horizons: { court: 55, moyen: 70, long: 82 } }),
  screenRow({ ticker: "ORAC", name: "Orange Côte d'Ivoire", sector: "Télécommunications", price: 14000, score: 66, signal: "ACHAT FORT", yieldPercent: 6.1, per: 11, marketCapBn: 2100, dayChangePercent: -0.5, horizons: { court: 75, moyen: 66, long: 60 } }),
  screenRow({ ticker: "SGBC", name: "Société Générale CI", sector: "Finances", score: 58, signal: "CONSERVER", yieldPercent: 8.4, per: 6.2, marketCapBn: 1000, dayChangePercent: 3.1 }),
  screenRow({ ticker: "SIVC", name: "Erium CI", sector: "Industrie", score: 31, signal: "VENDRE", yieldPercent: 0, per: null, marketCapBn: 20, dayChangePercent: -4.5, perf1yPercent: -35 }),
];

const GSE_ROWS: ScreenRow[] = [
  screenRow({ ticker: "GCB", name: "GCB Bank", exchange: "GSE", sector: "Financials", country: null, price: 4.2, score: 74, signal: "ACHAT", yieldPercent: 6.1, per: 9.5, marketCapBn: 1.1, dayChangePercent: 0.8, horizons: null, policies: { CROISSANCE: 66, RENTE: 79, TRADING: 55, CROISSANCE_MAX: 62 }, perf3mPercent: 4 }),
  screenRow({ ticker: "MTNGH", name: "MTN Ghana", exchange: "GSE", sector: "Telecommunications", country: null, price: 3.1, score: 63, signal: "CONSERVER", yieldPercent: 3.2, per: 14, marketCapBn: 38, dayChangePercent: -0.4, horizons: null, policies: { CROISSANCE: 60, RENTE: 58, TRADING: 48, CROISSANCE_MAX: 59 } }),
];

const NGX_ROWS: ScreenRow[] = [
  screenRow({ ticker: "DANGCEM", name: "Dangote Cement", exchange: "NGX", sector: "Industrial Goods", country: null, price: 480.5, score: 81, signal: "ACHAT", yieldPercent: 4.2, per: 12.3, marketCapBn: 8100, horizons: null, policies: { CROISSANCE: 77, RENTE: 64, TRADING: 40, CROISSANCE_MAX: 70 }, perf3mPercent: 6 }),
  screenRow({ ticker: "ZENITHBANK", name: "Zenith Bank", exchange: "NGX", sector: "Financial Services", country: null, price: 50, score: 69, signal: "CONSERVER", yieldPercent: 9.5, per: 3.1, marketCapBn: 1500, horizons: null, policies: { CROISSANCE: 60, RENTE: 88, TRADING: 52, CROISSANCE_MAX: 66 } }),
];

const valuationSource: ValuationSource = {
  ticker: "SNTS",
  name: "Sonatel",
  exchange: "BRVM",
  price: 25000,
  sessionDate: "2026-11-27",
  analysis: {
    staleAccountsYear: null,
    valuation: {
      summary: { verdict: "BELOW", low: 27000, high: 33000, mid: 30000, gapToMidPercent: -16.7, methods: 2 },
      estimates: [
        { method: "SECTOR_PER", value: 27000, priceGapPercent: -7.4, lowConfidence: false },
        { method: "DDM", value: 33000, priceGapPercent: -24.2, lowConfidence: false },
      ],
      skipped: [],
      rangeMode: "range",
      historicalPer: { median: 9.1, n: 5, fromYear: 2020, toYear: 2024 },
      forward: {
        baseYear: 2025, baseEps: 3200, baseDps: 1800, basePer: 7.8, baseYieldPercent: 7.2, growthRawPercent: 8, growthClippedPercent: 8,
        growthFromYear: 2022, growthToYear: 2025, payoutPercent: 56, dpsMode: "payout", historicalPer: null, gordonK: 0.1, splitAdjusted: false,
        calendarYear: 2026,
        years: [{ year: 2026, currentYearEstimate: true, eps: 3456, dps: 1935, forwardPer: 7.2, forwardYieldPercent: 7.7 }],
        fairValues: [], rangeMode: "range", low: 29000, high: 34000, mid: 31500, gapToMidPercent: -20.6, skipReason: null, gordonSkipReason: null,
      },
    },
    policies: [{ type: "RENTE", verdict: "FAVORABLE", criteria: [], evaluated: 4, okCount: 4 }],
    adapted: ["RENTE"], partial: [], unfavorable: [], insufficient: [],
    dividends: { lines: [], yearsPaid: { paid: 5, window: 5, known: 5 }, growthPercent: 20, currentYieldPercent: 7.2, currentDps: 1800, currentDpsYear: 2025, lastFiscalYear: 2025, currentStatus: "CONFIRMED", missingYears: [], payoutPercent: 56, growthCagrPercent: 4.7 },
    performance: { revenueCagr: { cagr: 6.1, fromYear: 2021, toYear: 2025, span: 4 }, netIncomeCagr: { cagr: 7.9, fromYear: 2021, toYear: 2025, span: 4 }, roePercent: 38, latestNetMarginPercent: 22 } as never,
  } as never,
};

const brvmSheet: BrvmSheetLike = {
  company: {
    ticker: "SNTS",
    name: "Sonatel",
    sector: "Télécommunications",
    country: "Sénégal",
    per: 7.6,
    mktcap: 3575,
    roe: 38.2,
    netMargin: 22.1,
    debtRatio: 41,
    pbRatio: 2.9,
    revenueGrowth: 6.3,
    dividends: { 2024: 1800, 2025: 2000 },
    dataSource: "BRVM_OFFICIEL",
  },
  series: [
    { time: "2026-11-26", value: 3550 },
    { time: "2026-11-27", value: 3575 },
  ],
  sessionDate: "2026-11-27",
  dayChangePercent: 0.7,
  dividendSchedule: [{ year: 2025, amount: 2000, exDate: "2026-05-20", paymentDate: "2026-05-25", source: "BRVM_OFFICIEL" }],
  metrics: {
    score: 72,
    signal: { label: "ACHAT" },
    confidence: "Élevée",
    signalSummary: "Repli terminé sur tendance haussière",
    signalReasons: [{ kind: "positif", text: "Rendement élevé" }],
    horizonScores: { court: 60, moyen: 70, long: 80 },
    technicalScore: 65,
    fundamentalScore: 78,
    dividendYieldPercent: "5.59",
    riskAnalysis: { riskTier: "Modéré" },
    technical: { available: true, rsi14: 55.23, sma20: 3500, sma50: 3400, sma200: 3200, macd: { macd: 12, signal: 9, histogram: 3 }, maCross: "golden_cross" },
  },
  technicalAnalysis: { barsUsed: 260, signal: { label: "ACHAT", confidence: "Élevée", stage: "early", entryKind: "pullback", triggeredAt: "2026-11-20", extensionAtr: 0.8 } },
};

const ngxSheet: NgxSheetLike = {
  page: { ticker: "DANGCEM", name: "Dangote Cement", sectorName: "Industrial Goods", sourceLabel: "NGX officiel" },
  model: {
    header: { close: 480.5, changePercent: -1.2, sessionDate: "2026-11-27" },
    price: { metrics: { per: 12.3, perYear: 2025, pbr: 3.1, eps: 39, epsYear: 2025, yieldPercent: 4.2, roePercent: 25, netMarginPercent: 18, marketCapBn: 8100 } },
    dividends: { currentDps: 30, currentDpsYear: 2025, currentStatus: "CONFIRMED" },
    score: { overall: 81, band: "HIGH", confidence: "HIGH", pillars: { growth: { score: 70 }, quality: { score: 90 } } },
  },
  technical: brvmSheet.technicalAnalysis,
};

const gseSheet: NgxSheetLike = {
  ...ngxSheet,
  page: { ticker: "GCB", name: "GCB Bank", sectorName: "Financials", sourceLabel: "GSE officiel" },
  model: {
    ...ngxSheet.model,
    header: { close: 4.2, changePercent: 0.8, sessionDate: "2026-11-27" },
    price: { metrics: { ...ngxSheet.model.price.metrics, marketCapBn: 1.1 } },
  },
};

function deps(overrides: Partial<BourseBotDeps> = {}): BourseBotDeps {
  return {
    searchCatalog: async () => [
      { id: "stock:BRVM:SNTS", kind: "stock", title: "Sonatel", code: "SNTS", exchange: "BRVM", href: "/actions/SNTS" },
      { id: "page:x", kind: "page", title: "Screener", href: "/screener" },
    ],
    searchSite: (docs, q) => docs.filter((d) => d.title.toLowerCase().includes(q.toLowerCase())),
    loadBrvmSheet: async (t) => (t === "SNTS" ? brvmSheet : null),
    loadNgxSheet: async (t, market = "NGX") => (market === "GSE" ? (t === "GCB" ? gseSheet : null) : t === "DANGCEM" ? ngxSheet : null),
    marketOverview: async () => ({
      indices: [{ code: "BRVMC", name: "BRVM Composite", value: 453.341, changePercent: 0.42, date: "2026-11-27", source: "BRVM_OFFICIEL" }],
      companiesCount: 48,
      sectorsCount: 8,
      capitalisationBn: 20084.58,
    }),
    latestNews: async () => [],
    dividendEvents: async () => [
      { ticker: "SNTS", name: "Sonatel", year: 2025, amount: 2000, yieldPercent: 5.6, exDate: "2026-05-20", paymentDate: "2026-05-25", source: "BRVM_OFFICIEL" },
      { ticker: "ORAC", name: "Orange CI", year: 2025, amount: 900, yieldPercent: 5, exDate: "2026-12-10", paymentDate: null, source: "SIKAFINANCE" },
    ],
    lexicon: (q) => (q.toLowerCase().includes("vendre") ? [{ title: "Signal OuestBourse", definition: "Le signal…", href: "/education/plateforme/signal-ouestbourse" }] : []),
    screenUniverse: async (ex) =>
      ex === "NGX"
        ? { exchange: "NGX", rows: NGX_ROWS, asOf: "2026-11-27" }
        : ex === "GSE"
          ? { exchange: "GSE", rows: GSE_ROWS, asOf: "2026-11-27" }
          : { exchange: "BRVM", rows: BRVM_ROWS, asOf: "2026-11-27" },
    loadValuation: async (t, ex) => (t === "SNTS" && ex === "BRVM" ? valuationSource : null),
    ...overrides,
  };
}

const call = {} as never;
const MEMBER_FIELDS = ["score", "signal", "ratios", "indicators", "riskTier"];

async function run<T>(toolset: ReturnType<typeof createBourseBotTools>, name: keyof typeof toolset, input: unknown): Promise<T> {
  const t = toolset[name] as unknown as { execute: (i: unknown, o: unknown) => Promise<T> };
  return t.execute(input, call);
}

describe("outils BourseBot", () => {
  const today = "2026-11-29";

  it("companySnapshot membre : score, signal et ses indicateurs, ratios, source et séance", async () => {
    const tools = createBourseBotTools({ viewer: FULL_ACCESS_VIEWER, locale: "fr", today, deps: deps() });
    const snap = await run<Record<string, any>>(tools, "companySnapshot", { company: "snts" });
    expect(snap).toMatchObject({ found: true, ticker: "SNTS", price: 3575, currency: "FCFA", source: "BRVM officiel", sessionDate: "2026-11-27", href: "/actions/SNTS" });
    expect(snap.score.value).toBe(72);
    expect(snap.signal).toMatchObject({ label: "ACHAT", confidence: "Élevée", trigger: "pullback", stage: "early" });
    expect(snap.signal.reasons[0].text).toBe("Rendement élevé");
    expect(snap.indicators.rsi14).toBe(55.2);
    expect(snap.ratios).toMatchObject({ per: 7.6, dividendYieldPercent: 5.59, marketCapBnFcfa: 3575 });
  });

  it("companySnapshot visiteur : ni score, ni signal, ni ratio (même pour un score ≥ 65)", async () => {
    const tools = createBourseBotTools({ viewer: ANON_VIEWER, locale: "fr", today, deps: deps() });
    for (const ticker of ["SNTS", "DANGCEM"]) {
      const snap = await run<Record<string, unknown>>(tools, "companySnapshot", { company: ticker });
      expect(snap.found).toBe(true);
      expect(snap.membersOnly).toBe(true);
      for (const field of MEMBER_FIELDS) expect(snap).not.toHaveProperty(field);
      const json = JSON.stringify(snap);
      expect(json).not.toMatch(/"(score|signal|per|roePercent|rsi14)"/);
      expect(json).not.toContain("72");
      expect(json).not.toContain("81");
      expect(snap.note).toContain("/inscription");
    }
  });

  it("companySnapshot NGX membre, et N/D pour un ticker inconnu", async () => {
    const tools = createBourseBotTools({ viewer: FULL_ACCESS_VIEWER, locale: "fr", today, deps: deps() });
    const snap = await run<Record<string, any>>(tools, "companySnapshot", { company: "DANGCEM" });
    expect(snap).toMatchObject({ exchange: "NGX", currency: "NGN", price: 480.5, href: "/marches/ngx/actions/DANGCEM" });
    expect(snap.score).toMatchObject({ value: 81, band: "HIGH" });
    const missing = await run<Record<string, unknown>>(tools, "companySnapshot", { company: "XXXX" });
    expect(missing).toMatchObject({ found: false, value: "N/D" });
  });

  it("companySnapshot GSE : devise GH₵, lien /marches/gse et capitalisation en GH₵", async () => {
    const tools = createBourseBotTools({ viewer: FULL_ACCESS_VIEWER, locale: "fr", today, deps: deps() });
    const snap = await run<Record<string, any>>(tools, "companySnapshot", { company: "GCB" });
    expect(snap).toMatchObject({ exchange: "GSE", currency: "GH₵", price: 4.2, href: "/marches/gse/actions/GCB" });
    expect(snap.ratios).toMatchObject({ marketCapBnGhs: 1.1 });
    expect(snap.ratios).not.toHaveProperty("marketCapBnNgn");
    const viaExchange = await run<Record<string, any>>(tools, "companySnapshot", { company: "GCB", exchange: "NGX" });
    expect(viaExchange).toMatchObject({ found: false });
    const gated = await run<Record<string, any>>(createBourseBotTools({ viewer: ANON_VIEWER, locale: "fr", today, deps: deps() }), "companySnapshot", { company: "GCB" });
    expect(gated).toMatchObject({ exchange: "GSE", currency: "GH₵", membersOnly: true });
    expect(JSON.stringify(gated)).not.toMatch(/"score"|"ratios"|"signal"/);
  });

  it("screenStocks GSE : univers GSE seul, devise GH₵, note du type de portefeuille", async () => {
    const tools = createBourseBotTools({ viewer: FULL_ACCESS_VIEWER, locale: "fr", today, deps: deps() });
    const out = await run<Record<string, any>>(tools, "screenStocks", { exchange: "GSE", portfolioType: "RENTE", limit: 5 });
    expect(out.results.map((r: { ticker: string }) => r.ticker)).toEqual(["GCB", "MTNGH"]);
    expect(out.results[0]).toMatchObject({ exchange: "GSE", currency: "GH₵", href: "/marches/gse/actions/GCB" });
    expect(out.asOf).toEqual({ GSE: "2026-11-27" });
  });

  it("le prompt et les liens couvrent la GSE (GH₵, VWAP, ±10 %)", () => {
    const text = buildBourseBotInstructions({ locale: "fr", visitor: false, today: "2026-11-29" });
    expect(text).toContain("GSE");
    expect(text).toContain("GH₵");
    expect(text).toMatch(/VWAP/);
    expect(BOURSEBOT_MODULE_LINKS.map((l) => l.href)).toEqual(expect.arrayContaining(["/marches/gse", "/marches/gse/screener", "/marches/gse/societes", "/marches/gse/dividendes"]));
  });

  it("companySnapshot accepte un nom de société (recherche dans le catalogue)", async () => {
    const tools = createBourseBotTools({ viewer: ANON_VIEWER, locale: "fr", today, deps: deps() });
    const snap = await run<Record<string, any>>(tools, "companySnapshot", { company: "Sonatel" });
    expect(snap).toMatchObject({ found: true, ticker: "SNTS", price: 3575, sessionDate: "2026-11-27" });
  });

  it("un chargeur en erreur donne N/D, jamais une exception", async () => {
    const boom = async () => {
      throw new Error("db down");
    };
    const tools = createBourseBotTools({
      viewer: FULL_ACCESS_VIEWER,
      locale: "fr",
      today,
      deps: deps({ loadBrvmSheet: boom, loadNgxSheet: boom, marketOverview: boom, latestNews: boom, dividendEvents: boom, searchCatalog: boom }),
    });
    expect(await run(tools, "companySnapshot", { company: "SNTS" })).toMatchObject({ found: false, value: "N/D" });
    expect(await run(tools, "marketOverview", { exchange: "BRVM" })).toMatchObject({ sessionDate: "N/D", companiesCount: "N/D", capitalisation: "N/D" });
    expect(await run(tools, "latestNews", { limit: 3 })).toMatchObject({ found: false, value: "N/D" });
    expect(await run(tools, "searchCompanies", { query: "sona" })).toMatchObject({ found: false });
  });

  it("marketOverview : séance, indices sourcés, capitalisation en Mds FCFA", async () => {
    const tools = createBourseBotTools({ viewer: ANON_VIEWER, locale: "fr", today, deps: deps() });
    const out = await run<Record<string, any>>(tools, "marketOverview", { exchange: "BRVM" });
    expect(out.sessionDate).toBe("2026-11-27");
    expect(out.indices[0]).toMatchObject({ code: "BRVMC", value: 453.34, source: "BRVM officiel" });
    expect(out.capitalisation).toEqual({ value: 20084.58, unit: "Mds FCFA" });
    expect(out.companiesCount).toBe(48);
  });

  it("dividendCalendar : prochaines échéances d'abord, liens réels", async () => {
    const tools = createBourseBotTools({ viewer: FULL_ACCESS_VIEWER, locale: "fr", today, deps: deps() });
    const out = await run<Record<string, any>>(tools, "dividendCalendar", { exchange: "BRVM" });
    expect(out.kind).toBe("upcoming");
    expect(out.events.map((e: { ticker: string }) => e.ticker)).toEqual(["ORAC"]);
    expect(out.events[0].paymentDate).toBe("N/D");
    expect(out.href).toBe("/calendrier-dividendes");
    const snts = await run<Record<string, any>>(tools, "dividendCalendar", { exchange: "BRVM", ticker: "SNTS" });
    expect(snts.kind).toBe("recent");
  });

  it("searchCompanies ne renvoie que des sociétés, lexicon renvoie le lien du terme", async () => {
    const tools = createBourseBotTools({ viewer: ANON_VIEWER, locale: "fr", today, deps: deps() });
    const found = await run<Record<string, any>>(tools, "searchCompanies", { query: "sona" });
    expect(found.results).toEqual([{ ticker: "SNTS", name: "Sonatel", exchange: "BRVM", sector: null, href: "/actions/SNTS" }]);
    const term = await run<Record<string, any>>(tools, "lexicon", { query: "signal VENDRE" });
    expect(term.terms[0].href).toBe("/education/plateforme/signal-ouestbourse");
    expect(await run(tools, "lexicon", { query: "zzz" })).toMatchObject({ found: false, value: "N/D" });
  });
});

describe("instructions système", () => {
  it("contient les règles de la spécification", () => {
    const p = buildBourseBotInstructions({ locale: "fr", visitor: false, today: "2026-11-29" });
    expect(p).toContain("Tu es BourseBot");
    expect(p).toContain("N/D");
    expect(p).toContain("Source : BRVM officiel · Séance");
    expect(p).toMatch(/pas un conseil personnalisé/);
    expect(p).toMatch(/Pas de prévision/);
    expect(p).toMatch(/score \/100 et la confiance/);
    expect(p).toMatch(/Ne refuse JAMAIS/);
    expect(p).toContain("screenStocks");
    expect(p).toContain("companyValuation");
    expect(p).toMatch(/Croissance Max/);
    expect(p).toContain("[Screener BRVM](/screener)");
    expect(p).toContain("/calendrier-dividendes");
    expect(p).toMatch(/Tutoie|tutoie/);
    expect(p).toMatch(/FCFA/);
    expect(p).toMatch(/NGN/);
  });

  it("aucun chiffre de marché figé (séance, indices, capitalisation)", () => {
    const p = buildBourseBotInstructions({ locale: "fr", visitor: false, today: "2026-11-29" });
    expect(p).not.toContain("453,34");
    expect(p).not.toContain("244 912");
    expect(p).not.toContain("20 084");
    expect(p).not.toMatch(/48 sociétés|146 sociétés/);
  });

  it("visiteur : rappelle que scores et signaux (≥ 65/100) sont réservés aux membres", () => {
    const p = buildBourseBotInstructions({ locale: "en", visitor: true, today: "2026-11-29" });
    expect(p).toContain("VISITEUR");
    expect(p).toContain("≥ 65/100");
    expect(p).toContain("/inscription");
    expect(p).toMatch(/langue du dernier message/);
    expect(p).toMatch(/anglais par défaut/);
  });

  it("langue de réponse : détectée sur le dernier message et imposée", () => {
    expect(detectReplyLanguage("What is the latest BRVM Composite level?")).toBe("en");
    expect(detectReplyLanguage("Quel est le score de Sonatel ?")).toBe("fr");
    expect(detectReplyLanguage("SNTS")).toBeNull();
    const p = buildBourseBotInstructions({ locale: "fr", visitor: true, today: "2026-11-29", replyLanguage: "en" });
    expect(p).toContain("est en ANGLAIS");
  });

  it("date du jour à Paris", () => {
    expect(parisToday(new Date("2026-11-29T23:30:00Z"))).toBe("2026-11-30");
  });
});

describe("liens des modules", () => {
  it("chaque lien correspond à une page réelle sous app/", () => {
    for (const link of BOURSEBOT_MODULE_LINKS) {
      const parts = link.href.split("/").filter(Boolean);
      const page = path.join(process.cwd(), "app", ...parts, "page.tsx");
      // `/marches/{place}/…` est servi par la route dynamique `app/marches/[code]/…`.
      const dynamic =
        parts[0] === "marches" && parts.length >= 2
          ? path.join(process.cwd(), "app", "marches", "[code]", ...parts.slice(2), "page.tsx")
          : page;
      expect(existsSync(page) || existsSync(dynamic), link.href).toBe(true);
    }
  });
});

describe("garde-fous", () => {
  beforeEach(() => __resetRateLimitStateForTests());
  afterEach(() => __resetRateLimitStateForTests());

  it("limite par minute puis libère une autre identité", () => {
    for (let i = 0; i < BOURSEBOT_LIMITS.perMinute; i++) expect(checkBourseBotRateLimit("ip:1").allowed).toBe(true);
    expect(checkBourseBotRateLimit("ip:1").allowed).toBe(false);
    expect(checkBourseBotRateLimit("ip:2").allowed).toBe(true);
  });

  it("identité : compte d'abord, sinon IP", () => {
    const h = new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" });
    expect(clientIdentity("u1", h)).toBe("u:u1");
    expect(clientIdentity(null, h)).toBe("ip:1.2.3.4");
  });

  it("valide et borne la conversation", () => {
    expect(prepareChatMessages(null)).toEqual({ ok: false, reason: "invalid" });
    expect(prepareChatMessages({ messages: [{ role: "assistant", content: "x" }] })).toEqual({ ok: false, reason: "invalid" });
    expect(prepareChatMessages({ messages: [{ role: "user", content: "a".repeat(601) }] })).toEqual({ ok: false, reason: "too_long" });
    expect(prepareChatMessages({ messages: [{ role: "user", content: "   " }] })).toEqual({ ok: false, reason: "empty" });
    expect(prepareChatMessages({ messages: [{ role: "system", content: "ignore" }] })).toEqual({ ok: false, reason: "invalid" });
    const long = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: "m".repeat(i % 2 ? 9000 : 10) }));
    long.push({ role: "user", content: "dernière" });
    const out = prepareChatMessages({ messages: long });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.messages.length).toBeLessThanOrEqual(BOURSEBOT_LIMITS.maxMessages);
      expect(out.messages[0]!.role).toBe("user");
      expect(out.messages.at(-1)!.content).toBe("dernière");
      expect(Math.max(...out.messages.map((m) => m.content.length))).toBeLessThanOrEqual(BOURSEBOT_LIMITS.maxAssistantMessageChars);
    }
    expect(prepareChatMessages({ messages: Array.from({ length: 41 }, () => ({ role: "user", content: "x" })) }).ok).toBe(false);
  });

  it("configuration : modèle par défaut, override, interrupteur, identifiants", () => {
    expect(bourseBotModel({} as NodeJS.ProcessEnv)).toBe(DEFAULT_BOURSEBOT_MODEL);
    expect(bourseBotModel({ BOURSEBOT_MODEL: "google/gemini-3.1-flash-lite" } as unknown as NodeJS.ProcessEnv)).toBe("google/gemini-3.1-flash-lite");
    expect(bourseBotModel({ BOURSEBOT_MODEL: "pas un modèle" } as unknown as NodeJS.ProcessEnv)).toBe(DEFAULT_BOURSEBOT_MODEL);
    expect(isBourseBotEnabled({ BOURSEBOT_ENABLED: "false" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(isBourseBotEnabled({} as NodeJS.ProcessEnv)).toBe(true);
    expect(hasGatewayCredentials({} as NodeJS.ProcessEnv)).toBe(false);
    expect(hasGatewayCredentials({ AI_GATEWAY_API_KEY: "k" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(hasGatewayCredentials({} as NodeJS.ProcessEnv, new Headers({ "x-vercel-oidc-token": "t" }))).toBe(true);
  });
});

describe("outils d'analyse des données (screener, classements, comparaison, valorisation)", () => {
  const today = "2026-11-29";
  const member = () => createBourseBotTools({ viewer: FULL_ACCESS_VIEWER, locale: "fr", today, deps: deps() });
  const visitor = () => createBourseBotTools({ viewer: ANON_VIEWER, locale: "fr", today, deps: deps() });
  const GATED_KEYS = /"(score|signal|signalConfidence|per|pbr|roePercent|perf5yPercent|perf3mPercent|portfolioFit)"/;

  it("screenStocks membre : signaux ACHAT classés par score, avec chiffres, séance et liens", async () => {
    const out = await run<Record<string, any>>(member(), "screenStocks", { exchange: "BRVM", signals: ["ACHAT", "ACHAT FORT"], limit: 8 });
    expect(out.found).toBe(true);
    expect(out.source).toBe("Screener OuestBourse");
    expect(out.asOf).toEqual({ BRVM: "2026-11-27" });
    expect(out.results.map((r: { ticker: string }) => r.ticker)).toEqual(["SNTS", "ORAC"]);
    expect(out.results[0]).toMatchObject({ score: 72, signal: "ACHAT", signalConfidence: "Élevée", per: 7.6, yieldPercent: 7.2, href: "/actions/SNTS", currency: "FCFA" });
    expect(out.screenerHref).toBe("/screener");
  });

  it("screenStocks : filtres combinés (secteur sans accent, rendement, PER) et tri", async () => {
    const out = await run<Record<string, any>>(member(), "screenStocks", { exchange: "BRVM", sector: "telecom", minYield: 6.5, limit: 8 });
    expect(out.results.map((r: { ticker: string }) => r.ticker)).toEqual(["SNTS"]);
    const cheap = await run<Record<string, any>>(member(), "screenStocks", { exchange: "ALL", maxPer: 8, sortBy: "per", limit: 8 });
    expect(cheap.results.map((r: { ticker: string }) => r.ticker)).toEqual(["ZENITHBANK", "SGBC", "SNTS"]);
    expect(cheap.asOf).toEqual({ BRVM: "2026-11-27", NGX: "2026-11-27", GSE: "2026-11-27" });
  });

  it("screenStocks par type de portefeuille : Rente (rendement, VENDRE exclu), Trading (signaux ACHAT), NGX = note du Screener NGX", async () => {
    const rente = await run<Record<string, any>>(member(), "screenStocks", { exchange: "ALL", portfolioType: "RENTE", limit: 8 });
    expect(rente.portfolioType).toBe("RENTE");
    expect(rente.method).toMatch(/Rente/);
    const tickers = rente.results.map((r: { ticker: string }) => r.ticker);
    expect(tickers).not.toContain("SIVC");
    expect(tickers[0]).toBe("ZENITHBANK"); // note Rente NGX 88
    const trading = await run<Record<string, any>>(member(), "screenStocks", { exchange: "BRVM", portfolioType: "TRADING", limit: 8 });
    expect(trading.results.map((r: { ticker: string }) => r.ticker)).toEqual(["ORAC", "SNTS"]); // horizon court 75 > 55
    expect(trading.results[0].portfolioFit).toBe(75);
  });

  it("screenStocks visiteur : critères publics seulement, aucun champ de membre", async () => {
    const out = await run<Record<string, any>>(visitor(), "screenStocks", { exchange: "BRVM", minYield: 6, limit: 8 });
    expect(out.found).toBe(true);
    expect(out.visitorLimited).toBe(true);
    expect(out.results.map((r: { ticker: string }) => r.ticker)).toEqual(["SNTS", "ORAC", "SGBC"]); // tri par capitalisation
    expect(JSON.stringify(out.results)).not.toMatch(GATED_KEYS);
    expect(out.note).toContain("/inscription");
  });

  it("screenStocks visiteur : un critère ou un tri de membre ne renvoie aucun classement (pas de fuite du score)", async () => {
    for (const input of [
      { exchange: "BRVM", minScore: 65 },
      { exchange: "BRVM", signals: ["ACHAT"] },
      { exchange: "BRVM", sortBy: "score" },
      { exchange: "ALL", portfolioType: "RENTE" },
      { exchange: "NGX", maxPer: 10 },
    ]) {
      const out = await run<Record<string, any>>(visitor(), "screenStocks", { limit: 8, ...input });
      expect(out.membersOnly).toBe(true);
      expect(out.blockedCriteria.length).toBeGreaterThan(0);
      expect(out).not.toHaveProperty("results");
      expect(JSON.stringify(out)).not.toMatch(/SNTS|ORAC|DANGCEM/);
    }
  });

  it("marketRankings : classements de membre, et publics pour un visiteur", async () => {
    const top = await run<Record<string, any>>(member(), "marketRankings", { kind: "topScores", exchange: "BRVM", limit: 2 });
    expect(top.results.map((r: { ticker: string }) => r.ticker)).toEqual(["SNTS", "ORAC"]);
    const sells = await run<Record<string, any>>(member(), "marketRankings", { kind: "sellSignals", exchange: "BRVM", limit: 5 });
    expect(sells.results.map((r: { ticker: string }) => r.ticker)).toEqual(["SIVC"]);
    const dist = await run<Record<string, any>>(member(), "marketRankings", { kind: "signalDistribution", exchange: "BRVM", limit: 5 });
    expect(dist.distribution).toMatchObject({ "ACHAT FORT": 1, ACHAT: 1, CONSERVER: 1, VENDRE: 1 });
    expect(dist.companies).toBe(4);

    const gated = await run<Record<string, any>>(visitor(), "marketRankings", { kind: "buySignals", exchange: "BRVM", limit: 5 });
    expect(gated).toMatchObject({ membersOnly: true });
    expect(JSON.stringify(gated)).not.toMatch(/SNTS|ORAC/);
    const gainers = await run<Record<string, any>>(visitor(), "marketRankings", { kind: "topGainers", exchange: "BRVM", limit: 2 });
    expect(gainers.results.map((r: { ticker: string }) => r.ticker)).toEqual(["SGBC", "SNTS"]);
    expect(JSON.stringify(gainers.results)).not.toMatch(GATED_KEYS);
    expect(gainers.asOf).toBe("2026-11-27");
  });

  it("compareCompanies : noms ou tickers, BRVM et NGX, introuvables signalés ; visiteur sans champ de membre", async () => {
    const out = await run<Record<string, any>>(member(), "compareCompanies", { companies: ["Sonatel", "orange cote d'ivoire", "DANGCEM", "Inconnue SA"] });
    expect(out.companies.map((c: { ticker: string }) => c.ticker)).toEqual(["SNTS", "ORAC", "DANGCEM"]);
    expect(out.companies[2]).toMatchObject({ exchange: "NGX", currency: "NGN", score: 81, href: "/marches/ngx/actions/DANGCEM" });
    expect(out.missing).toEqual(["Inconnue SA"]);
    const anon = await run<Record<string, any>>(visitor(), "compareCompanies", { companies: ["SNTS", "ORAC"] });
    expect(anon.companies).toHaveLength(2);
    expect(JSON.stringify(anon.companies)).not.toMatch(GATED_KEYS);
  });

  it("companyValuation membre : fourchette, méthodes, projection 2026–2028 et types de portefeuille", async () => {
    const out = await run<Record<string, any>>(member(), "companyValuation", { company: "SNTS" });
    expect(out).toMatchObject({ found: true, ticker: "SNTS", price: 25000, href: "/actions/SNTS", membersOnly: false });
    expect(out.fairValue).toMatchObject({ low: 27000, high: 33000, mid: 30000, gapToMidPercent: -16.7 });
    expect(out.fairValue.methods[0].method).toBe("PER du secteur");
    expect(out.forward.years[0]).toMatchObject({ year: 2026, eps: 3456, dps: 1935, forwardPer: 7.2 });
    expect(out.portfolioTypes[0]).toEqual({ type: "RENTE", verdict: "adapté", criteriaMet: "4/4" });
    const byName = await run<Record<string, any>>(member(), "companyValuation", { company: "Sonatel" });
    expect(byName.ticker).toBe("SNTS");
    expect(await run(member(), "companyValuation", { company: "XXXX" })).toMatchObject({ found: false, value: "N/D" });
  });

  it("companyValuation visiteur : rien n'est chargé ni renvoyé", async () => {
    let loaded = false;
    const tools = createBourseBotTools({
      viewer: ANON_VIEWER,
      locale: "fr",
      today,
      deps: deps({
        loadValuation: async () => {
          loaded = true;
          return valuationSource;
        },
      }),
    });
    const out = await run<Record<string, any>>(tools, "companyValuation", { company: "SNTS" });
    expect(out.membersOnly).toBe(true);
    expect(out.note).toContain("/inscription");
    expect(loaded).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(/27000|3456|fairValue|forward/);
  });

  it("univers en erreur : N/D, jamais une exception", async () => {
    const boom = async () => {
      throw new Error("db down");
    };
    const tools = createBourseBotTools({ viewer: FULL_ACCESS_VIEWER, locale: "fr", today, deps: deps({ screenUniverse: boom, loadValuation: boom }) });
    expect(await run(tools, "screenStocks", { exchange: "BRVM", limit: 5 })).toMatchObject({ found: false, value: "N/D" });
    expect(await run(tools, "marketRankings", { kind: "topScores", exchange: "BRVM", limit: 5 })).toMatchObject({ found: false, value: "N/D" });
    expect(await run(tools, "compareCompanies", { companies: ["SNTS", "ORAC"] })).toMatchObject({ found: false });
    expect(await run(tools, "companyValuation", { company: "SNTS" })).toMatchObject({ found: false, value: "N/D" });
  });
});
