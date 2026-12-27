// Registre des places (phase 0.1 du plan GSE).
//
// Une seule définition par place : identité, devise, fuseau, horaires de
// séance, collier de prix, routes, indices, fonctionnalités et sources de
// données. Le reste du code lit ce registre au lieu d'énumérer « BRVM | NGX ».
//
// Règles :
// - Données pures, sans import serveur : utilisable côté client.
// - `live: true` = branchée sur la base (enum Prisma `ExchangeCode`) et visible.
//   Le type `LiveMarketCode` est dérivé de ce drapeau ; un contrôle de type
//   garantit qu'il reste inclus dans `ExchangeCode`.
// - `DbMarketCode` = valeurs de l'enum en base (0.2 : BRVM, NGX, GSE). Une
//   valeur lue en base n'est exposable qu'après `isLiveMarketCode`.
// - La GSE est `live: true` / `routable: true` depuis la phase 2.1 (pages,
//   menus, API). Elle figure dans l'enum `exchange_code` depuis la 0.2.

import type { DataSource, ExchangeCode } from "@prisma/client";

/** Toutes les places connues du registre (live ou en préparation). */
export type MarketCode = "BRVM" | "NGX" | "GSE";

/** Devises des places du registre. */
export type MarketCurrencyCode = "XOF" | "NGN" | "GHS";

export interface MarketCurrency {
  /** Code ISO 4217. */
  readonly code: MarketCurrencyCode;
  /** Libellé court affiché (« FCFA », « NGN », « GH₵ »). */
  readonly label: string;
  /** Symbole compact (« FCFA », « ₦ », « GH₵ »). */
  readonly symbol: string;
  /** Décimales usuelles d'un cours. */
  readonly priceDecimals: number;
  /**
   * Conversion indicative en FCFA. `peg` = parité fixe (XOF : 655,957 / EUR) ;
   * `eurCross` = via un taux EUR→devise (table `fx_rates`, open.er-api).
   */
  readonly fcfaConversion: "identity" | "eurCross";
}

/** Séance continue, en minutes depuis minuit UTC (lun–ven). */
export interface MarketSession {
  readonly preOpenUtcMin: number | null;
  readonly openUtcMin: number;
  readonly closeUtcMin: number;
}

export interface MarketPriceCollar {
  /** Variation maximale d'une séance (%), par défaut. */
  readonly percent: number;
  /** Variable d'environnement qui peut surcharger le pourcentage. */
  readonly envVar: string;
  /**
   * Plancher absolu (devise de la place) sous un seuil de cours. GSE : ±0,01 GH₵
   * quand le cours est < 0,10 GH₵. Appliqué par `collarConfigForExchange` depuis la 1.2.
   */
  readonly absoluteFloor?: { readonly belowPrice: number; readonly maxMove: number };
}

export interface MarketRoutes {
  /** Segment d'URL de la place (`/marches/{slug}`). */
  readonly slug: string;
  readonly overview: string;
  readonly indices: string;
  readonly screener: string;
  readonly listedCompanies: string;
  readonly dividends: string;
  /** Préfixe des fiches société (`{sheetPrefix}/{ticker}`). */
  readonly sheetPrefix: string;
}

export interface MarketIndices {
  /** Code de l'indice phare en base (`market_indices.code`). */
  readonly headlineCode: string;
  readonly headlineLabel: string;
  /**
   * Séries rangées dans `market_indices` qui ne sont pas des indices (GSE_MCAP =
   * capitalisation en GH₵ M) : jamais listées ni proposées comme indice.
   */
  readonly auxiliaryCodes?: readonly string[];
  /** Série officielle de capitalisation totale, en millions de la devise (GSE_MCAP). */
  readonly marketCapCode?: string;
}

