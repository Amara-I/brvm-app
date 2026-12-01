// Veille de la cote BRVM (ajout t435u).
//
// Avant : un symbole du tableau officiel inconnu en base était filtré par le
// connecteur, puis au mieux signalé « ticker inconnu » dans les logs. Désormais,
// à chaque cron d'ingestion, la liste complète lue sur brvm.org (aucune requête
// de plus) est comparée aux sociétés BRVM en base :
// - nouveau symbole → fiche de base créée (nom officiel, pays déduit du nom,
//   secteur « Banques » ou « Autres », devise XOF) puis cours du jour enregistré ;
//   plafond `maxAutoCreatePerRun` du registre, sinon alerte seule ;
// - symbole inconnu dont le nom correspond à une société absente → changement
//   de symbole probable (cas BBGC / BBGCI) : alerte, rien n'est créé, l'alias se
//   déclare dans `BRVM_SYMBOL_ALIASES` ;
// - société absente de la liste → alerte à la 1re séance, puis « radiation
//   probable » après `delistAlertSessions` séances. `is_active` n'est jamais
//   modifié automatiquement.

import type { Prisma, PrismaClient } from "@prisma/client";
import { marketListingWatch, MARKET_REGISTRY } from "@/lib/markets/registry";
import type { ParsedBrvmQuote } from "./brvm-market-parser";
import type { BrvmOfficialListing } from "./connectors/brvm_connector";
import { ensureSectorNamed } from "./listings/ensure";
import { diffListings, type ListingDiff, type OfficialListing } from "./listings/listing-diff";
import { applyListingWatch, toKnownListing, type ListingEvent } from "./listings/listing-watch";
import { notifyListingEvents } from "./listings/notify";
import { colorForTicker } from "./ngx/names";
import type { RawPriceQuote } from "./types";

const MARKET = "BRVM" as const;

/** Suffixes pays des raisons sociales BRVM (« … COTE D'IVOIRE », « … BENIN »). */
const COUNTRY_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\b(COTE D ?IVOIRE|CI)$/, "CI"],
  [/\bBENIN$/, "BJ"],
  [/\bBURKINA( FASO)?$/, "BF"],
  [/\bSENEGAL$/, "SN"],
  [/\bMALI$/, "ML"],
  [/\bNIGER$/, "NE"],
  [/\bTOGO$/, "TG"],
  [/\bGUINEE BISSAU$/, "GW"],
];

