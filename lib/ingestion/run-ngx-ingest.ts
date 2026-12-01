// Ingestion NGX isolée du lot BRVM : les cours ne passent pas dans la
// réconciliation Sikafinance/Richbourse. Budget quotidien plafonné par l'appelant.

import type { Prisma, PrismaClient } from "@prisma/client";
import { IngestionStatus } from "@prisma/client";
import { refreshChartSeries } from "@/lib/charts/refresh-chart-series";
import { revalidateQuotesAfterWrite } from "@/lib/cache/revalidate-quotes";
import { fetchEurNgnRate, upsertEurNgnRate } from "@/lib/markets/fx";
import { currencyForExchange } from "@/lib/markets/listing-scope";
import { prisma } from "@/lib/prisma";
import { sendIngestionAlert } from "./alerts";
import { collarConfigForExchange } from "./price-collar";
import { persistIndexQuotes, persistPriceQuotes } from "./persist";
import { reconcileIndexBatch, reconcilePriceBatch } from "./reconciliation";
import type { NgxListingQuote } from "./ngx/listing-quote";
import { loadNgxCover, loadNgxEquities } from "./ngx/load-session";
import { ngxNamedListings, type NamedListing } from "./ngx/daily-summary";
import { recentWeekdays, shiftIsoDate } from "./ngx/dates";
import { ngxCanonicalCountsByDate } from "./ngx/session-counts";
import { NGX_SESSION_WINDOW_DAYS, sessionCompleteIn } from "./ngx/session-completeness";
import { applyNgxTickerAliases } from "./ngx/ticker-aliases";
import { chooseCompanyName, colorForTicker } from "./ngx/names";
import type { RawIndexQuote, RawPriceQuote } from "./types";
import { isPrimaryMarket } from "@/lib/markets/registry";
import { ensureCountry as ensureCountryRef, ensureSectorNamed } from "./listings/ensure";
import { getConnectorFeatureFlags } from "./connector-config";
import { diffListings } from "./listings/listing-diff";
import { applyListingWatch, toKnownListing, type ListingEvent } from "./listings/listing-watch";
import { notifyListingEvents } from "./listings/notify";
import { marketListingWatch } from "@/lib/markets/registry";

export interface NgxIngestOptions {
  budgetMs?: number;
  logger?: (msg: string) => void;
  now?: Date;
  refreshCharts?: boolean;
  db?: PrismaClient;
}

export interface NgxIngestSummary {
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  quotes: number;
  indices: number;
  companiesUpserted: number;
  collisions: string[];
  fxStored: boolean;
  chartsUpdated: number;
  kind: string | null;
  /** Séances récentes manquantes ou partielles rattrapées par ce run. */
  caughtUp: string[];
  /** Événements de la veille de cote (nouvelles cotations, absences, changements de symbole). */
  listingEvents?: number;
  errors: string[];
}

/** Jours de semaine relus derrière la séance du jour. */
export const NGX_CATCH_UP_WEEKDAYS = 7;
/** Séances tentées au plus par run (le budget NGX quotidien est ~25 s). */
export const NGX_CATCH_UP_MAX = 2;
/** Temps minimal restant pour tenter une séance (2 PDF doclib + délai 2 s). */
const CATCH_UP_MIN_MS = 9_000;

const UNCLASSIFIED = "UNCLASSIFIED";

function log(options: NgxIngestOptions, message: string) {
  (options.logger ?? console.log)(`[ngx] ${message}`);
}

async function ensureCountry(db: PrismaClient) {
  return ensureCountryRef(db, { code: "NG", name: "Nigeria", flagEmoji: "🇳🇬" });
}

async function ensureSector(db: PrismaClient, official: string | null) {
  const name = (official?.trim().toUpperCase() || UNCLASSIFIED).slice(0, 80);
  return ensureSectorNamed(db, name, "ngx-unclassified");
}

