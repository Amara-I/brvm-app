// Veille de liste officielle : état persistant + événements (ajout t435u).
//
// L'état vit dans `companies.profile_meta.listingWatch` (aucune table ni
// migration) : séances d'absence consécutives, dernière séance vue, alerte
// « radiation probable » déjà envoyée, symbole suspecté en cas de changement.
// La société n'est JAMAIS désactivée automatiquement : `is_active` reste une
// décision humaine (radiation confirmée par communiqué).

import type { Prisma, PrismaClient } from "@prisma/client";
import type { MarketCode } from "@/lib/markets/registry";
import type { KnownListing, ListingDiff, ListingWatchState } from "./listing-diff";

export type ListingEventKind =
  /** Fiche de base créée automatiquement. */
  | "created"
  /** Nouveau symbole non créé (création désactivée, plafond atteint, données incomplètes). */
  | "added_not_created"
  /** Changement de symbole probable : alias à ajouter, rien n'est créé. */
  | "renamed"
  /** Première séance d'absence. */
  | "missing"
  /** Seuil de séances d'absence atteint : radiation / suspension probable. */
  | "delist_probable"
  /** Titre absent revenu (ou société inactive de nouveau cotée). */
  | "reappeared";

export interface ListingEvent {
  kind: ListingEventKind;
  market: MarketCode;
  ticker: string;
  name?: string;
  detail?: string;
}

export interface WatchStepResult {
  state: ListingWatchState;
  /** Événement de transition à notifier (null = rien de nouveau). */
  event: "missing" | "delist_probable" | "reappeared" | null;
  changed: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function readWatchState(profileMeta: unknown): ListingWatchState | null {
  const watch = asRecord(profileMeta).listingWatch;
  return watch && typeof watch === "object" ? (watch as ListingWatchState) : null;
}

/**
 * Transition d'état pour une séance. Idempotent par séance : relancer le cron
 * le même jour ne recompte pas l'absence (`lastChecked`).
 */
export function stepWatchState(
  prev: ListingWatchState | null | undefined,
  present: boolean,
  session: string,
  delistAlertSessions: number,
): WatchStepResult {
  const base = { ...(prev ?? {}) } as ListingWatchState;
  if (present) {
    // Titre présent sans absence en cours : aucune écriture (pas d'UPDATE quotidien par société).
    if ((base.missingSessions ?? 0) === 0 && !base.missingSince) return { state: base, event: null, changed: false };
    const next: ListingWatchState = {
      lastSeen: session,
      lastChecked: session,
      ...(base.suspectedNewSymbol ? { suspectedNewSymbol: base.suspectedNewSymbol } : {}),
      ...(base.inactiveNotified ? { inactiveNotified: true } : {}),
    };
    return { state: next, event: "reappeared", changed: true };
  }
  if (base.lastChecked === session) return { state: base, event: null, changed: false };
  const missingSessions = (base.missingSessions ?? 0) + 1;
  const next: ListingWatchState = {
    ...base,
    missingSince: base.missingSince ?? session,
    missingSessions,
    lastChecked: session,
  };
  let event: WatchStepResult["event"] = null;
  if (missingSessions === 1) event = "missing";
  if (missingSessions >= delistAlertSessions && !base.delistAlerted) {
    next.delistAlerted = true;
    event = "delist_probable";
  }
  return { state: next, event, changed: true };
}

export interface ApplyListingWatchInput {
  market: MarketCode;
  /** Séance de la liste officielle (YYYY-MM-DD). */
  session: string;
  diff: ListingDiff;
  /** Sociétés de la place en base, avec id et profileMeta. */
  companies: ReadonlyArray<{ id: string; ticker: string; name: string; isActive: boolean; profileMeta: unknown }>;
  /** Tickers présents dans la liste officielle (alias appliqués). */
  presentTickers: ReadonlySet<string>;
  delistAlertSessions: number;
  /** N'écrit rien : renvoie seulement les événements. */
  dryRun?: boolean;
}

/** Société en base → entrée `KnownListing` pour `diffListings`. */
export function toKnownListing(row: { ticker: string; name: string; isActive: boolean; profileMeta: unknown }): KnownListing {
  return { ticker: row.ticker, name: row.name, isActive: row.isActive, watch: readWatchState(row.profileMeta) };
}

/**
 * Met à jour `profileMeta.listingWatch` des sociétés de la place et renvoie
 * les événements de transition (absences, retours, changements de symbole).
 * Les créations (`created` / `added_not_created`) sont produites par l'appelant.
 */
export async function applyListingWatch(
  db: Pick<PrismaClient, "company">,
  input: ApplyListingWatchInput,
): Promise<ListingEvent[]> {
  const events: ListingEvent[] = [];
  const renamedFrom = new Map(input.diff.renamed.map((r) => [r.from, r]));
  const judgeAbsences = !input.diff.coverageTooLow;

  for (const row of input.companies) {
    const ticker = row.ticker.toUpperCase();
    const present = input.presentTickers.has(ticker);
    if (!present && !row.isActive) continue;
    if (!present && !judgeAbsences) continue;
    const prev = readWatchState(row.profileMeta) as ListingWatchState | null;
    const step = stepWatchState(prev, present, input.session, input.delistAlertSessions);
    const rename = renamedFrom.get(row.ticker);
    let state = step.state;
    let changed = step.changed;
    if (rename && state.suspectedNewSymbol !== rename.to) {
      state = { ...state, suspectedNewSymbol: rename.to };
      changed = true;
      events.push({
        kind: "renamed",
        market: input.market,
        ticker: row.ticker,
        name: row.name,
        detail: `nouveau symbole officiel probable : ${rename.to} (similarité ${rename.similarity})`,
      });
    }
    if (step.event === "missing" && !rename) {
      events.push({ kind: "missing", market: input.market, ticker: row.ticker, name: row.name, detail: `absent de la liste officielle du ${input.session}` });
    } else if (step.event === "delist_probable" && !rename) {
      events.push({
        kind: "delist_probable",
        market: input.market,
        ticker: row.ticker,
        name: row.name,
        detail: `absent depuis le ${state.missingSince} (${state.missingSessions} séances) : radiation ou suspension probable`,
      });
    } else if (step.event === "reappeared") {
      events.push({ kind: "reappeared", market: input.market, ticker: row.ticker, name: row.name, detail: "de nouveau dans la liste officielle" });
    }
    if (present && !row.isActive && !state.inactiveNotified) {
      state = { ...state, inactiveNotified: true };
      changed = true;
      events.push({
        kind: "reappeared",
        market: input.market,
        ticker: row.ticker,
        name: row.name,
        detail: "société inactive en base mais cotée dans la liste officielle",
      });
    }
    if (!changed || input.dryRun) continue;
    const meta = { ...asRecord(row.profileMeta), listingWatch: state } as unknown as Prisma.InputJsonValue;
    await db.company.update({ where: { id: row.id }, data: { profileMeta: meta } });
  }
  return events;
}