/** Fonctionnalités ouvertes sur la place (pilotent menus, APIs, BourseBot). */
export interface MarketFeatures {
  readonly overview: boolean;
  readonly indices: boolean;
  /** Composition officielle des indices stockée en base. */
  readonly indexComposition: boolean;
  readonly screener: boolean;
  readonly listedCompanies: boolean;
  readonly dividends: boolean;
  readonly companySheet: boolean;
  readonly scores: boolean;
  readonly signals: boolean;
  readonly valuation: boolean;
  readonly charts: boolean;
  readonly portfolio: boolean;
  readonly watchlist: boolean;
  readonly alerts: boolean;
  readonly boursebot: boolean;
  readonly intradayQuotes: boolean;
  readonly news: boolean;
  readonly documents: boolean;
  readonly events: boolean;
  readonly excelExport: boolean;
  readonly simulation: boolean;
}

export interface MarketDataSources {
  /** Source officielle : valeur de l'enum Prisma `DataSource` (GSE_OFFICIEL existe depuis la 0.2). */
  readonly official: DataSource;
  /** Hôtes de documents considérés comme fiables (agent finance). */
  readonly documentHosts: readonly string[];
  /** Délai de politesse minimal entre deux requêtes (s). */
  readonly crawlDelaySeconds: number;
}

/**
 * Veille de la liste officielle d'une place (ajout t435u) : création de la
 * fiche de base d'un nouveau titre, alerte sur titre disparu (radiation /
 * suspension) et changement de symbole. Exécution : `lib/ingestion/listings/*`.
 */
export interface MarketListingWatch {
  /** Crée la fiche de base d'un titre apparu dans la liste officielle. Surcharge : `LISTING_AUTO_CREATE_{CODE}`. */
  readonly autoCreate: boolean;
  /** Créations maximales par run ; au-delà, alerte seule (format de source probablement cassé). */
  readonly maxAutoCreatePerRun: number;
  /** Séances d'absence consécutives avant l'alerte « radiation probable ». */
  readonly delistAlertSessions: number;
  /**
   * Taille minimale de la liste lue, rapportée aux titres actifs en base, pour
   * juger des absences (une liste tronquée ne doit pas « radier » la cote).
   */
  readonly minCoverageRatio: number;
  /** Page publique de référence (affichée dans les alertes). */
  readonly officialListUrl: string;
}

export interface MarketDefinition {
  readonly code: MarketCode;
  /** Libellé court (« BRVM », « NGX », « GSE »). */
  readonly label: string;
  readonly name: string;
  /** Codes pays ISO 3166-1 alpha-2 des sociétés domestiques. */
  readonly countries: readonly string[];
  readonly region: string;
  /** Drapeau affiché dans les sélecteurs (vide pour une place multi-pays). */
  readonly flag: string;
  readonly currency: MarketCurrency;
  /** Fuseau IANA de la place. */
  readonly timezone: string;
  readonly session: MarketSession;
  readonly settlement: string;
  readonly priceCollar: MarketPriceCollar;
  readonly routes: MarketRoutes;
  readonly indices: MarketIndices;
  readonly features: MarketFeatures;
  readonly dataSources: MarketDataSources;
  readonly listingWatch: MarketListingWatch;
  /** Branchée sur la base et visible. */
  readonly live: boolean;
  /** Pages `/marches/{slug}` servies. */
  readonly routable: boolean;
  /** Place historique (URLs plates `/marche`, `/actions`…). Une seule. */
  readonly primary: boolean;
}

/**
 * Points d'entrée de données d'une place, implémentés par les connecteurs
 * (phases 1.x). Interfaces seulement : le registre n'importe aucun code serveur.
 */
export interface MarketDailyQuote {
  readonly ticker: string;
  readonly date: string;
  readonly close: number;
  readonly open?: number | null;
  readonly high?: number | null;
  readonly low?: number | null;
  readonly volume?: number | null;
  readonly changePercent?: number | null;
}

export interface MarketIndexLevel {
  readonly code: string;
  readonly date: string;
  readonly value: number;
  readonly changePercent?: number | null;
}

export interface MarketDocumentRef {
  readonly ticker: string | null;
  readonly title: string;
  readonly url: string;
  readonly publishedAt: string | null;
}

