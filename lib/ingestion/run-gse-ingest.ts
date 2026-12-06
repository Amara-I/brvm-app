// Ingestion GSE (phase 1.2) : cours du jour, indices GSE-CI / GSE-FSI,
// capitalisation et taux EUR→GHS, depuis les tables officielles de gse.com.gh.
//
// - Appelée par le cron quotidien existant (`/api/cron/ingest`, 17:00 UTC,
//   `run-full-ingestion.ts`) et, en séance, par `/api/cron/refresh-quotes?market=GSE`
//   (workflow GitHub `intraday-quotes.yml`). Aucune entrée vercel.json.
// - Interrupteur : `INGESTION_ENABLE_GSE` (défaut false) vérifié par les appelants.
// - Lecture polie : 1 page HTML + 1 requête JSON par table, 2 s entre requêtes
//   (+ la page des sociétés pour le référentiel, en mode quotidien). Le jeton
//   wpDataTables est relu à chaque run.
// - Idempotent : upsert (société, date, source) ; relancer ne duplique rien.
//   La fenêtre lue (~5 séances) rattrape une séance manquée.
// - Garde-fous de liquidité : cf. gse/session-quotes.ts et liquidity-meta.ts.
// - GSE live (phase 2.1) : invalidation du cache public après écriture.
//   Alertes utilisateurs : encore fermées (phase 5.x).
//
// Source : Ghana Stock Exchange (gse.com.gh) — à citer à l'affichage.

import type { Prisma, PrismaClient } from "@prisma/client";
import { IngestionStatus } from "@prisma/client";
import { refreshChartSeries } from "@/lib/charts/refresh-chart-series";
import { revalidateMarketIndicesCache } from "@/lib/cache/market-cache";
import { revalidateQuotesAfterWrite } from "@/lib/cache/revalidate-quotes";
import { fetchEurCrossRate, upsertEurCrossRate, type EurCrossRate } from "@/lib/markets/fx";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import { prisma } from "@/lib/prisma";
import { sendIngestionAlert } from "./alerts";
import { getConnectorFeatureFlags } from "./connector-config";
import type { GseIndexPrint } from "./gse/market-summary";
import { planGseLiquidityUpdates, prepareGseSession, type GseIngestMode } from "./gse/prepare";
import type { GseSessionQuote } from "./gse/session-quotes";
import { persistPriceQuotes } from "./persist";
import { collarConfigForExchange } from "./price-collar";
import { reconcilePriceBatch } from "./reconciliation";
import { runGseReferentialSync } from "./run-gse-referential";

const MARKET = "GSE" as const;
const SOURCE = "GSE_OFFICIEL" as const;
const CURRENCY = MARKET_REGISTRY.GSE.currency.code;


export type { GseIngestMode } from "./gse/prepare";
export { gseIndexLevelQuotes, planGseLiquidityUpdates, prepareGseSession, GSE_INTRADAY_ROWS } from "./gse/prepare";

export interface GseIngestOptions {
  /** `daily` : référentiel + cours + indices + FX + graphes. `intraday` : cours seulement. */
  mode?: GseIngestMode;
  budgetMs?: number;
  logger?: (msg: string) => void;
  now?: Date;
  refreshCharts?: boolean;
  db?: PrismaClient;
}

export interface GseIngestSummary {
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  mode: GseIngestMode;
  latestSession: string | null;
  sessions: string[];
  quotes: number;
  noTradeQuotes: number;
  collarRejected: number;
  unknownTickers: string[];
  indices: number;
  fxStored: boolean;
  liquidityUpdated: number;
  chartsUpdated: number;
  listingEvents: number;
  /** En séance : la séance du jour est-elle déjà publiée par la table 39 ? */
  sessionIsToday: boolean;
  errors: string[];
}

export function gseIngestEnabled(): boolean {
  return getConnectorFeatureFlags().gse;
}

function log(options: GseIngestOptions, message: string) {
  (options.logger ?? console.log)(`[gse] ${message}`);
}

function left(deadline: number | undefined): number {
  return deadline == null ? Number.POSITIVE_INFINITY : deadline - Date.now();
}

