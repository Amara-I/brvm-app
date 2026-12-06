// GET/POST /api/alerts — alertes de seuil de cours (compte connecté).

import { LIVE_FIRST_ORDER, liveTickerWhere } from "@/lib/markets/company-lookup";
import { LIVE_MARKET_CODES, liveMarketsWith, marketSupports } from "@/lib/markets/registry";
import { NextRequest } from "next/server";
import { z } from "zod";
import { PriceAlertDirection, PriceAlertStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUserId } from "@/lib/auth/get-current-user";
import { apiSuccess, apiError, apiValidationError } from "@/lib/api/response";
import { privateCacheHeaders } from "@/lib/api/response";
import { evaluateActivePriceAlerts } from "@/lib/alerts/evaluate-price-alerts";
import { notifyFiredPriceAlerts } from "@/lib/notifications/evaluate-all";
import { alertExchangeOf } from "@/lib/notifications/logic";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  ticker: z.string().trim().min(1).max(12),
  direction: z.enum(["ABOVE", "BELOW"]),
  targetPrice: z.coerce.number().positive("Le seuil doit être positif"),
  note: z.string().trim().max(200).optional().nullable(),
  /** Place du titre (optionnelle, places live) : clé (place, ticker). */
  exchange: z.enum(LIVE_MARKET_CODES).optional(),
});

function serializeAlert(a: {
  id: string;
  ticker: string;
  direction: PriceAlertDirection;
  targetPrice: { toString(): string } | number;
  note: string | null;
  status: PriceAlertStatus;
  triggeredAt: Date | null;
  triggerPrice: { toString(): string } | number | null;
  createdAt: Date;
  updatedAt: Date;
  company?: { exchange: string } | null;
}) {
  return {
    id: a.id,
    ticker: a.ticker,
    exchange: alertExchangeOf(a.company?.exchange),
    direction: a.direction,
    targetPrice: Number(a.targetPrice),
    note: a.note,
    status: a.status,
    triggeredAt: a.triggeredAt?.toISOString() ?? null,
    triggerPrice: a.triggerPrice != null ? Number(a.triggerPrice) : null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

export async function GET(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return apiError("Authentification requise", 401);

  const ticker = request.nextUrl.searchParams.get("ticker")?.trim().toUpperCase() ?? null;
  // Réévalue avant de lister (cours peut avoir bougé depuis le dernier cron).
  const evalResult = await evaluateActivePriceAlerts(ticker ? { tickers: [ticker] } : undefined);
  await notifyFiredPriceAlerts(evalResult.fired).catch(() => undefined);

  const alerts = await prisma.priceAlert.findMany({
    where: {
      userId,
      ...(ticker ? { ticker } : {}),
      status: { in: [PriceAlertStatus.ACTIVE, PriceAlertStatus.TRIGGERED] },
    },
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    include: { company: { select: { exchange: true } } },
    take: 50,
  });

  return apiSuccess(
    { alerts: alerts.map(serializeAlert) },
    { headers: privateCacheHeaders() }
  );
}

export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return apiError("Authentification requise", 401);

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiValidationError(parsed.error);

  const ticker = parsed.data.ticker.toUpperCase();
  // Clé (place, ticker) : place du client si fournie, sinon BRVM puis NGX. Les indices ne sont pas des sociétés.
  const company = await prisma.company.findFirst({
    where: { ...liveTickerWhere(ticker, parsed.data.exchange), ...(parsed.data.exchange ? {} : { exchange: { in: liveMarketsWith("alerts") } }) },
    orderBy: LIVE_FIRST_ORDER,
    select: { id: true, ticker: true, exchange: true },
  });
  if (!company) return apiError(`Ticker inconnu : ${ticker}`, 404);
  // Alertes : seulement les places qui les ouvrent (registre ; GSE : phase 5.x).
  if (!marketSupports(company.exchange, "alerts")) return apiError("Alertes non disponibles sur cette place", 400);

  const created = await prisma.priceAlert.create({
    data: {
      userId,
      companyId: company.id,
      ticker: company.ticker,
      direction: parsed.data.direction as PriceAlertDirection,
      targetPrice: parsed.data.targetPrice,
      note: parsed.data.note?.trim() || null,
      status: PriceAlertStatus.ACTIVE,
    },
  });

  // Si le seuil est déjà atteint au moment de la création, déclencher tout de suite.
  const evalResult = await evaluateActivePriceAlerts({ tickers: [company.ticker], companyIds: [company.id] });
  await notifyFiredPriceAlerts(evalResult.fired).catch(() => undefined);
  const fresh = await prisma.priceAlert.findUnique({
    where: { id: created.id },
    include: { company: { select: { exchange: true } } },
  });

  return apiSuccess({ alert: serializeAlert(fresh ?? { ...created, company: { exchange: company.exchange } }) }, { status: 201 });
}