export interface MarketDataHooks {
  readonly market: MarketCode;
  /** Clôtures officielles d'une séance (fin de journée). */
  fetchDailyQuotes(date?: string): Promise<MarketDailyQuote[]>;
  /** Derniers cours en séance (si la source le permet). */
  fetchIntradayQuotes?(): Promise<MarketDailyQuote[]>;
  /** Historique d'un titre sur une fenêtre. */
  fetchHistory?(ticker: string, from: string, to: string): Promise<MarketDailyQuote[]>;
  fetchIndexLevels?(date?: string): Promise<MarketIndexLevel[]>;
  fetchDocuments?(ticker?: string): Promise<MarketDocumentRef[]>;
}

const ALL_FEATURES_OFF: MarketFeatures = {
  overview: false,
  indices: false,
  indexComposition: false,
  screener: false,
  listedCompanies: false,
  dividends: false,
  companySheet: false,
  scores: false,
  signals: false,
  valuation: false,
  charts: false,
  portfolio: false,
  watchlist: false,
  alerts: false,
  boursebot: false,
  intradayQuotes: false,
  news: false,
  documents: false,
  events: false,
  excelExport: false,
  simulation: false,
};

const hm = (h: number, m = 0) => h * 60 + m;

export const MARKET_REGISTRY = {
  BRVM: {
    code: "BRVM",
    label: "BRVM",
    name: "Bourse Régionale des Valeurs Mobilières",
    countries: ["BJ", "BF", "CI", "GW", "ML", "NE", "SN", "TG"],
    region: "UEMOA (Afrique de l'Ouest)",
    flag: "",
    currency: { code: "XOF", label: "FCFA", symbol: "FCFA", priceDecimals: 0, fcfaConversion: "identity" },
    timezone: "Africa/Abidjan",
    // Abidjan = UTC : séance 09:00–15:30.
    session: { preOpenUtcMin: null, openUtcMin: hm(9), closeUtcMin: hm(15, 30) },
    settlement: "T+3",
    priceCollar: { percent: 7.5, envVar: "BRVM_PRICE_COLLAR_PERCENT" },
    routes: {
      slug: "brvm",
      overview: "/marche",
      indices: "/indices",
      screener: "/screener",
      listedCompanies: "/societes-cotees",
      dividends: "/calendrier-dividendes",
      sheetPrefix: "/actions",
    },
    indices: { headlineCode: "BRVM_COMPOSITE", headlineLabel: "BRVM Composite" },
    features: {
      ...ALL_FEATURES_OFF,
      overview: true,
      indices: true,
      indexComposition: true,
      screener: true,
      listedCompanies: true,
      dividends: true,
      companySheet: true,
      scores: true,
      signals: true,
      valuation: true,
      charts: true,
      portfolio: true,
      watchlist: true,
      alerts: true,
      boursebot: true,
      intradayQuotes: true,
      news: true,
      documents: true,
      events: true,
      excelExport: true,
      simulation: true,
    },
    dataSources: { official: "BRVM_OFFICIEL", documentHosts: ["www.brvm.org", "brvm.org"], crawlDelaySeconds: 10 },
    listingWatch: {
      autoCreate: true,
      maxAutoCreatePerRun: 3,
      delistAlertSessions: 5,
      minCoverageRatio: 0.8,
      officialListUrl: "https://www.brvm.org/fr/cours-actions/0",
    },
    live: true,
    routable: true,
    primary: true,
  },
  NGX: {
    code: "NGX",
    label: "NGX",
    name: "Nigerian Exchange",
    countries: ["NG"],
    region: "Nigeria",
    flag: "🇳🇬",
    currency: { code: "NGN", label: "NGN", symbol: "₦", priceDecimals: 2, fcfaConversion: "eurCross" },
    timezone: "Africa/Lagos",
    // 09:30–14:30 heure de Lagos (UTC+1) = 08:30–13:30 UTC.
    session: { preOpenUtcMin: null, openUtcMin: hm(8, 30), closeUtcMin: hm(13, 30) },
    settlement: "T+2",
    priceCollar: { percent: 10, envVar: "NGX_PRICE_COLLAR_PERCENT" },
    routes: {
      slug: "ngx",
      overview: "/marches/ngx",
      indices: "/marches/ngx/indices",
      screener: "/marches/ngx/screener",
      listedCompanies: "/marches/ngx/societes",
      dividends: "/marches/ngx/dividendes",
      sheetPrefix: "/marches/ngx/actions",
    },
    indices: { headlineCode: "NGX_ASI", headlineLabel: "NGX All-Share" },
    features: {
      ...ALL_FEATURES_OFF,
      overview: true,
      indices: true,
      screener: true,
      listedCompanies: true,
      dividends: true,
      companySheet: true,
      scores: true,
      signals: true,
      valuation: true,
      charts: true,
      portfolio: true,
      watchlist: true,
      alerts: true,
      boursebot: true,
      intradayQuotes: true,
      news: true,
      documents: true,
      excelExport: true,
      simulation: true,
    },
    dataSources: { official: "NGX_OFFICIEL", documentHosts: ["doclib.ngxgroup.com", "www.mtn.ng"], crawlDelaySeconds: 3 },
    // NGX créait déjà ses fiches (run-ngx-ingest) : plafond large, comportement inchangé.
    listingWatch: {
      autoCreate: true,
      maxAutoCreatePerRun: 400,
      delistAlertSessions: 5,
      minCoverageRatio: 0.8,
      officialListUrl: "https://ngxgroup.com/exchange/data/equities-price-list/",
    },
    live: true,
    routable: true,
    primary: false,
  },
  GSE: {
    code: "GSE",
    label: "GSE",
    name: "Ghana Stock Exchange",
    countries: ["GH"],
    region: "Ghana",
    flag: "🇬🇭",
    currency: { code: "GHS", label: "GH₵", symbol: "GH₵", priceDecimals: 2, fcfaConversion: "eurCross" },
    timezone: "Africa/Accra",
    // Accra = UTC, pas d'heure d'été : pré-ouverture 09:30, séance 10:00–15:00.
    session: { preOpenUtcMin: hm(9, 30), openUtcMin: hm(10), closeUtcMin: hm(15) },
    settlement: "T+3",
    priceCollar: {
      percent: 10,
      envVar: "GSE_PRICE_COLLAR_PERCENT",
      absoluteFloor: { belowPrice: 0.1, maxMove: 0.01 },
    },
    routes: {
      slug: "gse",
      overview: "/marches/gse",
      indices: "/marches/gse/indices",
      screener: "/marches/gse/screener",
      listedCompanies: "/marches/gse/societes",
      dividends: "/marches/gse/dividendes",
      sheetPrefix: "/marches/gse/actions",
    },
    indices: { headlineCode: "GSE_CI", headlineLabel: "GSE Composite", auxiliaryCodes: ["GSE_MCAP"], marketCapCode: "GSE_MCAP" },
    // Phase 2.1 : mêmes écrans que la NGX (vue d'ensemble, indices, screener,
    // sociétés, dividendes, fiche à 5 onglets, graphes). Phase 5.1 : portefeuille
    // (GH₵), alertes, export Excel. Phase 5.2 : BourseBot (GH₵), éducation.
    features: {
      ...ALL_FEATURES_OFF,
      overview: true,
      indices: true,
      screener: true,
      listedCompanies: true,
      dividends: true,
      companySheet: true,
      scores: true,
      signals: true,
      valuation: true,
      charts: true,
      portfolio: true,
      watchlist: true,
      alerts: true,
      boursebot: true,
      news: true,
      documents: true,
      excelExport: true,
      simulation: true,
    },
    dataSources: { official: "GSE_OFFICIEL", documentHosts: ["gse.com.gh", "www.gse.com.gh"], crawlDelaySeconds: 2 },
    listingWatch: {
      autoCreate: true,
      maxAutoCreatePerRun: 10,
      delistAlertSessions: 5,
      minCoverageRatio: 0.8,
      officialListUrl: "https://gse.com.gh/listed-companies/",
    },
    live: true,
    routable: true,
    primary: false,
  },
} as const satisfies { readonly [K in MarketCode]: MarketDefinition & { readonly code: K } };

