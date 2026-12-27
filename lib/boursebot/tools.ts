// Outils de BourseBot (AI SDK). Chaque résultat porte sa source et sa date ;
// une donnée absente revient en null / « N/D », jamais complétée.
import { tool } from "ai";
import { z } from "zod";
import type { Viewer } from "@/lib/entitlements/viewer";
import type { Locale } from "@/lib/i18n/config";
import type { SiteSearchDocument } from "@/lib/search/types";
import { dataSourceLabel } from "@/lib/api/data-source-label";
import {
  PRIMARY_MARKET_CODE,
  isPrimaryMarket,
  liveMarketsWith,
  marketCurrencyLabel,
  marketRoutes,
  type LiveMarketCode,
} from "@/lib/markets/registry";
import { isSecondaryMarketCode, type SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { PORTFOLIO_TYPE_IDS } from "@/lib/portfolio-types/constants";
import { brvmSnapshot, ngxSnapshot, ND, type BrvmSheetLike, type NgxSheetLike } from "./present";
import {
  MEMBER_RANKINGS,
  MEMBERS_ONLY_SCREEN_NOTE_FR,
  PORTFOLIO_METHOD_FR,
  RANKING_KINDS,
  SIGNAL_LABELS,
  SORT_KEYS,
  bySector,
  findRows,
  presentScreenRow,
  rankingCriteria,
  screenRows,
  signalDistribution,
  type Exchange,
  type ScreenCriteria,
  type ScreenUniverse,
} from "./screen";
import { presentValuation, VALUATION_MEMBERS_NOTE_FR, type ValuationSource } from "./valuation";

export interface IndexLevel {
  code: string;
  name: string;
  value: number;
  changePercent: number | null;
  date: string;
  source: string;
}

export interface MarketOverviewRaw {
  indices: IndexLevel[];
  companiesCount: number | null;
  sectorsCount: number | null;
  /** Somme des capitalisations connues, en milliards de la devise de la place. */
  capitalisationBn: number | null;
}

export interface NewsRow {
  title: string;
  url: string;
  sourceName: string;
  publishedAt: string;
  ticker: string | null;
}

export interface DividendEventRow {
  ticker: string;
  name: string;
  year: number;
  amount: number;
  yieldPercent: number | null;
  exDate: string | null;
  paymentDate: string | null;
  source: string;
}

export interface LexiconHit {
  title: string;
  definition: string;
  href: string;
}

export interface BourseBotDeps {
  searchCatalog(): Promise<SiteSearchDocument[]>;
  searchSite(documents: SiteSearchDocument[], query: string): SiteSearchDocument[];
  loadBrvmSheet(ticker: string): Promise<BrvmSheetLike | null>;
  /** Fiche d'une place secondaire (NGX par défaut, GSE…). */
  loadNgxSheet(ticker: string, market?: SecondaryMarketCode): Promise<NgxSheetLike | null>;
  marketOverview(exchange: LiveMarketCode): Promise<MarketOverviewRaw>;
  latestNews(opts: { ticker?: string; exchange?: LiveMarketCode; limit: number }): Promise<NewsRow[]>;
  /** Événements de dividende déjà filtrés par les droits du lecteur. */
  dividendEvents(exchange: LiveMarketCode, viewer: Viewer): Promise<DividendEventRow[]>;
  lexicon(query: string, locale: Locale): LexiconHit[];
  /** Univers complet d'une place (mêmes calculs que les Screeners) ; les droits sont appliqués par les outils. */
  screenUniverse(exchange: Exchange): Promise<ScreenUniverse>;
  /** Analyse fondamentale (valorisation, projection, types de portefeuille) d'un titre. */
  loadValuation(ticker: string, exchange: Exchange): Promise<ValuationSource | null>;
}

/** Places interrogées par BourseBot (registre : fonctionnalité `boursebot`). */
const BOT_MARKETS: readonly LiveMarketCode[] = liveMarketsWith("boursebot");
/** Places ouvertes à BourseBot (registre `features.boursebot` : BRVM, NGX et GSE). */
const BOT_MARKET_TUPLE = BOT_MARKETS as unknown as [LiveMarketCode, ...LiveMarketCode[]];
const exchangeSchema = z.enum(BOT_MARKET_TUPLE);
const tickerSchema = z
  .string()
  .trim()
  .min(1)
  .max(16)
  .regex(/^[A-Za-z0-9._-]+$/)
  .describe("Ticker exact (ex. SNTS, ORAC, DANGCEM). Utiliser searchCompanies si inconnu.");

function round(value: number | null | undefined, digits = 2): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

async function safe<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch {
    return fallback;
  }
}