function normalize(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

/** Pays de cotation déduit du nom officiel ; null si aucun suffixe reconnu. */
export function brvmCountryFromName(name: string): string | null {
  const n = normalize(name);
  for (const [re, code] of COUNTRY_PATTERNS) if (re.test(n)) return code;
  return null;
}

/** Secteur provisoire : « Banques » si le nom l'indique, sinon « Autres » (à reclasser). */
export function brvmProvisionalSector(name: string): "Banques" | "Autres" {
  return /\b(BANK|BANQUE|BANCAIRE|ECOBANK|BOA|CORIS|ORAGROUP|SOCIETE GENERALE)\b/.test(normalize(name)) ? "Banques" : "Autres";
}

export interface BrvmBaseSheetPlan {
  ticker: string;
  name: string;
  countryCode: string;
  countryGuessed: boolean;
  sectorName: "Banques" | "Autres";
  color: string;
  profileMeta: Record<string, unknown>;
}

export function planBrvmBaseSheet(quote: Pick<ParsedBrvmQuote, "ticker" | "symbol" | "name">, session: string): BrvmBaseSheetPlan {
  const country = brvmCountryFromName(quote.name);
  return {
    ticker: quote.ticker,
    name: quote.name.trim(),
    countryCode: country ?? "CI",
    countryGuessed: country == null,
    sectorName: brvmProvisionalSector(quote.name),
    color: colorForTicker(quote.ticker),
    profileMeta: {
      source: MARKET_REGISTRY.BRVM.dataSources.official,
      legalName: quote.name.trim(),
      officialSymbol: quote.symbol,
      autoCreatedOn: session,
      needsReview: country == null ? "secteur et pays à vérifier" : "secteur à vérifier",
    },
  };
}

/** Une ligne du tableau officiel est-elle assez complète pour créer une fiche ? */
export function isCreatableBrvmRow(row: Pick<ParsedBrvmQuote, "ticker" | "name" | "closePrice">): boolean {
  return /^[A-Z0-9]{3,8}$/.test(row.ticker) && row.name.trim().length >= 3 && row.closePrice > 0;
}

export interface SyncBrvmListingsResult {
  diff: ListingDiff;
  created: BrvmBaseSheetPlan[];
  /** Ids des fiches créées (à ajouter au map de persistance). */
  createdIds: Map<string, string>;
  /** Cours du jour des fiches créées, prêts pour `persistPriceQuotes`. */
  createdQuotes: RawPriceQuote[];
  events: ListingEvent[];
}

type Db = Pick<PrismaClient, "company" | "country" | "sector">;

export async function syncBrvmListings(
  db: Db,
  listing: BrvmOfficialListing,
  options: { dryRun?: boolean; notify?: boolean } = {},
): Promise<SyncBrvmListingsResult> {
  const watch = marketListingWatch(MARKET);
  const companies = await db.company.findMany({
    where: { exchange: MARKET },
    select: { id: true, ticker: true, name: true, isActive: true, profileMeta: true },
  });
  const official: OfficialListing[] = listing.quotes.map((q) => ({ ticker: q.ticker, name: q.name }));
  const diff = diffListings(official, companies.map(toKnownListing), { minCoverageRatio: watch.minCoverageRatio });
  const result: SyncBrvmListingsResult = { diff, created: [], createdIds: new Map(), createdQuotes: [], events: [] };

  const quoteByTicker = new Map(listing.quotes.map((q) => [q.ticker, q]));
  const creatable = diff.added.map((a) => quoteByTicker.get(a.ticker)).filter((q): q is ParsedBrvmQuote => q != null);
  const allowCreate = watch.autoCreate && creatable.length <= watch.maxAutoCreatePerRun;

  for (const quote of creatable) {
    if (!allowCreate || !isCreatableBrvmRow(quote)) {
      result.events.push({
        kind: "added_not_created",
        market: MARKET,
        ticker: quote.ticker,
        name: quote.name,
        detail: !watch.autoCreate
          ? "création automatique désactivée (LISTING_AUTO_CREATE_BRVM)"
          : !allowCreate
            ? `${creatable.length} nouveaux symboles, plafond ${watch.maxAutoCreatePerRun} : vérifier la source`
            : "ligne officielle incomplète (nom ou cours manquant)",
      });
      continue;
    }
    const plan = planBrvmBaseSheet(quote, listing.date);
    result.created.push(plan);
    result.events.push({
      kind: "created",
      market: MARKET,
      ticker: plan.ticker,
      name: plan.name,
      detail: `pays ${plan.countryCode}${plan.countryGuessed ? " (par défaut)" : ""}, secteur provisoire ${plan.sectorName}, cours ${quote.closePrice} FCFA`,
    });
    if (options.dryRun) continue;
    const country = await db.country.findUnique({ where: { code: plan.countryCode } });
    if (!country) continue;
    const sector = await ensureSectorNamed(db, plan.sectorName, "autres");
    const created = await db.company.create({
      data: {
        exchange: MARKET,
        currency: MARKET_REGISTRY.BRVM.currency.code,
        ticker: plan.ticker,
        name: plan.name,
        countryId: country.id,
        sectorId: sector.id,
        color: plan.color,
        profileMeta: plan.profileMeta as Prisma.InputJsonValue,
      },
    });
    result.createdIds.set(plan.ticker, created.id);
    const { symbol: _symbol, name: _name, ...raw } = quote;
    result.createdQuotes.push({ ...raw, source: "BRVM_OFFICIEL", fetchedAt: listing.fetchedAt });
  }

  result.events.push(
    ...(await applyListingWatch(db, {
      market: MARKET,
      session: listing.date,
      diff,
      companies,
      presentTickers: new Set(listing.quotes.map((q) => q.ticker)),
      delistAlertSessions: watch.delistAlertSessions,
      dryRun: options.dryRun,
    })),
  );
  if (options.notify !== false && !options.dryRun) await notifyListingEvents(MARKET, result.events);
  return result;
}