export async function upsertNgxListings(
  db: PrismaClient,
  quotes: NgxListingQuote[]
): Promise<{ companyIdByTicker: Map<string, string>; collisions: string[]; upserted: number }> {
  const country = await ensureCountry(db);
  const companyIdByTicker = new Map<string, string>();
  const collisions: string[] = [];
  let upserted = 0;
  const sectorCache = new Map<string, string>();
  // Une requête pour tous les tickers au lieu d'un findUnique par titre.
  // Clé (place, ticker) depuis la 0.2 : seules les lignes NGX sont mises à jour.
  // Un homonyme BRVM reste signalé comme collision et ignoré (règle historique) ;
  // un homonyme GSE (ETI, TOTAL) est une autre société et ne bloque rien.
  const existingRows = await db.company.findMany({
    where: {
      ticker: { in: [...new Set(quotes.map((quote) => quote.symbol.toUpperCase()))] },
      exchange: { in: ["NGX", "BRVM"] },
    },
  });
  // Requête bornée à NGX + BRVM : « non primaire » = NGX, « primaire » = BRVM.
  const existingByTicker = new Map(
    existingRows.filter((row) => !isPrimaryMarket(row.exchange)).map((row) => [row.ticker, row])
  );
  const brvmTickers = new Set(existingRows.filter((row) => isPrimaryMarket(row.exchange)).map((row) => row.ticker));

  for (const quote of quotes) {
    const ticker = quote.symbol.toUpperCase();
    const existing = existingByTicker.get(ticker);
    if (!existing && brvmTickers.has(ticker)) {
      collisions.push(ticker);
      continue;
    }
    const sectorKey = quote.sector?.trim().toUpperCase() || UNCLASSIFIED;
    let sectorId = sectorCache.get(sectorKey);
    if (!sectorId) {
      const sector = await ensureSector(db, sectorKey);
      sectorId = sector.id;
      sectorCache.set(sectorKey, sectorId);
    }
    const prevMeta =
      existing?.profileMeta && typeof existing.profileMeta === "object" && !Array.isArray(existing.profileMeta)
        ? (existing.profileMeta as Record<string, unknown>)
        : {};
    const legalName = chooseCompanyName(
      typeof prevMeta.legalName === "string" ? prevMeta.legalName : existing?.name,
      quote.name,
      ticker
    );
    const profileMeta: Prisma.InputJsonValue = {
      ...prevMeta,
      legalName,
      ...(quote.board ? { board: quote.board } : {}),
      source: "NGX_OFFICIEL",
    };
    if (!existing) {
      const created = await db.company.create({
        data: {
          exchange: "NGX",
          currency: currencyForExchange("NGX"),
          ticker,
          name: chooseCompanyName(null, quote.name, ticker),
          countryId: country.id,
          sectorId,
          color: colorForTicker(ticker),
          profileMeta,
        },
      });
      companyIdByTicker.set(ticker, created.id);
      upserted++;
      continue;
    }
    const nextName = chooseCompanyName(existing.name, quote.name, ticker);
    const unchanged =
      nextName === existing.name &&
      sectorId === existing.sectorId &&
      existing.currency === "NGN" &&
      JSON.stringify(profileMeta) === JSON.stringify(prevMeta);
    if (!unchanged) {
      await db.company.update({
        where: { id: existing.id },
        data: { name: nextName, sectorId, currency: "NGN", profileMeta },
      });
    }
    companyIdByTicker.set(ticker, existing.id);
    upserted++;
  }

  return { companyIdByTicker, collisions, upserted };
}

/**
 * Veille de cote NGX (ajout t435u). La création des fiches reste celle de
 * `upsertNgxListings` (comportement historique) ; on ajoute les alertes :
 * nouvelle cotation, changement de symbole probable, absence / radiation probable.
 */
