// GET /api/market/ngx-board[?exchange=GSE] — Recharge la vue d'ensemble d'une place secondaire depuis la base
// (sans nouvel appel au doclib officiel). Utilisé par le polling client,
// comme /api/companies/full + /api/market/spark-series sur la BRVM.

import { apiError, apiSuccess, privateCacheHeaders } from "@/lib/api/response";
import { getI18n } from "@/lib/i18n/get-i18n";
import { getViewer, presentNgxOverviewBoard } from "@/lib/entitlements";
import { loadNgxOverviewBoard } from "@/lib/markets/load-ngx-overview-board";
import { coerceSecondaryMarket, scopeMarketT } from "@/lib/markets/secondary-market";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const market = coerceSecondaryMarket(new URL(request.url).searchParams.get("exchange"));
    const { t: baseT, messages } = getI18n();
    const t = scopeMarketT(baseT, messages, market);
    const [board, viewer] = await Promise.all([loadNgxOverviewBoard(t, { market }), getViewer()]);
    return apiSuccess(presentNgxOverviewBoard(board, viewer), { headers: privateCacheHeaders() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return apiError("Échec du chargement de la vue d'ensemble NGX", 500, message);
  }
}
