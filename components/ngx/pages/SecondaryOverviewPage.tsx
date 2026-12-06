// Vue d'ensemble d'une place secondaire (NGX, GSE…) : `/marches/{slug}`.

import AppHeader from "@/components/AppHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import NgxOverviewClient from "@/components/ngx/NgxOverviewClient";
import { getViewer, presentNgxOverviewBoard } from "@/lib/entitlements";
import { getMarketI18n } from "@/lib/markets/market-i18n";
import { loadNgxOverviewBoard } from "@/lib/markets/load-ngx-overview-board";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

export function secondaryOverviewMetadata(market: SecondaryMarketCode) {
  const { t } = getMarketI18n(market);
  return { title: t("ngx.market.metaTitle"), description: t("ngx.market.metaDescription") };
}

export default async function SecondaryOverviewPage({ market }: { market: SecondaryMarketCode }) {
  const { t } = getMarketI18n(market);
  // Score, signal technique et variation : mêmes chiffres que le screener et la fiche.
  // Si un chargement échoue, la vue reste affichée avec N/D plutôt que de casser la page.
  const [raw, viewer] = await Promise.all([loadNgxOverviewBoard(t, { market }), getViewer()]);
  const initial = presentNgxOverviewBoard(raw, viewer);
  return (
    <AppHeader>
      <NgxOverviewClient initial={initial} gatedVisitor={viewer.gated} market={market} />
      <SiteFooter />
    </AppHeader>
  );
}