/** Cotations → `price_history` (collier GSE ±10 % / ±0,01 GH₵ sous 0,10). */
export async function persistGseQuotes(
  db: PrismaClient,
  quotes: readonly GseSessionQuote[],
  companyIdByTicker: Map<string, string>,
): Promise<{ upserted: number; collarRejected: number; unknownTickers: string[] }> {
  if (quotes.length === 0) return { upserted: 0, collarRejected: 0, unknownTickers: [] };
  const raw = quotes.map(({ ticker, closePrice, volume, source, date, fetchedAt, changePercent, prevClose }) => ({
    ticker,
    closePrice,
    volume,
    source,
    date,
    fetchedAt,
    changePercent,
    prevClose,
  }));
  const { reconciled } = reconcilePriceBatch(raw);
  const result = await persistPriceQuotes(db, raw, reconciled, companyIdByTicker, {
    collar: collarConfigForExchange(MARKET),
    collarLabel: "GSE (±10 %, ±0,01 GH₵ sous 0,10)",
  });
  return { upserted: result.upserted, collarRejected: result.collarRejected, unknownTickers: result.unknownTickers };
}

/** Niveaux GSE-CI / GSE-FSI / capitalisation → `market_indices` (place GSE) + `market_index_values`. */
export async function persistGseIndices(db: PrismaClient, prints: readonly GseIndexPrint[]): Promise<number> {
  if (prints.length === 0) return 0;
  const idByCode = new Map<string, string>();
  for (const code of [...new Set(prints.map((p) => p.code))]) {
    const name = prints.find((p) => p.code === code)!.name;
    // Place explicite : sans elle, `market_indices.exchange` vaudrait BRVM par défaut.
    const row = await db.marketIndex.upsert({
      where: { code },
      update: { exchange: MARKET, currency: CURRENCY },
      create: { code, name, exchange: MARKET, currency: CURRENCY },
      select: { id: true, exchange: true },
    });
    if (row.exchange !== MARKET) continue;
    idByCode.set(code, row.id);
  }
  let n = 0;
  for (const p of prints) {
    const marketIndexId = idByCode.get(p.code);
    if (!marketIndexId) continue;
    const date = new Date(`${p.date}T00:00:00.000Z`);
    await db.marketIndexValue.upsert({
      where: { uniq_index_date_source: { marketIndexId, date, source: SOURCE } },
      // Variation inconnue (plus ancienne séance de la fenêtre) : on garde celle déjà calculée.
      update: {
        value: p.value,
        isCanonical: true,
        ...(p.changePercent != null ? { changePercent: p.changePercent } : {}),
        ...(p.volume != null ? { volume: BigInt(p.volume) } : {}),
      },
      create: {
        marketIndexId,
        date,
        value: p.value,
        changePercent: p.changePercent,
        volume: p.volume != null ? BigInt(p.volume) : null,
        source: SOURCE,
        isCanonical: true,
      },
    });
    n++;
  }
  return n;
}