export async function watchNgxListings(
  db: PrismaClient,
  quotes: NgxListingQuote[],
  session: string,
  before: ReadonlyArray<{ id: string; ticker: string; name: string; isActive: boolean; profileMeta: unknown }>,
  collisions: ReadonlySet<string>,
): Promise<ListingEvent[]> {
  const watch = marketListingWatch("NGX");
  const official = quotes.map((q) => ({ ticker: q.symbol.toUpperCase(), name: q.name }));
  const diff = diffListings(official, before.map(toKnownListing), { minCoverageRatio: watch.minCoverageRatio });
  const events: ListingEvent[] = [];
  for (const row of diff.added) {
    if (collisions.has(row.ticker)) continue;
    events.push({ kind: "created", market: "NGX", ticker: row.ticker, name: row.name, detail: "fiche de base créée depuis la liste officielle" });
  }
  for (const r of diff.renamed) {
    events.push({
      kind: "created",
      market: "NGX",
      ticker: r.to,
      name: r.name,
      detail: `fiche créée ; ancien symbole probable ${r.from} (ajouter un alias dans NGX_TICKER_ALIASES si confirmé)`,
    });
  }
  events.push(
    ...(await applyListingWatch(db, {
      market: "NGX",
      session: session.slice(0, 10),
      diff,
      companies: before,
      presentTickers: new Set(official.map((o) => o.ticker)),
      delistAlertSessions: watch.delistAlertSessions,
    })),
  );
  await notifyListingEvents("NGX", events);
  return events;
}

export async function persistNgxQuotes(
  db: PrismaClient,
  quotes: NgxListingQuote[],
  companyIdByTicker: Map<string, string>,
  fetchedAt: string
): Promise<number> {
  const raw: RawPriceQuote[] = [];
  for (const quote of quotes) {
    if (!companyIdByTicker.has(quote.symbol.toUpperCase())) continue;
    raw.push({
      ticker: quote.symbol.toUpperCase(),
      closePrice: quote.close,
      volume: quote.volume,
      source: "NGX_OFFICIEL",
      date: quote.tradeDate,
      fetchedAt,
      changePercent: quote.changePercent,
      prevClose: quote.prevClose,
    });
  }
  if (raw.length === 0) return 0;
  const { reconciled } = reconcilePriceBatch(raw);
  const result = await persistPriceQuotes(db, raw, reconciled, companyIdByTicker, {
    collar: collarConfigForExchange("NGX"),
    collarLabel: "NGX (~±10 %)",
  });
  return result.upserted;
}

export async function persistNgxIndices(db: PrismaClient, snapshot: {
  printDate: string;
  asi: { code: string; name: string; value: number; changePercent: number | null };
  indices: { code: string; name: string; value: number; changePercent: number | null }[];
}, fetchedAt: string): Promise<number> {
  const prints = [snapshot.asi, ...snapshot.indices].filter((row) => row.code.startsWith("NGX") && row.value > 0);
  for (const row of prints) {
    await db.marketIndex.upsert({
      where: { code: row.code },
      update: { exchange: "NGX", currency: "NGN" },
      create: { code: row.code, name: row.name, exchange: "NGX", currency: "NGN" },
    });
  }
  const raw: RawIndexQuote[] = prints.map((row) => ({
    code: row.code,
    label: row.name,
    value: row.value,
    changePercent: row.changePercent,
    source: "NGX_OFFICIEL",
    date: snapshot.printDate,
    fetchedAt,
  }));
  if (raw.length === 0) return 0;
  await persistIndexQuotes(db, raw, reconcileIndexBatch(raw));
  return raw.length;
}

