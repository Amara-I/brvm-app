// GET/POST /api/alert-rules — règles (variation jour / horizon / signal / indice).

import { isAuxiliaryIndexCode, isPrimaryMarket, liveMarketsWith, marketSupports } from "@/lib/markets/registry";
import { LIVE_FIRST_ORDER, liveTickerWhere, parseOptionalLiveExchange } from "@/lib/markets/company-lookup";
import { NextRequest } from "next/server";
import { z } from "zod";
import { AlertRuleKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUserId } from "@/lib/auth/get-current-user";
import { apiError, apiSuccess, apiValidationError, privateCacheHeaders } from "@/lib/api/response";
import { isDatabaseUnavailable, isMissingDatabaseObject } from "@/lib/db/is-database-unavailable";
import { clampDailyMovePct } from "@/lib/notifications/logic";
import { serializeAlertRule } from "@/lib/notifications/serialize";
import { HEADLINE_INDEX_ALERT_CODES } from "@/lib/notifications/types";

export const dynamic = "force-dynamic";

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("DAILY_MOVE"),
    ticker: z.string().trim().min(1).max(12),
    percent: z.coerce.number().positive(),
  }),
  z.object({
    kind: z.literal("HORIZON_MOVE"),
    ticker: z.string().trim().min(1).max(12),
    percent: z.coerce.number().positive(),
    horizon: z.enum(["1S", "1M"]),
  }),
  z.object({
    kind: z.literal("SIGNAL_ENTRY"),
    ticker: z.string().trim().min(1).max(12),
    signal: z.enum(["ACHAT FORT", "ACHAT"]).default("ACHAT FORT"),
    minScore: z.coerce.number().min(0).max(100).optional(),
  }),
  z.object({
    kind: z.literal("INDEX_MOVE"),
    indexCode: z.string().trim().min(2).max(40),
    percent: z.coerce.number().positive(),
  }),
]);

export async function GET(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return apiError("Authentification requise", 401);

  const ticker = request.nextUrl.searchParams.get("ticker")?.trim().toUpperCase() ?? null;
  const indexCode = request.nextUrl.searchParams.get("indexCode")?.trim().toUpperCase() ?? null;

  try {
    const rules = await prisma.alertRule.findMany({
      where: { userId, ...(ticker ? { ticker } : {}), ...(indexCode ? { indexCode } : {}) },
      orderBy: { updatedAt: "desc" },
      take: 80,
    });
    return apiSuccess({ rules: rules.map(serializeAlertRule) }, { headers: privateCacheHeaders() });
  } catch (err) {
    if (isDatabaseUnavailable(err) || isMissingDatabaseObject(err)) {
      return apiSuccess({ rules: [] }, { headers: privateCacheHeaders() });
    }
    throw err;
  }
}

export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return apiError("Authentification requise", 401);

  const body = await request.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  // Place optionnelle (hors schéma discriminé) : clé (place, ticker), places live seulement.
  const requestedExchange = parseOptionalLiveExchange((body as { exchange?: unknown } | null)?.exchange);
  if (requestedExchange === "invalid") return apiError("Place inconnue", 400);
  if (!parsed.success) return apiValidationError(parsed.error);

  const data = parsed.data;

  try {
    if (data.kind === "INDEX_MOVE") {
      const code = data.indexCode.toUpperCase();
      const isBrvmCode = (HEADLINE_INDEX_ALERT_CODES as readonly string[]).includes(code) || code.startsWith("BRVM");
      if (!isBrvmCode) {
        // Indices des places secondaires (NGX_ASI, NGX30, GSE_CI, GSE_FSI…) : seulement s'ils existent
        // en base sous une place qui ouvre les alertes. Les séries auxiliaires (GSE_MCAP = capitalisation)
        // ne sont pas des indices.
        const secondary = liveMarketsWith("alerts").filter((place) => !isPrimaryMarket(place));
        const placeIndex = await prisma.marketIndex.findFirst({
          where: { code, exchange: { in: secondary } },
          select: { id: true },
        });
        if (!placeIndex || isAuxiliaryIndexCode(code)) return apiError("Indice non suivi", 422);
      }
      const created = await prisma.alertRule.create({
        data: {
          userId,
          kind: AlertRuleKind.INDEX_MOVE,
          indexCode: code,
          params: { percent: clampDailyMovePct(data.percent) },
        },
      });
      return apiSuccess({ rule: serializeAlertRule(created) }, { status: 201 });
    }

    const ticker = data.ticker.toUpperCase();
    const company = await prisma.company.findFirst({
      where: { ...liveTickerWhere(ticker, requestedExchange), ...(requestedExchange ? {} : { exchange: { in: liveMarketsWith("alerts") } }) },
      orderBy: LIVE_FIRST_ORDER,
      select: { id: true, ticker: true, exchange: true },
    });
    if (!company) return apiError(`Ticker inconnu : ${ticker}`, 404);
    // Alertes : seulement les places qui les ouvrent (registre).
    if (!marketSupports(company.exchange, "alerts")) return apiError("Alertes non disponibles sur cette place", 400);

    const params =
      data.kind === "DAILY_MOVE"
        ? { percent: clampDailyMovePct(data.percent) }
        : data.kind === "HORIZON_MOVE"
          ? { percent: clampDailyMovePct(data.percent), horizon: data.horizon }
          : { signal: data.signal, ...(data.minScore != null ? { minScore: data.minScore } : {}) };

    const created = await prisma.alertRule.create({
      data: {
        userId,
        kind: data.kind as AlertRuleKind,
        ticker: company.ticker,
        companyId: company.id,
        params,
      },
    });
    return apiSuccess({ rule: serializeAlertRule(created) }, { status: 201 });
  } catch (err) {
    if (isDatabaseUnavailable(err) || isMissingDatabaseObject(err)) {
      return apiError("Base de données indisponible", 503);
    }
    throw err;
  }
}
