// Référentiel GSE (phase 1.1) : fiches de base des titres de la Ghana Stock
// Exchange + veille de la liste officielle (nouvelles cotations, absences,
// changements de symbole).
//
// La GSE reste cachée (`live: false` dans le registre) : aucune page, aucun
// menu, aucune API ne lit ces lignes. Depuis la 1.2, `runGseDailyIngest`
// (run-gse-ingest.ts) l'appelle depuis le cron quotidien, derrière
// `INGESTION_ENABLE_GSE`, avant d'écrire les cours du jour.
//
// Fiche de base = nom, secteur, pays GH, devise GHS, couleur, date de cotation,
// `profileMeta` { source, legalName, board, instrumentType, listingStatus,
// gseSector, domicile?, issuedShares? }. Fondamentaux, dividendes, logos : phases 3.x.

import type { Prisma, PrismaClient } from "@prisma/client";
import { marketListingWatch, MARKET_REGISTRY } from "@/lib/markets/registry";
import { prisma } from "@/lib/prisma";
import { ensureCountry, ensureSectorNamed } from "./listings/ensure";
import { diffListings, type ListingDiff } from "./listings/listing-diff";
import { applyListingWatch, toKnownListing, type ListingEvent } from "./listings/listing-watch";
import { notifyListingEvents } from "./listings/notify";
import { loadGseReferential } from "./gse/load";
import type { GseSecurity } from "./gse/referential";
import type { GseDailyRow } from "./gse/official-list";
import { gseSectorSlug } from "./gse/sectors";
import { colorForTicker } from "./ngx/names";

const MARKET = "GSE" as const;

export const GSE_COUNTRY = { code: "GH", name: "Ghana", flagEmoji: "🇬🇭" } as const;

export interface GseCompanyPlan {
  ticker: string;
  name: string;
  sectorName: string;
  sectorSlug: string;
  isActive: boolean;
  listedSince: string | null;
  color: string;
  profileMeta: Record<string, unknown>;
}

function metaRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Fiche de base d'un titre GSE (pure). `prevMeta` est conservé (champs enrichis plus tard). */
export function planGseCompany(security: GseSecurity, prevMeta: unknown = null): GseCompanyPlan {
  const { classification } = security;
  const profileMeta: Record<string, unknown> = {
    ...metaRecord(prevMeta),
    source: MARKET_REGISTRY.GSE.dataSources.official,
    legalName: security.name,
    board: security.board,
    instrumentType: security.instrumentType,
    listingStatus: security.listingStatus,
    gseSector: classification.gseSector,
    ...(classification.domicile ? { domicile: classification.domicile } : {}),
    ...(security.issuedShares ? { issuedShares: security.issuedShares } : {}),
    ...(security.classified ? {} : { needsReview: "secteur non classé" }),
  };
  return {
    ticker: security.ticker,
    name: security.name,
    sectorName: classification.appSector,
    sectorSlug: gseSectorSlug(classification.appSector),
    // Coté (actif ou suspendu) = actif ; listé sans cours = inactif.
    isActive: security.listingStatus !== "NOT_QUOTED",
    listedSince: security.listedSince,
    color: colorForTicker(security.ticker),
    profileMeta,
  };
}

export interface UpsertGseOptions {
  /** `seed` : création sans plafond (premier chargement relu). `sync` : plafond du registre. */
  mode?: "seed" | "sync";
  dryRun?: boolean;
}

export interface UpsertGseResult {
  companyIdByTicker: Map<string, string>;
  created: GseCompanyPlan[];
  updated: string[];
  /** Nouveaux codes non créés (plafond, création désactivée). */
  skipped: GseSecurity[];
}

type Db = Pick<PrismaClient, "company" | "country" | "sector">;

export async function upsertGseListings(
  db: Db,
  securities: readonly GseSecurity[],
  options: UpsertGseOptions = {},
): Promise<UpsertGseResult> {
  const mode = options.mode ?? "sync";
  const watch = marketListingWatch(MARKET);
  const result: UpsertGseResult = { companyIdByTicker: new Map(), created: [], updated: [], skipped: [] };
  // Clé (place, ticker) : ETI / TOTAL existent aussi à la NGX, ce sont d'autres lignes.
  const existing = await db.company.findMany({
    where: { exchange: MARKET, ticker: { in: securities.map((s) => s.ticker) } },
    select: { id: true, ticker: true, name: true, sectorId: true, isActive: true, profileMeta: true, listedSince: true },
  });
  const byTicker = new Map(existing.map((row) => [row.ticker, row]));
  const newOnes = securities.filter((s) => !byTicker.has(s.ticker));
  const canCreate = mode === "seed" || (watch.autoCreate && newOnes.length <= watch.maxAutoCreatePerRun);

  const country = options.dryRun ? null : await ensureCountry(db, GSE_COUNTRY);
  const sectorIds = new Map<string, string>();
  const sectorId = async (plan: GseCompanyPlan) => {
    const cached = sectorIds.get(plan.sectorSlug);
    if (cached) return cached;
    const sector = await ensureSectorNamed(db, plan.sectorName, "gse-unclassified");
    sectorIds.set(plan.sectorSlug, sector.id);
    return sector.id;
  };

  for (const security of securities) {
    const row = byTicker.get(security.ticker);
    if (!row) {
      if (!canCreate) {
        result.skipped.push(security);
        continue;
      }
      const plan = planGseCompany(security);
      result.created.push(plan);
      if (options.dryRun || !country) continue;
      const created = await db.company.create({
        data: {
          exchange: MARKET,
          currency: MARKET_REGISTRY.GSE.currency.code,
          ticker: plan.ticker,
          name: plan.name,
          countryId: country.id,
          sectorId: await sectorId(plan),
          color: plan.color,
          isActive: plan.isActive,
          listedSince: plan.listedSince ? new Date(`${plan.listedSince}T00:00:00Z`) : null,
          profileMeta: plan.profileMeta as Prisma.InputJsonValue,
        },
      });
      result.companyIdByTicker.set(plan.ticker, created.id);
      continue;
    }
    result.companyIdByTicker.set(row.ticker, row.id);
    // Mise à jour minimale : statut de cotation, compartiment, type. Le nom et le
    // secteur en base priment (corrections manuelles possibles).
    const plan = planGseCompany(security, row.profileMeta);
    const prev = metaRecord(row.profileMeta);
    const nextMeta = { ...prev, listingStatus: plan.profileMeta.listingStatus, board: plan.profileMeta.board, instrumentType: plan.profileMeta.instrumentType };
    if (JSON.stringify(nextMeta) === JSON.stringify(prev)) continue;
    result.updated.push(row.ticker);
    if (options.dryRun) continue;
    await db.company.update({ where: { id: row.id }, data: { profileMeta: nextMeta as Prisma.InputJsonValue } });
  }
  return result;
}