type Registry = typeof MARKET_REGISTRY;

/** Places branchées sur la base, dérivées du drapeau `live` du registre. */
export type LiveMarketCode = {
  [K in keyof Registry]: Registry[K]["live"] extends true ? K : never;
}[keyof Registry];

// Garde-fou : une place live doit exister dans l'enum Prisma `ExchangeCode`.
type AssertSubset<T extends U, U> = T;
export type _LiveMarketsAreExchangeCodes = AssertSubset<LiveMarketCode, ExchangeCode>;

/**
 * Places présentes dans l'enum Postgres `exchange_code`, live ou non (phase 0.2 :
 * BRVM, NGX, GSE). Lire une colonne `exchange` renvoie un `DbMarketCode` ; seul
 * un `LiveMarketCode` peut être exposé (pages, API, menus).
 */
export const DB_MARKET_CODES = ["BRVM", "NGX", "GSE"] as const satisfies readonly ExchangeCode[];
export type DbMarketCode = (typeof DB_MARKET_CODES)[number];
/** Place déclarée en base mais pas encore live (aucune aujourd'hui). */
export type HiddenDbMarketCode = Exclude<DbMarketCode, LiveMarketCode>;

// Garde-fous : le tuple couvre tout l'enum Prisma, et chaque valeur de l'enum
// a une entrée de registre (une place ajoutée en base sans registre ne compile pas).
type _DbTupleIsComplete = AssertSubset<ExchangeCode, DbMarketCode>;
type _ExchangeCodesAreMarkets = AssertSubset<ExchangeCode, MarketCode>;
export type { _DbTupleIsComplete, _ExchangeCodesAreMarkets };

