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

function deps(overrides: Partial<BourseBotDeps> = {}): BourseBotDeps {
  return {
    searchCatalog: async () => [
      { id: "stock:BRVM:SNTS", kind: "stock", title: "Sonatel", code: "SNTS", exchange: "BRVM", href: "/actions/SNTS" },
      { id: "page:x", kind: "page", title: "Screener", href: "/screener" },
    ],
    searchSite: (docs, q) => docs.filter((d) => d.title.toLowerCase().includes(q.toLowerCase())),
    loadBrvmSheet: async (t) => (t === "SNTS" ? brvmSheet : null),
    loadNgxSheet: async (t) => (t === "DANGCEM" ? ngxSheet : null),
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
    expect(p).toMatch(/conseil d'investissement personnalisé/);
    expect(p).toMatch(/Pas de prévision/);
    expect(p).toMatch(/indicateurs qui le sous-tendent/);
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
      const page = path.join(process.cwd(), "app", ...link.href.split("/").filter(Boolean), "page.tsx");
      expect(existsSync(page), link.href).toBe(true);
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
