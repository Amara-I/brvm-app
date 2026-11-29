// Complète une série en cache (`chart_series`) avec les séances canoniques plus récentes.
//
// Le cache NGX n'est reconstruit que par tranches (budget de quelques secondes au cron
// quotidien) : une partie des titres garde plusieurs séances de retard, alors que la fiche
// lit `price_history` en direct. Sans ce complément, la liste, le screener, le détail de
// ligne et les alertes affichaient un signal calculé sur des cours périmés, différent de
// celui de la fiche.

import type { PrismaClient } from "@prisma/client";
import { adjustSeries } from "@/lib/corporate-actions/adjust";
import type { AdjustmentAction } from "@/lib/corporate-actions/types";
import type { ChartClosePoint } from "./indicators";

/** Au-delà, le cache est trop ancien pour être complété : la reconstruction s'en charge. */
export const NEWER_CLOSES_MAX_GAP_DAYS = 60;

/**
 * Ajoute à `series` (déjà ajustée) les points de `newerRaw` (cours bruts) postérieurs à son
 * dernier point, ajustés des opérations sur titres. Un même jour n'apparaît qu'une fois.
 */
export function appendNewerCloses(
  series: readonly ChartClosePoint[],
  newerRaw: readonly ChartClosePoint[],
  actions: AdjustmentAction[] = []
): ChartClosePoint[] {
  const lastDay = series[series.length - 1]?.time.slice(0, 10) ?? "";
  const byDay = new Map<string, ChartClosePoint>();
  for (const p of newerRaw) {
    const day = p.time.slice(0, 10);
    if (day > lastDay && p.value > 0 && Number.isFinite(p.value)) byDay.set(day, { ...p, time: day });
  }
  if (byDay.size === 0) return [...series];
  const fresh = [...byDay.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  return [...series, ...adjustSeries(fresh, actions)];
}

/**
 * Séances canoniques postérieures au dernier point de chaque série, en une requête.
 * `items` : société, ticker et dernier jour en cache. Les caches de plus de
 * `NEWER_CLOSES_MAX_GAP_DAYS` jours sont ignorés.
 */
export async function loadNewerCanonicalCloses(
  db: Pick<PrismaClient, "priceHistory">,
  items: Array<{ companyId: string; ticker: string; lastDay: string | null }>,
  now: Date = new Date()
): Promise<Map<string, ChartClosePoint[]>> {
  const out = new Map<string, ChartClosePoint[]>();
  const floor = new Date(now.getTime() - NEWER_CLOSES_MAX_GAP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const wanted = items.filter((i): i is { companyId: string; ticker: string; lastDay: string } => i.lastDay != null && i.lastDay >= floor);
  if (wanted.length === 0) return out;
  const minDay = wanted.reduce((m, i) => (i.lastDay < m ? i.lastDay : m), wanted[0]!.lastDay);
  const byId = new Map(wanted.map((i) => [i.companyId, i]));
  const rows = await db.priceHistory.findMany({
    where: {
      companyId: { in: [...byId.keys()] },
      isCanonical: true,
      date: { gt: new Date(`${minDay}T00:00:00.000Z`), lte: now },
    },
    orderBy: { date: "asc" },
    select: { companyId: true, date: true, closePrice: true, volume: true },
  });
  for (const row of rows) {
    const item = byId.get(row.companyId);
    if (!item) continue;
    const time = row.date.toISOString().slice(0, 10);
    const value = Number(row.closePrice);
    if (time <= item.lastDay || !(value > 0)) continue;
    const list = out.get(item.ticker) ?? [];
    list.push({ time, value, volume: row.volume != null ? Number(row.volume) : null });
    out.set(item.ticker, list);
  }
  return out;
}
