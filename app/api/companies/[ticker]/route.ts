// ═══════════════════════════════════════════════════════════════════════════
// GET /api/companies/:ticker — Détail d'une société + historique complet
// ═══════════════════════════════════════════════════════════════════════════
// Étape 4 du plan de migration.
//
// Retourne l'historique COMPLET des cours/dividendes/ratios CANONIQUES
// (post-réconciliation multi-source), chaque point de donnée portant son
// `source` d'origine pour affichage transparent côté UI (cf. contrainte du
// brief : "indicateur discret de source des données" + "dernière
// synchronisation" par société, prévu pour l'étape 8).
// ═══════════════════════════════════════════════════════════════════════════

import { displayIsin } from "@/lib/markets/display-isin";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiNotFound, apiValidationError, privateCacheHeaders } from "@/lib/api/response";
import { capSeriesToAnonWindow, getViewer } from "@/lib/entitlements";
import { marketScopeQuerySchema } from "@/lib/api/query-schemas";
import { actionsForTicker } from "@/lib/corporate-actions/load";
import { presentClose, presentDividend } from "@/lib/corporate-actions/present-quotes";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: { ticker: string } }) {
  const parsed = marketScopeQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return apiValidationError(parsed.error);
  const ticker = params.ticker.toUpperCase();

  const company = await prisma.company.findFirst({
    where: { ticker, exchange: parsed.data.exchange },
    include: { country: true, sector: true },
  });
  if (!company) return apiNotFound(`Société "${ticker}"`);

  const [priceHistory, dividends, financialRatios] = await Promise.all([
    prisma.priceHistory.findMany({
      where: { companyId: company.id, isCanonical: true },
      orderBy: { date: "asc" },
      select: { date: true, closePrice: true, volume: true, source: true, ingestedAt: true },
    }),
    prisma.dividend.findMany({
      where: { companyId: company.id, isCanonical: true },
      orderBy: { year: "asc" },
      select: { year: true, amount: true, exDate: true, paymentDate: true, source: true, createdAt: true },
    }),
    prisma.financialRatio.findMany({
      where: { companyId: company.id, isCanonical: true },
      orderBy: { year: "asc" },
      select: {
        year: true,
        per: true,
        mktCap: true,
        roe: true,
        netMargin: true,
        debtRatio: true,
        pbRatio: true,
        revenueGrowth: true,
        fcf: true,
        revenue: true,
        operatingIncome: true,
        netIncome: true,
        createdAt: true,
        source: true,
      },
    }),
  ]);

  const lastSyncedAt = priceHistory.reduce<string | null>((latest, p) => {
    const iso = p.ingestedAt.toISOString();
    return !latest || iso > latest ? iso : latest;
  }, null);

  const actions = await actionsForTicker(ticker, company.id).catch(() => []);
  const viewer = await getViewer();

  let pricePayload = priceHistory.map((p) => {
        const date = p.date.toISOString().slice(0, 10);
        const shown = presentClose(Number(p.closePrice), p.volume !== null ? Number(p.volume) : null, date, actions);
        return {
          date,
          closePrice: shown.closePrice,
          volume: shown.volume,
          source: p.source,
          ingestedAt: p.ingestedAt.toISOString(),
        };
      });
  let dividendPayload = dividends.map((d) => ({
        year: d.year,
        amount: presentDividend(Number(d.amount), d.year, d.exDate?.toISOString().slice(0, 10) ?? null, actions),
        exDate: d.exDate?.toISOString().slice(0, 10) ?? null,
        paymentDate: d.paymentDate?.toISOString().slice(0, 10) ?? null,
        source: d.source,
        collectedAt: d.createdAt.toISOString(),
      }));
  let ratioPayload = financialRatios.map((r) => ({
        year: r.year,
        per: r.per !== null ? Number(r.per) : "N/D",
        mktCap: r.mktCap !== null ? Number(r.mktCap) : "N/D",
        roe: r.roe !== null ? Number(r.roe) : "N/D",
        netMargin: r.netMargin !== null ? Number(r.netMargin) : "N/D",
        debtRatio: r.debtRatio !== null ? Number(r.debtRatio) : "N/D",
        pbRatio: r.pbRatio !== null ? Number(r.pbRatio) : "N/D",
        revenueGrowth: r.revenueGrowth !== null ? Number(r.revenueGrowth) : "N/D",
        fcf: r.fcf !== null ? Number(r.fcf) : "N/D",
        revenue: r.revenue != null ? Number(r.revenue) : "N/D",
        operatingIncome: r.operatingIncome != null ? Number(r.operatingIncome) : "N/D",
        netIncome: r.netIncome != null ? Number(r.netIncome) : "N/D",
        monetaryUnit: company.currency === "NGN" ? "Md NGN" : "Md XOF",
        collectedAt: r.createdAt.toISOString(),
        source: r.source,
      }));
  if (viewer.gated) {
    const capped = capSeriesToAnonWindow(
      pricePayload.map((p) => ({ time: p.date, value: p.closePrice }))
    );
    const allowed = new Set(capped.map((p) => p.time));
    pricePayload = pricePayload.filter((p) => allowed.has(p.date));
    dividendPayload = dividendPayload.slice(-1);
    ratioPayload = ratioPayload.slice(-1);
  }

  return apiSuccess(
    {
      company: {
        ticker: company.ticker,
        name: company.name,
        exchange: company.exchange,
        currency: company.currency,
        isin: displayIsin(company.isin, company.profileMeta),
        color: company.color,
        logoUrl: company.logoUrl,
        description: company.description,
        listedSince: company.listedSince?.toISOString().slice(0, 10) ?? null,
        isActive: company.isActive,
        country: { code: company.country.code, name: company.country.name, flag: company.country.flagEmoji },
        sector: { name: company.sector.name, slug: company.sector.slug },
      },
      // Donnée manquante → tableau vide (le front affiche déjà "N/D" pour
      // les années sans cours, cf. contrainte non négociable du JSX).
      // Visiteur : 5 ans de cours, dernier dividende, dernier exercice de ratios.
      priceHistory: pricePayload,
      dividends: dividendPayload,
      financialRatios: ratioPayload,
      lastSyncedAt,
    },
    { headers: privateCacheHeaders() }
  );
}