export interface GseReferentialSummary {
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  session: string | null;
  securities: GseSecurity[];
  created: GseCompanyPlan[];
  updated: string[];
  skipped: string[];
  diff: ListingDiff | null;
  events: ListingEvent[];
  warnings: string[];
}

export interface GseReferentialOptions extends UpsertGseOptions {
  db?: PrismaClient;
  logger?: (msg: string) => void;
  /** Envoie les alertes au propriétaire (désactivé en dry-run). */
  notify?: boolean;
  /** Lignes de la table 39 déjà lues par l'appelant (cron 1.2) : pas de seconde requête. */
  daily?: GseDailyRow[];
}

/**
 * Lit la liste officielle, crée / met à jour les fiches de base, met à jour la
 * veille (absences, retours, changements de symbole) et alerte le propriétaire.
 */
export async function runGseReferentialSync(options: GseReferentialOptions = {}): Promise<GseReferentialSummary> {
  const db = options.db ?? prisma;
  const log = (msg: string) => (options.logger ?? console.log)(`[gse] ${msg}`);
  const loaded = await loadGseReferential({ daily: options.daily });
  const summary: GseReferentialSummary = {
    status: "FAILED",
    session: loaded.session,
    securities: loaded.securities,
    created: [],
    updated: [],
    skipped: [],
    diff: null,
    events: [],
    warnings: loaded.warnings,
  };
  if (!loaded.ok || !loaded.session) {
    log(`référentiel indisponible : ${loaded.warnings.join(" | ")}`);
    return summary;
  }

  const before = await db.company.findMany({
    where: { exchange: MARKET },
    select: { id: true, ticker: true, name: true, isActive: true, profileMeta: true },
  });
  const watch = marketListingWatch(MARKET);
  // Seuls les titres présents dans la séance comptent pour les absences.
  const quoted = loaded.securities.filter((s) => s.inDailyTable);
  const diff = diffListings(
    quoted.map((s) => ({ ticker: s.ticker, name: s.name })),
    before.map(toKnownListing),
    { minCoverageRatio: watch.minCoverageRatio },
  );
  summary.diff = diff;

  // Un symbole « renommé » n'est jamais créé : il attend un alias.
  const renamedTo = new Set(diff.renamed.map((r) => r.to));
  const toUpsert = loaded.securities.filter((s) => !renamedTo.has(s.ticker));
  const upserted = await upsertGseListings(db, toUpsert, { mode: options.mode, dryRun: options.dryRun });
  summary.created = upserted.created;
  summary.updated = upserted.updated;
  summary.skipped = upserted.skipped.map((s) => s.ticker);

  const events: ListingEvent[] = [];
  // Au premier chargement (aucune ligne GSE), pas d'alerte « nouvelle cotation » par titre.
  if (before.length > 0) {
    for (const plan of upserted.created) {
      events.push({ kind: "created", market: MARKET, ticker: plan.ticker, name: plan.name, detail: `${plan.profileMeta.board} · ${plan.sectorName}` });
    }
  }
  for (const s of upserted.skipped) {
    events.push({
      kind: "added_not_created",
      market: MARKET,
      ticker: s.ticker,
      name: s.name,
      detail: watch.autoCreate ? `plafond de ${watch.maxAutoCreatePerRun} créations par run dépassé` : "création automatique désactivée",
    });
  }
  events.push(
    ...(await applyListingWatch(db, {
      market: MARKET,
      session: loaded.session,
      diff,
      companies: before,
      presentTickers: new Set(quoted.map((s) => s.ticker)),
      delistAlertSessions: watch.delistAlertSessions,
      dryRun: options.dryRun,
    })),
  );
  summary.events = events;
  if (options.notify !== false && !options.dryRun) await notifyListingEvents(MARKET, events);
  summary.status = loaded.warnings.length > 0 ? "PARTIAL" : "SUCCESS";
  log(
    `séance ${loaded.session} : ${loaded.securities.length} titres, ${upserted.created.length} créé(s), ${upserted.updated.length} mis à jour, ${events.length} événement(s)`,
  );
  return summary;
}