export function createBourseBotTools(ctx: { viewer: Viewer; locale: Locale; today: string; deps: BourseBotDeps }) {
  const { viewer, locale, today, deps } = ctx;

  return {
    searchCompanies: tool({
      description: "Recherche une société cotée (BRVM, NGX ou GSE) par nom ou ticker. Renvoie ticker, place et lien de fiche.",
      inputSchema: z.object({ query: z.string().trim().min(1).max(80) }),
      execute: async ({ query }) => {
        const docs = await safe(() => deps.searchCatalog(), [] as SiteSearchDocument[]);
        const hits = deps
          .searchSite(docs, query)
          .filter((d) => d.kind === "stock")
          .slice(0, 5)
          .map((d) => ({ ticker: d.code ?? null, name: d.title, exchange: d.exchange ?? PRIMARY_MARKET_CODE, sector: d.subtitle ?? null, href: d.href }));
        return hits.length > 0 ? { found: true, results: hits } : { found: false, results: [], value: ND };
      },
    }),

    companySnapshot: tool({
      description:
        "Fiche résumée d'une société (nom OU ticker accepté, ex. « Sonatel » ou « SNTS ») : cours, variation, séance, source, dernier dividende ; pour les membres aussi score /100, signal et ses indicateurs (raisons, RSI, moyennes mobiles, stade), ratios clés.",
      inputSchema: z.object({
        company: z.string().trim().min(1).max(80).describe("Nom ou ticker de la société"),
        exchange: exchangeSchema.optional().describe("Place si connue (BRVM, NGX ou GSE)"),
      }),
      execute: async ({ company, exchange }) => {
        const load = async (ticker: string, ex?: LiveMarketCode) => {
          const order: Array<LiveMarketCode> = ex ? [ex] : [...BOT_MARKETS];
          for (const place of order) {
            if (isPrimaryMarket(place)) {
              const sheet = await safe(() => deps.loadBrvmSheet(ticker), null);
              if (sheet) return brvmSnapshot(sheet, viewer);
            } else if (isSecondaryMarketCode(place)) {
              const sheet = await safe(() => deps.loadNgxSheet(ticker, place), null);
              if (sheet) return ngxSnapshot(sheet, viewer, place);
            }
          }
          return null;
        };
        const asTicker = company.toUpperCase();
        if (/^[A-Z0-9._-]{2,16}$/.test(asTicker)) {
          const direct = await load(asTicker, exchange);
          if (direct) return direct;
        }
        // Sinon : recherche par nom dans le catalogue du site (premier titre trouvé).
        const docs = await safe(() => deps.searchCatalog(), [] as SiteSearchDocument[]);
        const hit = deps
          .searchSite(docs, company)
          .find((d) => d.kind === "stock" && d.code && (!exchange || (d.exchange ?? PRIMARY_MARKET_CODE) === exchange));
        if (hit?.code) {
          const viaSearch = await load(hit.code.toUpperCase(), (hit.exchange as LiveMarketCode | undefined) ?? exchange);
          if (viaSearch) return viaSearch;
        }
        return { found: false, query: company, value: ND, hint: "Société introuvable : demander une précision ou essayer searchCompanies." };
      },
    }),

    marketOverview: tool({
      description:
        "Dernière séance d'une place : indices (valeur, variation, date, source), nombre de sociétés actives, de secteurs et capitalisation totale.",
      inputSchema: z.object({ exchange: exchangeSchema.default(PRIMARY_MARKET_CODE) }),
      execute: async ({ exchange }) => {
        const raw = await safe(() => deps.marketOverview(exchange), {
          indices: [],
          companiesCount: null,
          sectorsCount: null,
          capitalisationBn: null,
        } as MarketOverviewRaw);
        const sessionDate = raw.indices.reduce<string | null>((max, i) => (!max || i.date > max ? i.date : max), null);
        const currency = marketCurrencyLabel(exchange);
        return {
          exchange,
          currency,
          sessionDate: sessionDate ?? ND,
          indices: raw.indices.slice(0, 8).map((i) => ({
            code: i.code,
            name: i.name,
            value: round(i.value),
            changePercent: round(i.changePercent),
            date: i.date,
            source: dataSourceLabel(i.source),
          })),
          companiesCount: raw.companiesCount ?? ND,
          sectorsCount: raw.sectorsCount ?? ND,
          capitalisation: raw.capitalisationBn != null && raw.capitalisationBn > 0 ? { value: round(raw.capitalisationBn), unit: `Mds ${currency}` } : ND,
          href: marketRoutes(exchange).overview,
        };
      },
    }),

    latestNews: tool({
      description: "Dernières actualités collectées (titre, lien, source, date), pour une société (ticker) ou une place.",
      inputSchema: z.object({
        ticker: tickerSchema.optional(),
        exchange: exchangeSchema.optional(),
        limit: z.number().int().min(1).max(5).default(3),
      }),
      execute: async ({ ticker, exchange, limit }) => {
        const rows = await safe(() => deps.latestNews({ ticker: ticker?.toUpperCase(), exchange, limit }), [] as NewsRow[]);
        if (rows.length === 0) return { found: false, items: [], value: ND, href: "/actualites" };
        return {
          found: true,
          items: rows.slice(0, limit).map((r) => ({ title: r.title.slice(0, 200), url: r.url, source: r.sourceName, publishedAt: r.publishedAt.slice(0, 10), ticker: r.ticker })),
          href: "/actualites",
        };
      },
    }),

    dividendCalendar: tool({
      description:
        "Calendrier des dividendes : prochaines échéances (détachement / paiement) à partir d'aujourd'hui, ou les plus récentes. Filtre optionnel par ticker.",
      inputSchema: z.object({ exchange: exchangeSchema.default(PRIMARY_MARKET_CODE), ticker: tickerSchema.optional() }),
      execute: async ({ exchange, ticker }) => {
        const all = await safe(() => deps.dividendEvents(exchange, viewer), [] as DividendEventRow[]);
        const t = ticker?.toUpperCase();
        const rows = t ? all.filter((e) => e.ticker === t) : all;
        const when = (e: DividendEventRow) => e.exDate ?? e.paymentDate ?? "";
        const upcoming = rows.filter((e) => when(e) >= today).sort((a, b) => (when(a) < when(b) ? -1 : 1));
        const recent = rows
          .filter((e) => when(e) && when(e) < today)
          .sort((a, b) => (when(a) > when(b) ? -1 : 1));
        const pick = (upcoming.length > 0 ? upcoming : recent).slice(0, 8);
        const currency = marketCurrencyLabel(exchange);
        return {
          exchange,
          currency,
          kind: upcoming.length > 0 ? "upcoming" : pick.length > 0 ? "recent" : "none",
          today,
          events: pick.map((e) => ({
            ticker: e.ticker,
            name: e.name,
            fiscalYear: e.year,
            amount: round(e.amount),
            yieldPercent: round(e.yieldPercent),
            exDate: e.exDate ?? ND,
            paymentDate: e.paymentDate ?? ND,
            source: dataSourceLabel(e.source),
          })),
          visitorLimited: viewer.gated,
          href: marketRoutes(exchange).dividends,
        };
      },
    }),

    screenStocks: tool({
      description:
        "Screener OuestBourse (BRVM, NGX et/ou GSE) : filtre et classe les titres selon des critères (secteur, pays, rendement, capitalisation, perf. 1 an, variation du jour ; membres : score, signal, PER, PBR, ROE, type de portefeuille Croissance / Rente / Trading / Croissance Max). Renvoie la liste classée avec chiffres, séance et lien de fiche. À utiliser pour toute question « quels titres… », « donne-moi une sélection », « selon le screener ».",
      inputSchema: z.object({
        exchange: z.enum([...BOT_MARKET_TUPLE, "ALL"]).default(PRIMARY_MARKET_CODE).describe("Place ; ALL = BRVM + NGX + GSE"),
        sector: z.string().trim().max(60).optional().describe("Secteur (texte partiel, ex. banque, télécom, agriculture, Financial Services)"),
        country: z.string().trim().max(40).optional().describe("Pays BRVM (ex. Côte d'Ivoire, Sénégal)"),
        minYield: z.number().min(0).max(100).optional().describe("Rendement du dividende minimum, en %"),
        maxYield: z.number().min(0).max(100).optional(),
        minMarketCapBn: z.number().min(0).optional().describe("Capitalisation minimum, en milliards de la devise de la place"),
        minPerf1y: z.number().optional().describe("Performance 1 an minimum, en %"),
        maxPerf1y: z.number().optional(),
        minDayChange: z.number().optional().describe("Variation du jour minimum, en %"),
        maxDayChange: z.number().optional(),
        minScore: z.number().min(0).max(100).optional().describe("Membres : score OuestBourse minimum /100"),
        maxScore: z.number().min(0).max(100).optional(),
        signals: z.array(z.enum(SIGNAL_LABELS as [string, ...string[]])).max(5).optional().describe("Membres : signaux retenus"),
        minPer: z.number().min(0).optional(),
        maxPer: z.number().min(0).optional().describe("Membres : PER maximum"),
        maxPbr: z.number().min(0).optional(),
        minRoe: z.number().optional().describe("Membres : ROE minimum, en %"),
        portfolioType: z.enum(PORTFOLIO_TYPE_IDS).optional().describe("Membres : lecture par type de portefeuille"),
        sortBy: z.enum(SORT_KEYS).optional().describe("Tri (par défaut : score pour un membre, capitalisation pour un visiteur)"),
        order: z.enum(["asc", "desc"]).optional(),
        limit: z.number().int().min(1).max(15).default(8),
      }),
      execute: async (input) => {
        const criteria = input as ScreenCriteria;
        const places: Exchange[] = input.exchange === "ALL" ? [...BOT_MARKETS] : [input.exchange];
        const universes = await Promise.all(
          places.map((ex) => safe(() => deps.screenUniverse(ex), { exchange: ex, rows: [], asOf: null } as ScreenUniverse))
        );
        const rows = universes.flatMap((u) => u.rows);
        const out = screenRows(rows, criteria, viewer);
        const links = places.map((ex) => marketRoutes(ex).screener);
        const asOf = Object.fromEntries(universes.map((u) => [u.exchange, u.asOf ?? ND]));
        if (out.blockedCriteria.length > 0) {
          return {
            membersOnly: true,
            blockedCriteria: out.blockedCriteria,
            note: MEMBERS_ONLY_SCREEN_NOTE_FR,
            hint: "Proposer de créer un compte ; un visiteur peut filtrer par secteur, pays, rendement, capitalisation, perf. 1 an ou variation du jour.",
            screenerHref: links[0],
          };
        }
        if (rows.length === 0) return { found: false, value: ND, asOf, screenerHref: links[0] };
        return {
          found: out.rows.length > 0,
          source: "Screener OuestBourse",
          asOf,
          universeSize: rows.length,
          matches: out.total,
          sortBy: out.sortBy,
          order: out.order,
          ...(out.portfolioType ? { portfolioType: out.portfolioType, method: PORTFOLIO_METHOD_FR[out.portfolioType] } : {}),
          results: out.rows.map((row) => presentScreenRow(row, viewer, out.portfolioType ?? undefined)),
          visitorLimited: viewer.gated,
          ...(viewer.gated ? { note: MEMBERS_ONLY_SCREEN_NOTE_FR } : {}),
          screenerHref: links[0],
        };
      },
    }),

    marketRankings: tool({
      description:
        "Classements de la plateforme pour une place : meilleurs / moins bons scores, signaux ACHAT ou VENDRE, répartition des signaux (membres) ; plus fortes hausses / baisses du jour, meilleures / pires perf. 1 an, meilleurs rendements, plus grosses capitalisations (tous).",
      inputSchema: z.object({
        kind: z.enum(RANKING_KINDS),
        exchange: exchangeSchema.default(PRIMARY_MARKET_CODE),
        sector: z.string().trim().max(60).optional(),
        limit: z.number().int().min(1).max(15).default(5),
      }),
      execute: async ({ kind, exchange, sector, limit }) => {
        if (viewer.gated && MEMBER_RANKINGS.has(kind)) {
          return { membersOnly: true, kind, note: MEMBERS_ONLY_SCREEN_NOTE_FR };
        }
        const universe = await safe(() => deps.screenUniverse(exchange), { exchange, rows: [], asOf: null } as ScreenUniverse);
        if (universe.rows.length === 0) return { found: false, value: ND, exchange };
        const base = {
          source: "OuestBourse",
          exchange,
          currency: marketCurrencyLabel(exchange),
          asOf: universe.asOf ?? ND,
          href: marketRoutes(exchange).overview,
        };
        if (kind === "signalDistribution") {
          const scoped = bySector(universe.rows, sector);
          return { ...base, kind, companies: scoped.length, distribution: signalDistribution(scoped) };
        }
        const out = screenRows(universe.rows, { ...rankingCriteria(kind, limit), sector }, viewer);
        return { ...base, kind, matches: out.total, results: out.rows.map((row) => presentScreenRow(row, viewer)) };
      },
    }),

    compareCompanies: tool({
      description:
        "Compare 2 à 5 sociétés (noms ou tickers, BRVM, NGX ou GSE) côte à côte : cours, variation, perf. 1 an, capitalisation, rendement ; membres : score, signal, PER, PBR, ROE.",
      inputSchema: z.object({
        companies: z.array(z.string().trim().min(1).max(80)).min(2).max(5),
      }),
      execute: async ({ companies }) => {
        const universes = await Promise.all(
          BOT_MARKETS.map((ex) => safe(() => deps.screenUniverse(ex), { exchange: ex, rows: [], asOf: null } as ScreenUniverse))
        );
        const { found, missing } = findRows(universes.flatMap((u) => u.rows), companies);
        return {
          source: "OuestBourse",
          found: found.length > 0,
          companies: found.map((row) => presentScreenRow(row, viewer)),
          missing: missing.length > 0 ? missing : undefined,
          visitorLimited: viewer.gated,
          ...(viewer.gated ? { note: MEMBERS_ONLY_SCREEN_NOTE_FR } : {}),
        };
      },
    }),

    companyValuation: tool({
      description:
        "Membres : valorisation d'une société (fourchette de valeurs indicatives et méthodes, projection 2026–2028 du BPA, dividende, PER et rendement prévisionnels, croissance, dividendes) et adéquation aux types de portefeuille Croissance / Rente / Trading / Croissance Max.",
      inputSchema: z.object({
        company: z.string().trim().min(1).max(80).describe("Nom ou ticker"),
        exchange: exchangeSchema.optional(),
      }),
      execute: async ({ company, exchange }) => {
        if (viewer.gated) return { membersOnly: true, note: VALUATION_MEMBERS_NOTE_FR };
        const candidates: Array<{ ticker: string; exchange?: Exchange }> = [];
        const asTicker = company.toUpperCase();
        if (/^[A-Z0-9._-]{2,16}$/.test(asTicker)) candidates.push({ ticker: asTicker, exchange });
        const docs = await safe(() => deps.searchCatalog(), [] as SiteSearchDocument[]);
        const hit = deps
          .searchSite(docs, company)
          .find((d) => d.kind === "stock" && d.code && (!exchange || (d.exchange ?? PRIMARY_MARKET_CODE) === exchange));
        if (hit?.code) candidates.push({ ticker: hit.code.toUpperCase(), exchange: (hit.exchange as Exchange | undefined) ?? PRIMARY_MARKET_CODE });
        for (const c of candidates) {
          for (const place of c.exchange ? [c.exchange] : BOT_MARKETS) {
            const src = await safe(() => deps.loadValuation(c.ticker, place), null);
            if (src) return presentValuation(src, viewer);
          }
        }
        return { found: false, query: company, value: ND };
      },
    }),

    lexicon: tool({
      description: "Cherche un terme dans le lexique Éducation (plus de 100 termes, dont la Bourse du Ghana) : définition et lien. Pour expliquer un signal, un ratio ou un indicateur.",
      inputSchema: z.object({ query: z.string().trim().min(1).max(80) }),
      execute: async ({ query }) => {
        const hits = deps.lexicon(query, locale).slice(0, 3);
        if (hits.length === 0) return { found: false, terms: [], value: ND, href: "/education" };
        return {
          found: true,
          source: "Lexique Éducation OuestBourse",
          terms: hits.map((h) => ({ title: h.title, definition: h.definition.slice(0, 700), href: h.href })),
        };
      },
    }),
  };
}

export type BourseBotTools = ReturnType<typeof createBourseBotTools>;