/**
 * Places dont les clés « symbole seul » existaient avant la 0.2 (analyses de
 * graphes sauvegardées, clés anti-doublon des notifications). Liste figée : une
 * nouvelle place (GSE) préfixe toujours ses clés, même une fois live.
 */
export const LEGACY_BARE_SYMBOL_MARKETS: readonly MarketCode[] = ["BRVM", "NGX"];

export function usesBareSymbolKeys(code: string | null | undefined): boolean {
  return code == null || code === "" || (LEGACY_BARE_SYMBOL_MARKETS as readonly string[]).includes(code);
}

export function isDbMarketCode(value: string | null | undefined): value is DbMarketCode {
  return value != null && (DB_MARKET_CODES as readonly string[]).includes(value);
}

/** Ordre d'affichage canonique (BRVM d'abord). */
export const MARKET_CODES: readonly MarketCode[] = ["BRVM", "NGX", "GSE"];

/** Places live, dans l'ordre d'affichage. Tuple littéral pour `z.enum`. */
export const LIVE_MARKET_CODES = ["BRVM", "NGX", "GSE"] as const satisfies readonly LiveMarketCode[];

// Contrôle inverse : chaque place live du registre figure dans le tuple.
type _LiveTupleIsComplete = AssertSubset<LiveMarketCode, (typeof LIVE_MARKET_CODES)[number]>;
export type { _LiveTupleIsComplete };

export const PRIMARY_MARKET_CODE = "BRVM" as const satisfies LiveMarketCode;

export function isMarketCode(value: string | null | undefined): value is MarketCode {
  return value != null && Object.prototype.hasOwnProperty.call(MARKET_REGISTRY, value);
}

export function isLiveMarketCode(value: string | null | undefined): value is LiveMarketCode {
  return isMarketCode(value) && MARKET_REGISTRY[value].live;
}

export function getMarket(code: MarketCode): MarketDefinition {
  return MARKET_REGISTRY[code];
}

/** Définition d'une place à partir d'une valeur brute (casse ignorée), ou null. */
export function findMarket(raw: string | null | undefined): MarketDefinition | null {
  const code = String(raw ?? "").trim().toUpperCase();
  return isMarketCode(code) ? MARKET_REGISTRY[code] : null;
}

