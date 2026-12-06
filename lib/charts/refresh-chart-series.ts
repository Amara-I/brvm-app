// Rebuild des séries précalculées (`chart_series`) après upserts de cours.
// Lecture graphes / sparklines : 1 ligne JSON au lieu de scanner price_history.

import { onLiveExchanges } from "@/lib/markets/listing-scope";
import type { DbMarketCode, LiveMarketCode } from "@/lib/markets/registry";
import { chartSeriesUniqueWhere, listingMapKey } from "@/lib/markets/company-lookup";
import { Prisma } from "@prisma/client";
import type { ExchangeCode, PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { isMissingDatabaseObject } from "../db/is-database-unavailable";
import { dedupeChartPointsByDay, type ChartClosePoint } from "./indicators";
import {
  CHART_SERIES_RANGE_KEYS,
  buildChartSeriesMeta,
  fingerprintForSeries,
  fromCompactPoints,
  sliceForCacheRange,
  toCompactPoints,
  type ChartSeriesKindCode,
  type ChartSeriesMetaPayload,
  type ChartSeriesRangeKey,
} from "./chart-series-cache";
import { presentCompanyCloses } from "../corporate-actions/present-series";
import { adjustSeries, adjustmentFingerprint } from "../corporate-actions/adjust";
import { actionsByTicker } from "../corporate-actions/load";
import type { AdjustmentAction } from "../corporate-actions/types";

export interface RefreshChartSeriesOptions {
  symbols?: string[];
  kinds?: ChartSeriesKindCode[];
  /**
   * Sans symboles explicites, seules les séries de cette place sont reconstruites
   * (défaut BRVM). Une place cachée (GSE) peut être reconstruite : les lecteurs
   * (API, catalogue, pages) sont bornés aux places live.
   */
  exchange?: DbMarketCode;
  timeBudgetMs?: number;
  /** Ne traite que les symboles strictement après celui-ci (reprise). */
  after?: string;
  /** Reconstruit toutes les séries ciblées, même si le cache semble à jour. */
  force?: boolean;
  /**
   * Reconstruit aussi une série dont le cache a moins de points que
   * price_history / market_index_values (historique chargé après coup).
   * Défaut : actif pour NGX, inactif pour BRVM.
   */
  depthCheck?: boolean;
  logger?: (msg: string) => void;
}

export interface RefreshChartSeriesSummary {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  incomplete: boolean;
  nextSymbol: string | null;
  companiesUpdated: number;
  indicesUpdated: number;
  rowsUpserted: number;
  skippedMissingTable: boolean;
}

function log(opts: RefreshChartSeriesOptions, msg: string): void {
  (opts.logger ?? console.log)(msg);
}

function timeLeft(startedAt: number, budgetMs: number | undefined): number {
  if (budgetMs == null || budgetMs <= 0) return Number.POSITIVE_INFINITY;
  return budgetMs - (Date.now() - startedAt);
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function loadCanonicalCompanyCloses(
  db: PrismaClient,
  companyId: string
): Promise<{ points: ChartClosePoint[]; sources: string[] }> {
  const now = Date.now();
  const rows = await db.priceHistory.findMany({
    where: { companyId, isCanonical: true },
    orderBy: { date: "asc" },
    select: { date: true, closePrice: true, volume: true, source: true },
  });
  const byDay = new Map<string, ChartClosePoint & { source: string }>();
  for (const p of rows) {
    if (p.date.getTime() > now) continue;
    const time = isoDate(p.date);
    byDay.set(time, {
      time,
      value: Number(p.closePrice),
      volume: p.volume !== null ? Number(p.volume) : null,
      source: p.source,
    });
  }
  const ordered = [...byDay.values()].sort((a, b) => a.time.localeCompare(b.time));
  return {
    points: ordered.map(({ time, value, volume }) => ({ time, value, volume })),
    sources: [...new Set(ordered.map((p) => p.source))],
  };
}

export async function loadCanonicalIndexCloses(
  db: PrismaClient,
  marketIndexId: string
): Promise<{ points: ChartClosePoint[]; sources: string[] }> {
  const now = Date.now();
  const rows = await db.marketIndexValue.findMany({
    where: { marketIndexId, isCanonical: true },
    orderBy: { date: "asc" },
    select: { date: true, value: true, volume: true, source: true },
  });
  const byDay = new Map<string, ChartClosePoint & { source: string }>();
  for (const p of rows) {
    if (p.date.getTime() > now) continue;
    const time = isoDate(p.date);
    byDay.set(time, {
      time,
      value: Number(p.value),
      volume: p.volume !== null ? Number(p.volume) : null,
      source: p.source,
    });
  }
  const ordered = [...byDay.values()].sort((a, b) => a.time.localeCompare(b.time));
  return {
    points: ordered.map(({ time, value, volume }) => ({ time, value, volume })),
    sources: [...new Set(ordered.map((p) => p.source))],
  };
}

async function upsertRangeRows(opts: {
  db: PrismaClient;
  kind: ChartSeriesKindCode;
  symbol: string;
  companyId: string | null;
  /** Place de la série (clé d'unicité avec kind/symbol/range). Défaut BRVM. */
  exchange?: ExchangeCode;
  full: ChartClosePoint[];
  sources: string[];
  adjustmentFingerprint?: string;
}): Promise<number> {
  const { db, kind, symbol, companyId, full, sources } = opts;
  const exchange = opts.exchange ?? "BRVM";
  const meta: ChartSeriesMetaPayload = {
    ...buildChartSeriesMeta(full, sources),
    ...(opts.adjustmentFingerprint ? { adjustmentFingerprint: opts.adjustmentFingerprint } : {}),
  };
  const fingerprint = fingerprintForSeries(full);
  // Pas d'`upsert` Prisma : il se traduit par `INSERT … ON CONFLICT (exchange,
  // kind, symbol, range_key)`, qui exige l'index de la migration 0.2. Lire les
  // ids existants puis `update`/`create` fonctionne avant comme après la
  // migration (expand/contract) et garde la clé (place, symbole, fenêtre).
  const existing = await db.chartSeries.findMany({
    where: { exchange, kind, symbol, rangeKey: { in: [...CHART_SERIES_RANGE_KEYS] } },
    select: { id: true, rangeKey: true },
  });
  const idByRange = new Map(existing.map((row) => [row.rangeKey, row.id] as const));
  // Fenêtres en parallèle : 7 aller-retours séquentiels par titre coûtent cher
  // quand la base est distante (le pool Prisma borne la concurrence réelle).
  await Promise.all(
    CHART_SERIES_RANGE_KEYS.map(async (rangeKey) => {
      const slice = sliceForCacheRange(full, rangeKey);
      const first = slice[0]?.time ?? null;
      const last = slice[slice.length - 1]?.time ?? null;
      const data = {
        exchange,
        companyId,
        points: toCompactPoints(slice) as unknown as Prisma.InputJsonValue,
        pointCount: slice.length,
        firstDate: first ? new Date(`${first}T00:00:00.000Z`) : null,
        lastDate: last ? new Date(`${last}T00:00:00.000Z`) : null,
        fingerprint,
        meta: meta as unknown as Prisma.InputJsonValue,
        builtAt: new Date(),
      };
      const id = idByRange.get(rangeKey);
      if (id) await db.chartSeries.update({ where: { id }, data });
      else await db.chartSeries.create({ data: { kind, symbol, rangeKey, ...data } });
    })
  );
  const upserted = CHART_SERIES_RANGE_KEYS.length;
  return upserted;
}

export async function readCachedChartSeries(
  db: PrismaClient,
  kind: ChartSeriesKindCode,
  symbol: string,
  rangeKey: ChartSeriesRangeKey,
  /** Place de la série : ETI NGX et ETI GSE sont deux lignes distinctes. Défaut BRVM. */
  exchange: ExchangeCode = "BRVM"
): Promise<{ points: ChartClosePoint[]; meta: ChartSeriesMetaPayload | null; fingerprint: string } | null> {
  try {
    const row = await db.chartSeries.findUnique({
      where: chartSeriesUniqueWhere(exchange, kind, symbol, rangeKey),
      select: { points: true, meta: true, fingerprint: true, pointCount: true },
    });
    if (!row || row.pointCount === 0) return null;
    const points = fromCompactPoints(row.points);
    if (points.length === 0) return null;
    const meta = (row.meta ?? null) as ChartSeriesMetaPayload | null;
    return { points, meta, fingerprint: row.fingerprint };
  } catch (err) {
    if (isMissingDatabaseObject(err)) return null;
    throw err;
  }
}

export async function readCachedSparkSeriesByTicker(
  db: PrismaClient = prisma
): Promise<Record<string, ChartClosePoint[]> | null> {
  try {
    const rows = await db.chartSeries.findMany({
      where: { kind: "COMPANY", rangeKey: "SPARK", exchange: "BRVM", company: { exchange: "BRVM" } },
      select: { symbol: true, points: true, pointCount: true, meta: true },
    });
    if (rows.length === 0) return null;
    const byTicker = await actionsByTicker("BRVM");
    const out: Record<string, ChartClosePoint[]> = {};
    for (const row of rows) {
      if (row.pointCount === 0) continue;
      const actions = byTicker.get(row.symbol) ?? [];
      const fp = adjustmentFingerprint(actions);
      const meta = (row.meta ?? null) as ChartSeriesMetaPayload | null;
      const points = fromCompactPoints(row.points);
      out[row.symbol] = meta?.adjustmentFingerprint === fp ? points : adjustSeries(points, actions);
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch (err) {
    if (isMissingDatabaseObject(err)) return null;
    throw err;
  }
}

/** Série à reconstruire : cache absent, plus vieux que la clôture, ou fractionnement non appliqué. */
export function chartSeriesNeedsRebuild(input: {
  cacheLastDate: string | null;
  latestCloseDate: string | null;
  cacheFingerprint: string | null | undefined;
  actionsFingerprint: string;
  /** Points de la ligne MAX en cache. */
  cachePoints?: number | null;
  /** Jours canoniques distincts en base. Renseignés seulement si le contrôle de profondeur est actif. */
  canonicalDays?: number | null;
}): boolean {
  if (!input.latestCloseDate) return !input.cacheLastDate;
  if (!input.cacheLastDate || input.latestCloseDate > input.cacheLastDate) return true;
  // Même dernière date mais historique plus profond en base (backfill) : le cache est incomplet.
  if (input.canonicalDays != null && (input.cachePoints ?? 0) < input.canonicalDays) return true;
  if (input.actionsFingerprint === "none") return false;
  return (input.cacheFingerprint ?? null) !== input.actionsFingerprint;
}

/**
 * Ajoute les dernières clôtures brutes à une série en cache.
 * Empreinte identique : les points déjà ajustés ne sont pas redivisés.
 * Empreinte absente ou différente : la série en cache est traitée comme brute.
 */
export function mergeTipPoints(opts: {
  cached: ChartClosePoint[];
  cachedFingerprint: string | null | undefined;
  newRaw: ChartClosePoint[];
  contextRaw: ChartClosePoint[];
  actions: AdjustmentAction[];
}): { points: ChartClosePoint[]; fingerprint: string } {
  const fp = adjustmentFingerprint(opts.actions);
  const matches = opts.cachedFingerprint === fp || (opts.cachedFingerprint == null && fp === "none");
  if (!matches) {
    return {
      points: adjustSeries(dedupeChartPointsByDay([...opts.cached, ...opts.newRaw]), opts.actions),
      fingerprint: fp,
    };
  }
  const adjusted = adjustSeries(dedupeChartPointsByDay([...opts.contextRaw, ...opts.newRaw]), opts.actions);
  const last = opts.cached[opts.cached.length - 1]?.time ?? "";
  const byDay = new Map(opts.cached.map((point) => [point.time.slice(0, 10), point]));
  for (const point of adjusted) {
    if (!last || point.time >= last) byDay.set(point.time.slice(0, 10), point);
  }
  return {
    points: [...byDay.values()].sort((a, b) => a.time.localeCompare(b.time)),
    fingerprint: fp,
  };
}

/**
 * Vrai si la dernière séance du cache a été corrigée en base (même date, autre cours) :
 * ex. cours intrajournalier enregistré par « Actualiser », remplacé ensuite par la
 * clôture officielle. Sans ce test, le tip ne réécrivait que les séances NOUVELLES.
 */
export function tipLastDayCorrected(
  cached: readonly ChartClosePoint[],
  raw: readonly ChartClosePoint[],
  actions: AdjustmentAction[]
): boolean {
  const last = cached[cached.length - 1];
  if (!last) return false;
  const day = last.time.slice(0, 10);
  const rawLast = raw.find((point) => point.time.slice(0, 10) === day);
  if (!rawLast || !(rawLast.value > 0)) return false;
  const adjusted = adjustSeries([{ time: day, value: rawLast.value, volume: rawLast.volume }], actions)[0];
  if (!adjusted) return false;
  return Math.abs(adjusted.value - last.value) > 1e-6;
}

function shiftIsoDate(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function loadClosesSince(
  db: PrismaClient,
  kind: ChartSeriesKindCode,
  id: string,
  sinceIso: string
): Promise<ChartClosePoint[]> {
  const since = new Date(`${sinceIso}T00:00:00.000Z`);
  const now = new Date();
  if (kind === "COMPANY") {
    const rows = await db.priceHistory.findMany({
      where: { companyId: id, isCanonical: true, date: { gte: since, lte: now } },
      orderBy: { date: "asc" },
      select: { date: true, closePrice: true, volume: true },
    });
    return rows.map((row) => ({
      time: isoDate(row.date),
      value: Number(row.closePrice),
      volume: row.volume != null ? Number(row.volume) : null,
    }));
  }
  const rows = await db.marketIndexValue.findMany({
    where: { marketIndexId: id, isCanonical: true, date: { gte: since, lte: now } },
    orderBy: { date: "asc" },
    select: { date: true, value: true, volume: true },
  });
  return rows.map((row) => ({
    time: isoDate(row.date),
    value: Number(row.value),
    volume: row.volume != null ? Number(row.volume) : null,
  }));
}

export interface TipChartSeriesOptions {
  companyTickers?: string[];
  /** Place des `companyTickers` (le ticker n'est unique que par place). Défaut BRVM. */
  exchange?: LiveMarketCode;
  indexCodes?: string[];
  timeBudgetMs?: number;
  logger?: (msg: string) => void;
}

/** Incrémental : seules les séances après `lastDate` du cache, fractionnement appliqué. */
export async function tipLatestChartPoints(
  options: TipChartSeriesOptions = {},
  db: PrismaClient = prisma
): Promise<RefreshChartSeriesSummary> {
  const startedAtMs = Date.now();
  const startedAt = new Date();
  let companiesUpdated = 0;
  let indicesUpdated = 0;
  let rowsUpserted = 0;
  let incomplete = false;
  let nextSymbol: string | null = null;
  let skippedMissingTable = false;
  const logTip = (msg: string) => (options.logger ?? console.log)(msg);

  const companies = [...new Set((options.companyTickers ?? []).map((t) => t.toUpperCase()))].sort();
  const indices = [...new Set((options.indexCodes ?? []).map((t) => t.toUpperCase()))].sort();

  try {
    const tipExchange = options.exchange ?? "BRVM";
    const actionMap = companies.length > 0 ? await actionsByTicker(tipExchange) : new Map();
    const companyRows = companies.length
      ? await db.company.findMany({
          where: { isActive: true, exchange: tipExchange, ticker: { in: companies } },
          select: { id: true, ticker: true, exchange: true },
        })
      : [];
    const companyByTicker = new Map(companyRows.map((row) => [row.ticker, row]));

    for (const ticker of companies) {
      if (timeLeft(startedAtMs, options.timeBudgetMs) < 400) {
        incomplete = true;
        nextSymbol = ticker;
        break;
      }
      const company = companyByTicker.get(ticker);
      if (!company) continue;
      const actions = actionMap.get(ticker) ?? [];
      const cached = await readCachedChartSeries(db, "COMPANY", ticker, "MAX", company.exchange);
      if (!cached) {
        logTip(`[charts] ${ticker} sans cache — pas de rebuild complet dans le cron`);
        continue;
      }
      const last = cached.points[cached.points.length - 1]?.time ?? null;
      const since = last ? shiftIsoDate(last, -8) : "1990-01-01";
      const raw = dedupeChartPointsByDay(await loadClosesSince(db, "COMPANY", company.id, since));
      const newer = last ? raw.some((point) => point.time > last) : raw.length > 0;
      const fp = adjustmentFingerprint(actions);
      const fpMismatch = (cached.meta?.adjustmentFingerprint ?? null) !== fp && fp !== "none";
      const lastDayCorrected = tipLastDayCorrected(cached.points, raw, actions);
      if (!newer && !fpMismatch && !lastDayCorrected) continue;
      const contextRaw = last ? raw.filter((point) => point.time <= last) : [];
      const newRaw = last ? raw.filter((point) => point.time > last) : raw;
      const merged = mergeTipPoints({
        cached: cached.points,
        cachedFingerprint: cached.meta?.adjustmentFingerprint,
        newRaw,
        contextRaw,
        actions,
      });
      const n = await upsertRangeRows({
        db,
        kind: "COMPANY",
        symbol: ticker,
        companyId: company.id,
        exchange: company.exchange,
        full: merged.points,
        sources: cached.meta?.sources ?? [],
        adjustmentFingerprint: merged.fingerprint,
      });
      rowsUpserted += n;
      companiesUpdated++;
    }

    if (!incomplete && indices.length > 0) {
      const indexRows = await db.marketIndex.findMany({
        where: { code: { in: indices } },
        select: { id: true, code: true, exchange: true },
      });
      const indexByCode = new Map(indexRows.map((row) => [row.code, row]));
      for (const code of indices) {
        if (timeLeft(startedAtMs, options.timeBudgetMs) < 400) {
          incomplete = true;
          nextSymbol = code;
          break;
        }
        const index = indexByCode.get(code);
        if (!index) continue;
        const cached = await readCachedChartSeries(db, "INDEX", code, "MAX", index.exchange);
        if (!cached) continue;
        const last = cached.points[cached.points.length - 1]?.time ?? null;
        const since = last ? shiftIsoDate(last, -8) : "1990-01-01";
        const raw = dedupeChartPointsByDay(await loadClosesSince(db, "INDEX", index.id, since));
        const newer = last ? raw.some((point) => point.time > last) : raw.length > 0;
        if (!newer && !tipLastDayCorrected(cached.points, raw, [])) continue;
        const merged = mergeTipPoints({
          cached: cached.points,
          cachedFingerprint: cached.meta?.adjustmentFingerprint ?? "none",
          newRaw: last ? raw.filter((point) => point.time > last) : raw,
          contextRaw: last ? raw.filter((point) => point.time <= last) : [],
          actions: [],
        });
        const n = await upsertRangeRows({
          db,
          kind: "INDEX",
          symbol: code,
          companyId: null,
          exchange: index.exchange,
          full: merged.points,
          sources: cached.meta?.sources ?? [],
          adjustmentFingerprint: merged.fingerprint,
        });
        rowsUpserted += n;
        indicesUpdated++;
      }
    }
  } catch (err) {
    if (isMissingDatabaseObject(err)) {
      skippedMissingTable = true;
      logTip("→ chart_series absent — skip tip");
    } else {
      throw err;
    }
  }

  const finishedAt = new Date();
  logTip(
    `✔ tip chart_series sociétés=${companiesUpdated} indices=${indicesUpdated} lignes=${rowsUpserted}` +
      (incomplete ? ` · suite=${nextSymbol}` : "")
  );
  return {
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAtMs,
    incomplete,
    nextSymbol,
    companiesUpdated,
    indicesUpdated,
    rowsUpserted,
    skippedMissingTable,
  };
}

async function keepStaleSymbols(
  db: PrismaClient,
  kind: ChartSeriesKindCode,
  symbols: Array<{ id: string; symbol: string; exchange: ExchangeCode }>,
  actionsFor: (row: { symbol: string; exchange: ExchangeCode }) => AdjustmentAction[],
  depthCheck = false,
  oldestFirst = false
): Promise<Array<{ id: string; symbol: string; exchange: ExchangeCode }>> {
  if (symbols.length === 0) return symbols;
  const names = [...new Set(symbols.map((row) => row.symbol))];
  const exchanges = [...new Set(symbols.map((row) => row.exchange))];
  const ids = symbols.map((row) => row.id);
  // Clé (place, symbole) : un ETI NGX ne doit pas masquer le cache d'un ETI GSE.
  const keyOf = (row: { symbol: string; exchange: string }) => listingMapKey(row.exchange, row.symbol);
  const caches = await db.chartSeries.findMany({
    where: { kind, rangeKey: "MAX", exchange: { in: exchanges }, symbol: { in: names } },
    select: { symbol: true, exchange: true, lastDate: true, meta: true, pointCount: true },
  });
  const cacheBySymbol = new Map(caches.map((row) => [keyOf(row), row]));
  // Lectures canoniques par id (société / indice) : jamais par symbole seul.
  const keyById = new Map(symbols.map((row) => [row.id, keyOf(row)] as const));
  let latest = new Map<string, string>();
  let days = new Map<string, number>();
  if (kind === "COMPANY") {
    const rows = await db.$queryRaw<Array<{ id: string; last_date: Date; days: number }>>`
      SELECT c.id AS id, MAX(ph.date) AS last_date, COUNT(DISTINCT ph.date) FILTER (WHERE ph.close_price > 0)::int AS days
      FROM "companies" c
      JOIN "price_history" ph ON ph.company_id = c.id
      WHERE ph.is_canonical = true
        AND ph.date <= CURRENT_DATE
        AND c.id IN (${Prisma.join(ids)})
      GROUP BY c.id
    `;
    latest = new Map(rows.map((row) => [keyById.get(row.id) ?? row.id, isoDate(row.last_date)]));
    days = new Map(rows.map((row) => [keyById.get(row.id) ?? row.id, row.days]));
  } else {
    const rows = await db.$queryRaw<Array<{ id: string; last_date: Date; days: number }>>`
      SELECT mi.id AS id, MAX(v.date) AS last_date, COUNT(DISTINCT v.date) FILTER (WHERE v.value > 0)::int AS days
      FROM "market_indices" mi
      JOIN "market_index_values" v ON v.market_index_id = mi.id
      WHERE v.is_canonical = true
        AND v.date <= CURRENT_DATE
        AND mi.id IN (${Prisma.join(ids)})
      GROUP BY mi.id
    `;
    latest = new Map(rows.map((row) => [keyById.get(row.id) ?? row.id, isoDate(row.last_date)]));
    days = new Map(rows.map((row) => [keyById.get(row.id) ?? row.id, row.days]));
  }
  const stale = symbols.filter((row) => {
    const key = keyOf(row);
    const cache = cacheBySymbol.get(key);
    const meta = (cache?.meta ?? null) as ChartSeriesMetaPayload | null;
    return chartSeriesNeedsRebuild({
      cacheLastDate: cache?.lastDate ? isoDate(cache.lastDate) : null,
      latestCloseDate: latest.get(key) ?? null,
      cacheFingerprint: meta?.adjustmentFingerprint,
      actionsFingerprint: adjustmentFingerprint(actionsFor(row)),
      cachePoints: cache?.pointCount ?? null,
      canonicalDays: depthCheck ? (days.get(key) ?? null) : null,
    });
  });
  if (!oldestFirst) return stale;
  const lastOf = (_symbol: string, row: { symbol: string; exchange: string }) => {
    const d = cacheBySymbol.get(keyOf(row))?.lastDate;
    return d ? isoDate(d) : "";
  };
  return orderOldestCacheFirst(stale, lastOf);
}

/**
 * Ordre de reconstruction : caches les plus anciens d'abord, puis ordre alphabétique.
 * Le cron NGX n'a que quelques secondes ; en ordre alphabétique pur, chaque nouvelle
 * séance relançait la tranche A–E et les derniers tickers (U–Z) n'étaient jamais repris
 * en semaine.
 */
export function orderOldestCacheFirst<T extends { symbol: string }>(
  rows: T[],
  lastDateOf: (symbol: string, row: T) => string
): T[] {
  return [...rows].sort((a, b) => {
    const da = lastDateOf(a.symbol, a);
    const db = lastDateOf(b.symbol, b);
    if (da !== db) return da < db ? -1 : 1;
    return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
  });
}

/** Sentinelle : `force` saute le filtre de fraîcheur. */
class ForceRebuild extends Error {}

export async function refreshChartSeries(
  options: RefreshChartSeriesOptions = {},
  db: PrismaClient = prisma
): Promise<RefreshChartSeriesSummary> {
  const startedAtMs = Date.now();
  const startedAt = new Date();
  const only = options.symbols?.map((s) => s.toUpperCase()).filter(Boolean);
  const kinds = new Set(options.kinds ?? ["COMPANY", "INDEX"]);
  let companiesUpdated = 0;
  let indicesUpdated = 0;
  let rowsUpserted = 0;
  let incomplete = false;
  let nextSymbol: string | null = null;
  let skippedMissingTable = false;

  const exchangeScope = options.exchange ?? (only?.length ? undefined : "BRVM");
  const force = options.force === true;
  // Places secondaires : historique chargé après coup (NGX, GSE 1.3).
  const depthCheck = options.depthCheck ?? (exchangeScope != null && exchangeScope !== "BRVM");

  try {
    if (kinds.has("COMPANY")) {
      const after = options.after?.toUpperCase() ?? "";
      let companies = await db.company.findMany({
        where: {
          isActive: true,
          // Sans périmètre : places live seulement (la GSE, cachée, n'a pas encore de séries).
          exchange: exchangeScope ?? onLiveExchanges(),
          ...(only?.length ? { ticker: { in: only } } : {}),
        },
        select: { id: true, ticker: true, exchange: true },
        orderBy: { ticker: "asc" },
      });
      if (after) companies = companies.filter((row) => row.ticker > after);
      try {
        if (force) throw new ForceRebuild();
        const actionMaps = new Map<string, Map<string, AdjustmentAction[]>>();
        for (const ex of new Set(companies.map((row) => row.exchange))) actionMaps.set(ex, await actionsByTicker(ex));
        const stale = await keepStaleSymbols(
          db,
          "COMPANY",
          companies.map((row) => ({ id: row.id, symbol: row.ticker, exchange: row.exchange })),
          (row) => actionMaps.get(row.exchange)?.get(row.symbol) ?? [],
          depthCheck,
          // Sans curseur de reprise : caches les plus anciens d'abord (pas de famine alphabétique).
          !after
        );
        const byId = new Map(companies.map((row) => [row.id, row] as const));
        companies = stale.flatMap((row) => {
          const co = byId.get(row.id);
          return co ? [co] : [];
        });
      } catch (err) {
        if (!(err instanceof ForceRebuild) && !isMissingDatabaseObject(err)) {
          log(options, `fraîcheur chart_series ignorée : ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      log(options, `→ Refresh chart_series — ${companies.length} société(s) à reconstruire`);
      for (const co of companies) {
        if (timeLeft(startedAtMs, options.timeBudgetMs) < 4_000) {
          incomplete = true;
          nextSymbol = co.ticker;
          log(options, `⏱ Budget atteint avant ${co.ticker}`);
          break;
        }
        const { points, sources } = await loadCanonicalCompanyCloses(db, co.id);
        const presented = await presentCompanyCloses(db, co.id, co.ticker, dedupeChartPointsByDay(points), co.exchange);
        const n = await upsertRangeRows({
          db,
          kind: "COMPANY",
          symbol: co.ticker,
          companyId: co.id,
          exchange: co.exchange,
          full: presented.points,
          sources,
          adjustmentFingerprint: presented.fingerprint,
        });
        rowsUpserted += n;
        companiesUpdated++;
      }
    }

    if (!incomplete && kinds.has("INDEX")) {
      const after = options.after?.toUpperCase() ?? "";
      let indices = await db.marketIndex.findMany({
        where: {
          ...(exchangeScope ? { exchange: exchangeScope } : {}),
          ...(only?.length ? { code: { in: only } } : {}),
        },
        select: { id: true, code: true, exchange: true },
        orderBy: { code: "asc" },
      });
      if (after && !kinds.has("COMPANY")) indices = indices.filter((row) => row.code > after);
      try {
        if (force) throw new ForceRebuild();
        const stale = await keepStaleSymbols(
          db,
          "INDEX",
          indices.map((row) => ({ id: row.id, symbol: row.code, exchange: row.exchange })),
          () => [],
          depthCheck
        );
        const staleIds = new Set(stale.map((row) => row.id));
        indices = indices.filter((row) => staleIds.has(row.id));
      } catch (err) {
        if (!(err instanceof ForceRebuild) && !isMissingDatabaseObject(err)) {
          log(options, `fraîcheur indices ignorée : ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      for (const idx of indices) {
        if (timeLeft(startedAtMs, options.timeBudgetMs) < 4_000) {
          incomplete = true;
          nextSymbol = idx.code;
          break;
        }
        const { points, sources } = await loadCanonicalIndexCloses(db, idx.id);
        const n = await upsertRangeRows({
          db,
          kind: "INDEX",
          symbol: idx.code,
          companyId: null,
          exchange: idx.exchange,
          full: dedupeChartPointsByDay(points),
          sources,
        });
        rowsUpserted += n;
        indicesUpdated++;
      }
    }
  } catch (err) {
    if (isMissingDatabaseObject(err)) {
      skippedMissingTable = true;
      log(options, "→ chart_series absent (migration non appliquée) — skip refresh");
    } else {
      throw err;
    }
  }

  const finishedAt = new Date();
  log(
    options,
    `✔ chart_series sociétés=${companiesUpdated} indices=${indicesUpdated} lignes=${rowsUpserted}` +
      (incomplete ? ` · suite=${nextSymbol}` : "")
  );
  return {
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAtMs,
    incomplete,
    nextSymbol,
    companiesUpdated,
    indicesUpdated,
    rowsUpserted,
    skippedMissingTable,
  };
}