export async function runGseDailyIngest(options: GseIngestOptions = {}): Promise<GseIngestSummary> {
  const db = options.db ?? prisma;
  const mode = options.mode ?? "daily";
  const now = options.now ?? new Date();
  const started = Date.now();
  const deadline = options.budgetMs != null ? started + options.budgetMs : undefined;
  const summary: GseIngestSummary = {
    status: "FAILED",
    mode,
    latestSession: null,
    sessions: [],
    quotes: 0,
    noTradeQuotes: 0,
    collarRejected: 0,
    unknownTickers: [],
    indices: 0,
    fxStored: false,
    liquidityUpdated: 0,
    chartsUpdated: 0,
    listingEvents: 0,
    sessionIsToday: false,
    errors: [],
  };
  // Une panne de source en séance n'alerte pas (le cron de 17:00 UTC repassera).
  const alert = async (severity: "warning" | "critical", title: string, message: string) => {
    if (mode === "daily") await sendIngestionAlert({ severity, title, message });
  };

  let logId: string | null = null;
  try {
    const row = await db.ingestionLog.create({ data: { source: SOURCE, status: IngestionStatus.RUNNING } });
    logId = row.id;
  } catch (err) {
    summary.errors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    const { data, built, prints } = await prepareGseSession({ mode, now });
    summary.errors.push(...data.warnings, ...built.warnings);
    summary.latestSession = built.latestSession;
    summary.sessions = built.sessions.map((s) => s.date);
    summary.sessionIsToday = built.latestSession === now.toISOString().slice(0, 10);

    if (built.quotes.length === 0) {
      await alert(
        "critical",
        "GSE — cours du jour indisponibles",
        [...data.warnings, ...built.warnings].join(" | ") || "table 39 vide ou illisible",
      );
    } else {
      // Référentiel + veille de cote (mode quotidien) : réutilise les lignes déjà lues.
      if (mode === "daily" && getConnectorFeatureFlags().listingWatch && left(deadline) > 8_000) {
        try {
          const ref = await runGseReferentialSync({ db, daily: data.daily, logger: options.logger });
          summary.listingEvents = ref.events.length;
          if (ref.status === "FAILED") summary.errors.push("référentiel GSE indisponible");
        } catch (err) {
          summary.errors.push(`référentiel : ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const companies = await db.company.findMany({
        where: { exchange: MARKET },
        select: { id: true, ticker: true, profileMeta: true },
      });
      const idByTicker = new Map(companies.map((c) => [c.ticker.toUpperCase(), c.id]));
      const persisted = await persistGseQuotes(db, built.quotes, idByTicker);
      summary.quotes = persisted.upserted;
      summary.collarRejected = persisted.collarRejected;
      summary.unknownTickers = persisted.unknownTickers;
      summary.noTradeQuotes = built.quotes.filter((q) => q.noTrade && idByTicker.has(q.ticker)).length;
      log(
        options,
        `${summary.quotes} cours (${summary.noTradeQuotes} sans échange) sur ${summary.sessions.join(", ")}${persisted.collarRejected ? `, ${persisted.collarRejected} hors collier` : ""}`,
      );

      for (const plan of planGseLiquidityUpdates(companies, built.quotes)) {
        await db.company.update({ where: { id: plan.id }, data: { profileMeta: plan.profileMeta as Prisma.InputJsonValue } });
        summary.liquidityUpdated++;
      }
    }

    if (mode === "daily") {
      if (prints.length > 0) {
        summary.indices = await persistGseIndices(db, prints);
        log(options, `${summary.indices} niveau(x) d'indice (${[...new Set(prints.map((p) => p.date))].join(", ")})`);
      } else {
        summary.errors.push("indices GSE (table 47) indisponibles");
      }

      if (left(deadline) > 2_000) {
        const rate: EurCrossRate | null = await fetchEurCrossRate("GHS", now);
        if (rate) {
          await upsertEurCrossRate(db, rate);
          summary.fxStored = true;
        } else {
          summary.errors.push("taux EUR→GHS indisponible");
        }
      }

      if (options.refreshCharts !== false && summary.quotes > 0 && left(deadline) > 4_000) {
        const budget = deadline != null ? Math.max(3_000, Math.min(12_000, left(deadline) - 1_000)) : 12_000;
        const charts = await refreshChartSeries({ exchange: MARKET, timeBudgetMs: budget, logger: options.logger }, db);
        summary.chartsUpdated = charts.companiesUpdated + charts.indicesUpdated;
      }
    }

    summary.status = summary.quotes > 0 ? (summary.errors.length ? "PARTIAL" : "SUCCESS") : "FAILED";
    if (summary.status === "PARTIAL" && summary.errors.length > 0) {
      await alert("warning", "GSE — ingestion partielle", summary.errors.slice(0, 8).join(" | "));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    summary.errors.push(message);
    summary.status = summary.quotes > 0 ? "PARTIAL" : "FAILED";
    await alert("critical", "GSE — erreur d'ingestion", message);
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

  // GSE live (phase 2.1) : pages, listes et cours relus après chaque écriture (sans effet hors Next.js).
  if (summary.quotes > 0 || summary.indices > 0) {
    try {
      revalidateQuotesAfterWrite({ markets: [MARKET] });
      if (summary.indices > 0) revalidateMarketIndicesCache();
    } catch (err) {
      summary.errors.push(`invalidation du cache : ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  log(options, `fin mode=${mode} status=${summary.status} quotes=${summary.quotes} indices=${summary.indices} séance=${summary.latestSession ?? "-"}`);
  return summary;
}