/** Valeur brute → place live (casse ignorée), sinon null. */
export function parseLiveMarket(raw: string | null | undefined): LiveMarketCode | null {
  const code = String(raw ?? "").trim().toUpperCase();
  return isLiveMarketCode(code) ? code : null;
}

/**
 * Valeur brute → place live, avec repli (par défaut la place primaire).
 * Reproduit l'ancien `raw === "NGX" ? "NGX" : "BRVM"` (casse stricte).
 */
export function coerceLiveMarket(
  raw: string | null | undefined,
  fallback: LiveMarketCode = PRIMARY_MARKET_CODE,
): LiveMarketCode {
  return raw != null && isLiveMarketCode(raw) ? raw : fallback;
}

export function liveMarkets(): MarketDefinition[] {
  return LIVE_MARKET_CODES.map((code) => MARKET_REGISTRY[code]);
}

/** Places live hors place primaire (pages sous `/marches/{slug}`). */
export function secondaryLiveMarketCodes(): LiveMarketCode[] {
  return LIVE_MARKET_CODES.filter((code) => !MARKET_REGISTRY[code].primary);
}

export function isPrimaryMarket(code: string | null | undefined): boolean {
  return findMarket(code)?.primary === true;
}

export function marketSupports(code: string | null | undefined, feature: keyof MarketFeatures): boolean {
  const market = findMarket(code);
  return market != null && market.live && market.features[feature];
}

/** Places live qui ouvrent une fonctionnalité. */
export function liveMarketsWith(feature: keyof MarketFeatures): LiveMarketCode[] {
  return LIVE_MARKET_CODES.filter((code) => MARKET_REGISTRY[code].features[feature]);
}

/** Devise ISO d'une place live (`XOF`, `NGN`). */
export function marketCurrencyCode<C extends LiveMarketCode>(code: C): Registry[C]["currency"]["code"] {
  return MARKET_REGISTRY[code].currency.code;
}

/** Libellé court de devise (« FCFA », « NGN »). */
export function marketCurrencyLabel<C extends LiveMarketCode>(code: C): Registry[C]["currency"]["label"] {
  return MARKET_REGISTRY[code].currency.label;
}

/** Lien de fiche société d'une place du registre. */
export function marketSheetHref(code: MarketCode, ticker: string): string {
  return `${MARKET_REGISTRY[code].routes.sheetPrefix}/${encodeURIComponent(ticker.trim())}`;
}

/** Série auxiliaire (ex. GSE_MCAP) : pas un indice, jamais listée comme tel. */
export function isAuxiliaryIndexCode(code: string | null | undefined): boolean {
  const wanted = String(code ?? "").trim().toUpperCase();
  return MARKET_CODES.some((m) => {
    const indices: MarketIndices = MARKET_REGISTRY[m].indices;
    return (indices.auxiliaryCodes ?? []).includes(wanted);
  });
}

export function marketRoutes(code: MarketCode): MarketRoutes {
  return MARKET_REGISTRY[code].routes;
}

/** Libellé de l'indice phare d'une place. */
export function marketHeadlineIndex(code: MarketCode): MarketIndices {
  return MARKET_REGISTRY[code].indices;
}

/** Place dont la devise est `currency` (live uniquement). */
export function liveMarketForCurrency(currency: string | null | undefined): LiveMarketCode | null {
  if (!currency) return null;
  return LIVE_MARKET_CODES.find((code) => MARKET_REGISTRY[code].currency.code === currency) ?? null;
}

/** Veille de liste officielle d'une place, avec surcharge `LISTING_AUTO_CREATE_{CODE}=false`. */
export function marketListingWatch(
  code: MarketCode,
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): MarketListingWatch {
  const base = MARKET_REGISTRY[code].listingWatch;
  const raw = env[`LISTING_AUTO_CREATE_${code}`]?.trim().toLowerCase();
  if (raw === "false" || raw === "0" || raw === "no") return { ...base, autoCreate: false };
  return base;
}
