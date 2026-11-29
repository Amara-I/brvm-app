// Outils de BourseBot (AI SDK). Chaque résultat porte sa source et sa date ;
// une donnée absente revient en null / « N/D », jamais complétée.
import { tool } from "ai";
import { z } from "zod";
import type { Viewer } from "@/lib/entitlements/viewer";
import type { Locale } from "@/lib/i18n/config";
import type { SiteSearchDocument } from "@/lib/search/types";
import { dataSourceLabel } from "@/lib/api/data-source-label";
import { brvmSnapshot, ngxSnapshot, ND, type BrvmSheetLike, type NgxSheetLike } from "./present";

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
  loadNgxSheet(ticker: string): Promise<NgxSheetLike | null>;
  marketOverview(exchange: "BRVM" | "NGX"): Promise<MarketOverviewRaw>;
  latestNews(opts: { ticker?: string; exchange?: "BRVM" | "NGX"; limit: number }): Promise<NewsRow[]>;
  /** Événements de dividende déjà filtrés par les droits du lecteur. */
  dividendEvents(exchange: "BRVM" | "NGX", viewer: Viewer): Promise<DividendEventRow[]>;
  lexicon(query: string, locale: Locale): LexiconHit[];
}

const exchangeSchema = z.enum(["BRVM", "NGX"]);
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
      description: "Recherche une société cotée (BRVM ou NGX) par nom ou ticker. Renvoie ticker, place et lien de fiche.",
      inputSchema: z.object({ query: z.string().trim().min(1).max(80) }),
      execute: async ({ query }) => {
        const docs = await safe(() => deps.searchCatalog(), [] as SiteSearchDocument[]);
        const hits = deps
          .searchSite(docs, query)
          .filter((d) => d.kind === "stock")
          .slice(0, 5)
          .map((d) => ({ ticker: d.code ?? null, name: d.title, exchange: d.exchange ?? "BRVM", sector: d.subtitle ?? null, href: d.href }));
        return hits.length > 0 ? { found: true, results: hits } : { found: false, results: [], value: ND };
      },
    }),

    companySnapshot: tool({
      description:
        "Fiche résumée d'une société (nom OU ticker accepté, ex. « Sonatel » ou « SNTS ») : cours, variation, séance, source, dernier dividende ; pour les membres aussi score /100, signal et ses indicateurs (raisons, RSI, moyennes mobiles, stade), ratios clés.",
      inputSchema: z.object({
        company: z.string().trim().min(1).max(80).describe("Nom ou ticker de la société"),
        exchange: exchangeSchema.optional().describe("Place si connue (BRVM ou NGX)"),
      }),
      execute: async ({ company, exchange }) => {
        const load = async (ticker: string, ex?: "BRVM" | "NGX") => {
          const order: Array<"BRVM" | "NGX"> = ex ? [ex] : ["BRVM", "NGX"];
          for (const place of order) {
            if (place === "BRVM") {
              const sheet = await safe(() => deps.loadBrvmSheet(ticker), null);
              if (sheet) return brvmSnapshot(sheet, viewer);
            } else {
              const sheet = await safe(() => deps.loadNgxSheet(ticker), null);
              if (sheet) return ngxSnapshot(sheet, viewer);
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
          .find((d) => d.kind === "stock" && d.code && (!exchange || (d.exchange ?? "BRVM") === exchange));
        if (hit?.code) {
          const viaSearch = await load(hit.code.toUpperCase(), (hit.exchange as "BRVM" | "NGX" | undefined) ?? exchange);
          if (viaSearch) return viaSearch;
        }
        return { found: false, query: company, value: ND, hint: "Société introuvable : demander une précision ou essayer searchCompanies." };
      },
    }),

    marketOverview: tool({
      description:
        "Dernière séance d'une place : indices (valeur, variation, date, source), nombre de sociétés actives, de secteurs et capitalisation totale.",
      inputSchema: z.object({ exchange: exchangeSchema.default("BRVM") }),
      execute: async ({ exchange }) => {
        const raw = await safe(() => deps.marketOverview(exchange), {
          indices: [],
          companiesCount: null,
          sectorsCount: null,
          capitalisationBn: null,
        } as MarketOverviewRaw);
        const sessionDate = raw.indices.reduce<string | null>((max, i) => (!max || i.date > max ? i.date : max), null);
        const currency = exchange === "NGX" ? "NGN" : "FCFA";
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
          href: exchange === "NGX" ? "/marches/ngx" : "/marche",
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
      inputSchema: z.object({ exchange: exchangeSchema.default("BRVM"), ticker: tickerSchema.optional() }),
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
        const currency = exchange === "NGX" ? "NGN" : "FCFA";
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
          href: exchange === "NGX" ? "/marches/ngx/dividendes" : "/calendrier-dividendes",
        };
      },
    }),

    lexicon: tool({
      description: "Cherche un terme dans le lexique Éducation (106 termes) : définition et lien. Pour expliquer un signal, un ratio ou un indicateur.",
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