export async function runNgxDailyIngest(options: NgxIngestOptions = {}): Promise<NgxIngestSummary> {
  const db = options.db ?? prisma;
  const started = Date.now();
  const deadline = options.budgetMs != null ? started + options.budgetMs : undefined;
  const summary: NgxIngestSummary = {
    status: "FAILED",
    quotes: 0,
    indices: 0,
    companiesUpserted: 0,
    collisions: [],
    fxStored: false,
    chartsUpdated: 0,
    kind: null,
    caughtUp: [],
    errors: [],
  };

  let logId: string | null = null;
  try {
    const log = await db.ingestionLog.create({
      data: { source: "NGX_OFFICIEL", status: IngestionStatus.RUNNING },
    });
    logId = log.id;
  } catch (err) {
    summary.errors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    const existing = await db.company.findMany({
      where: { exchange: "NGX" },
      select: { id: true, ticker: true, name: true, profileMeta: true },
    });
    const named = ngxNamedListings(existing);
    const loaded = await loadNgxEquities({
      now: options.now,
      deadlineMs: deadline,
      listings: named,
      walkbackDays: 6,
    });
    if (!loaded.ok) {
      summary.errors.push(...loaded.warnings);
      await sendIngestionAlert({
        severity: "critical",
        title: "NGX — cours du jour indisponibles",
        message: loaded.warnings.join(" | ") || "JSON et PDF officiels en échec",
      });
    } else {
      if (loaded.kind !== "json") {
        summary.errors.push(...loaded.warnings);
        await sendIngestionAlert({
          severity: "warning",
          title: "NGX — repli PDF",
          message: `${loaded.kind} ${loaded.date} (${loaded.quotes.length} titres). ${loaded.warnings.join(" | ")}`,
        });
      }
      summary.kind = loaded.kind;
      // Veille de cote : seule la liste JSON est complète (les PDF de repli peuvent l'être moins).
      const watchBefore =
        loaded.kind === "json" && getConnectorFeatureFlags().listingWatch
          ? await db.company
              .findMany({
                where: { exchange: "NGX" },
                select: { id: true, ticker: true, name: true, isActive: true, profileMeta: true },
              })
              .catch(() => null)
          : null;
      const upserted = await upsertNgxListings(db, loaded.quotes);
      summary.companiesUpserted = upserted.upserted;
      summary.collisions = upserted.collisions;
      if (upserted.collisions.length > 0) {
        await sendIngestionAlert({
          severity: "warning",
          title: "NGX — ticker déjà utilisé sur une autre place",
          message: upserted.collisions.join(", "),
        });
      }
      if (watchBefore) {
        try {
          const events = await watchNgxListings(db, loaded.quotes, loaded.date, watchBefore, new Set(upserted.collisions));
          summary.listingEvents = events.length;
        } catch (err) {
          summary.errors.push(`veille de cote : ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      summary.quotes = await persistNgxQuotes(db, loaded.quotes, upserted.companyIdByTicker, new Date().toISOString());
      // Avant toute évaluation d'alertes : le cours affiché suit celui des notifications.
      if (summary.quotes > 0) revalidateQuotesAfterWrite({ markets: ["NGX"] });
      log(options, `${summary.quotes} cours ${loaded.kind} ${loaded.date}`);
    }

    if (deadline == null || Date.now() < deadline - 4_000) {
      const cover = await loadNgxCover({ now: options.now, deadlineMs: deadline, walkbackDays: 6 });
      if (cover.ok) {
        summary.indices = await persistNgxIndices(db, cover.snapshot, new Date().toISOString());
        log(options, `${summary.indices} indices au ${cover.snapshot.printDate}`);
      } else {
        summary.errors.push(...cover.warnings, "couverture d'indices introuvable");
      }
    }

    if (deadline == null || Date.now() < deadline - 2_000) {
      const rate = await fetchEurNgnRate(options.now);
      if (rate) {
        await upsertEurNgnRate(db, rate);
        summary.fxStored = true;
      } else {
        summary.errors.push("taux EUR→NGN indisponible");
      }
    }

    // Rattrapage : une séance ratée (cron hors délai, JSON resté sur la veille,
    // PDF publié tard) n'était jamais reprise — le run suivant ne lit que la
    // dernière séance. On relit les séances récentes absentes ou partielles.
    if (loaded.ok) {
      try {
        summary.caughtUp = await catchUpRecentNgxSessions(db, {
          latestIso: loaded.date,
          deadline,
          listings: named,
          companyIdByTicker: new Map(existing.map((row) => [row.ticker.toUpperCase(), row.id])),
          logger: options.logger,
        });
      } catch (err) {
        summary.errors.push(`rattrapage : ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (options.refreshCharts !== false && (deadline == null || Date.now() < deadline - 3_000)) {
      const left = deadline != null ? deadline - Date.now() : 12_000;
      const charts = await refreshChartSeries(
        { exchange: "NGX", timeBudgetMs: Math.max(3_000, Math.min(12_000, left)), logger: options.logger },
        db
      );
      summary.chartsUpdated = charts.companiesUpdated + charts.indicesUpdated;
    }

    summary.status = summary.quotes > 0 ? (summary.errors.length ? "PARTIAL" : "SUCCESS") : "FAILED";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    summary.errors.push(message);
    summary.status = summary.quotes > 0 ? "PARTIAL" : "FAILED";
    await sendIngestionAlert({
      severity: "critical",
      title: "NGX — erreur d'ingestion",
      message,
    });
  }

  if (logId) {
    await db.ingestionLog
      .update({
        where: { id: logId },
        data: {
          status: IngestionStatus[summary.status],
          finishedAt: new Date(),
          recordsInserted: summary.quotes + summary.indices,
          recordsFailed: summary.errors.length,
          errors: summary.errors.length ? summary.errors : undefined,
          durationMs: Date.now() - started,
        },
      })
      .catch(() => undefined);
  }

  log(options, `fin status=${summary.status} quotes=${summary.quotes} indices=${summary.indices}`);
  return summary;
}

/**
 * Relit, derrière `latestIso`, les séances de semaine sans cours ou partielles
 * (< 90 % du volume des séances voisines) et les complète depuis les PDF
 * officiels. Additif : persistNgxQuotes ne fait qu'upserter des clôtures du
 * jour lu. Borné par `maxSessions` et le temps restant ; un jour férié (404)
 * est simplement passé.
 */
export async function catchUpRecentNgxSessions(
  db: PrismaClient,
  opts: {
    latestIso: string;
    deadline?: number;
    listings: NamedListing[];
    companyIdByTicker: Map<string, string>;
    lookbackWeekdays?: number;
    maxSessions?: number;
    logger?: (msg: string) => void;
  }
): Promise<string[]> {
  const lookback = opts.lookbackWeekdays ?? NGX_CATCH_UP_WEEKDAYS;
  const maxSessions = opts.maxSessions ?? NGX_CATCH_UP_MAX;
  const latest = opts.latestIso.slice(0, 10);
  const days = recentWeekdays(shiftIsoDate(latest, -1), lookback);
  if (days.length === 0 || maxSessions <= 0) return [];
  const oldest = days[days.length - 1]!;
  const counts = await ngxCanonicalCountsByDate(db, shiftIsoDate(oldest, -NGX_SESSION_WINDOW_DAYS), latest);
  const todo = days.filter((iso) => !sessionCompleteIn(counts, iso));
  const knownTickers = new Set(opts.companyIdByTicker.keys());
  const caughtUp: string[] = [];
  let attempts = 0;
  for (const iso of todo) {
    if (attempts >= maxSessions) break;
    if (opts.deadline != null && Date.now() > opts.deadline - CATCH_UP_MIN_MS) break;
    attempts++;
    const loaded = await loadNgxEquities({
      onlyDate: iso,
      allowJson: false,
      listings: opts.listings,
      deadlineMs: opts.deadline,
    });
    if (!loaded.ok) {
      (opts.logger ?? console.log)(`[ngx] rattrapage ${iso} : ${loaded.absent ? "absent (férié ?)" : loaded.warnings.join(" | ")}`);
      continue;
    }
    const aliased = applyNgxTickerAliases(loaded.quotes, knownTickers);
    const n = await persistNgxQuotes(db, aliased.quotes, opts.companyIdByTicker, new Date().toISOString());
    if (n > 0) caughtUp.push(iso);
    (opts.logger ?? console.log)(`[ngx] rattrapage ${iso} ${loaded.kind} ${n} cours`);
  }
  return caughtUp;
}
