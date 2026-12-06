// Taux indicatifs devise → FCFA (NGN pour la NGX, GHS pour la GSE).
// EUR→devise : open.er-api.com (attribution obligatoire à l'affichage), une
// ligne par jour dans `fx_rates` (base EUR). XOF est arrimé à 655,957 pour
// 1 euro : FCFA = montant × 655,957 / (devise par EUR). Ce n'est jamais un
// cours officiel BRVM/NGX/GSE ; toujours affiché comme « indicatif ».

import type { PrismaClient } from "@prisma/client";
import { fetchJson } from "@/lib/ingestion/http-client";
import { isoDate } from "@/lib/ingestion/ngx/dates";

export const XOF_PER_EUR = 655.957;
export const FX_RATE_SOURCE = "open.er-api.com";
export const EUR_NGN_URL = "https://open.er-api.com/v6/latest/EUR";

export interface EurNgnRate {
  date: string;
  ngnPerEur: number;
  source: string;
}

export function indicativeFcfa(ngn: number, ngnPerEur: number): number | null {
  if (!(ngnPerEur > 0) || !Number.isFinite(ngn)) return null;
  const fcfa = (ngn * XOF_PER_EUR) / ngnPerEur;
  if (!Number.isFinite(fcfa)) return null;
  return Math.round(fcfa);
}

interface ErApiPayload {
  result?: string;
  rates?: { NGN?: number };
  time_last_update_unix?: number;
}

export function parseErApiNgn(payload: unknown, now = new Date()): EurNgnRate | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as ErApiPayload;
  if (body.result !== "success") return null;
  const rate = body.rates?.NGN;
  if (typeof rate !== "number" || !(rate > 0) || rate > 100_000) return null;
  const date =
    typeof body.time_last_update_unix === "number" && Number.isFinite(body.time_last_update_unix)
      ? isoDate(new Date(body.time_last_update_unix * 1000))
      : isoDate(now);
  return { date, ngnPerEur: rate, source: FX_RATE_SOURCE };
}

export async function fetchEurNgnRate(now = new Date()): Promise<EurNgnRate | null> {
  try {
    const payload = await fetchJson<unknown>(EUR_NGN_URL, { cacheTtlMs: 6 * 60 * 60 * 1000, checkRobots: true });
    return parseErApiNgn(payload, now);
  } catch {
    return null;
  }
}

export async function upsertEurNgnRate(db: PrismaClient, rate: EurNgnRate): Promise<void> {
  const date = new Date(`${rate.date.slice(0, 10)}T00:00:00.000Z`);
  await db.fxRate.upsert({
    where: {
      uniq_fx_rate_day: { date, baseCurrency: "EUR", quoteCurrency: "NGN" },
    },
    update: { rate: rate.ngnPerEur, source: rate.source },
    create: {
      date,
      baseCurrency: "EUR",
      quoteCurrency: "NGN",
      rate: rate.ngnPerEur,
      source: rate.source,
    },
  });
}

export async function latestEurNgnRate(db: PrismaClient): Promise<EurNgnRate | null> {
  const row = await db.fxRate.findFirst({
    where: { baseCurrency: "EUR", quoteCurrency: "NGN" },
    orderBy: { date: "desc" },
  });
  if (!row) return null;
  const ngnPerEur = Number(row.rate);
  if (!(ngnPerEur > 0)) return null;
  return {
    date: row.date.toISOString().slice(0, 10),
    ngnPerEur,
    source: row.source,
  };
}

// ─── Générique EUR → devise (NGN, GHS) ─────────────────────────────────────

/** Devises cotées contre l'euro dans `fx_rates` (conversion FCFA `eurCross` du registre). */
export type EurCrossCurrency = "NGN" | "GHS";

/** Bornes de plausibilité (unités de devise pour 1 EUR). */
const EUR_CROSS_BOUNDS: Record<EurCrossCurrency, { min: number; max: number }> = {
  NGN: { min: 1, max: 100_000 },
  // ~12-20 GHS/EUR en 2024-2026 ; marge large pour une dévaluation.
  GHS: { min: 1, max: 1_000 },
};

export interface EurCrossRate {
  date: string;
  currency: EurCrossCurrency;
  /** Unités de `currency` pour 1 EUR. */
  perEur: number;
  source: string;
}

/** Montant en devise → équivalent FCFA indicatif (arrondi à l'unité). */
export function indicativeFcfaFromEurCross(amount: number, perEur: number): number | null {
  return indicativeFcfa(amount, perEur);
}

export function parseErApiRate(payload: unknown, currency: EurCrossCurrency, now = new Date()): EurCrossRate | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { result?: string; rates?: Record<string, unknown>; time_last_update_unix?: number };
  if (body.result !== "success") return null;
  const rate = body.rates?.[currency];
  const bounds = EUR_CROSS_BOUNDS[currency];
  if (typeof rate !== "number" || !(rate >= bounds.min) || rate > bounds.max) return null;
  const date =
    typeof body.time_last_update_unix === "number" && Number.isFinite(body.time_last_update_unix)
      ? isoDate(new Date(body.time_last_update_unix * 1000))
      : isoDate(now);
  return { date, currency, perEur: rate, source: FX_RATE_SOURCE };
}

/** Même requête (et même cache 6 h) que l'EUR→NGN : une seule réponse porte toutes les devises. */
export async function fetchEurCrossRate(currency: EurCrossCurrency, now = new Date()): Promise<EurCrossRate | null> {
  try {
    const payload = await fetchJson<unknown>(EUR_NGN_URL, { cacheTtlMs: 6 * 60 * 60 * 1000, checkRobots: true });
    return parseErApiRate(payload, currency, now);
  } catch {
    return null;
  }
}

export async function upsertEurCrossRate(db: Pick<PrismaClient, "fxRate">, rate: EurCrossRate): Promise<void> {
  const date = new Date(`${rate.date.slice(0, 10)}T00:00:00.000Z`);
  await db.fxRate.upsert({
    where: { uniq_fx_rate_day: { date, baseCurrency: "EUR", quoteCurrency: rate.currency } },
    update: { rate: rate.perEur, source: rate.source },
    create: { date, baseCurrency: "EUR", quoteCurrency: rate.currency, rate: rate.perEur, source: rate.source },
  });
}

export async function latestEurCrossRate(
  db: Pick<PrismaClient, "fxRate">,
  currency: EurCrossCurrency,
): Promise<EurCrossRate | null> {
  const row = await db.fxRate.findFirst({
    where: { baseCurrency: "EUR", quoteCurrency: currency },
    orderBy: { date: "desc" },
  });
  if (!row) return null;
  const perEur = Number(row.rate);
  if (!(perEur > 0)) return null;
  return { date: row.date.toISOString().slice(0, 10), currency, perEur, source: row.source };
}
