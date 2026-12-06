"use client";

// Onglets de la fiche NGX, mêmes clés et même rendu que la fiche BRVM :
// Vue d'ensemble · Analyse fondamentale · Analyse Graphique · Projection future · Comparaison.
// Les panneaux sont rendus côté serveur et passés tels quels ; seul l'onglet actif est monté
// (le graphe ne se dessine pas dans un conteneur caché).

import { useEffect, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/I18nProvider";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { trackFeature } from "@/components/analytics/track-client";
import { NGX_SHEET_TABS, normalizeNgxSheetTab, ngxSheetTabFromHash, type NgxSheetTabKey } from "@/lib/ui/company-sheet-tabs";
import { usePersistedState } from "@/lib/ui/use-persisted-state";
import styles from "@/components/actions/CompanySheet.module.css";

export default function NgxSheetTabs({
  ticker,
  panels,
  market = "NGX",
}: {
  ticker: string;
  panels: Record<NgxSheetTabKey, ReactNode>;
  market?: SecondaryMarketCode;
}) {
  const { t } = useI18n();
  const slug = MARKET_REGISTRY[market].routes.slug;
  const [tab, setTab] = usePersistedState<string>(`ouestbourse:${slug}-sheet:${ticker}:tab`, "overview");
  const active = normalizeNgxSheetTab(tab);

  useEffect(() => {
    if (tab !== active) setTab(active);
  }, [tab, active, setTab]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromHash = ngxSheetTabFromHash(window.location.hash);
    const rawTab = params.get("tab");
    if (fromHash) setTab(fromHash);
    else if (rawTab) setTab(normalizeNgxSheetTab(rawTab));
  }, [setTab]);

  // « Ouvrir les graphes détaillés » (carte Cours de la vue d'ensemble) → onglet Analyse Graphique.
  useEffect(() => {
    const onTab = (event: Event) => {
      const next = normalizeNgxSheetTab(String((event as CustomEvent).detail ?? ""));
      setTab(next);
      trackFeature("company_sheet", `${slug}-tab:${next}`);
      window.scrollTo({ top: Math.max(0, (document.getElementById("ngx-tab-charts")?.getBoundingClientRect().top ?? 0) + window.scrollY - 80) });
    };
    window.addEventListener("ouestbourse:ngx-sheet-tab", onTab);
    return () => window.removeEventListener("ouestbourse:ngx-sheet-tab", onTab);
  }, [setTab]);

  return (
    <>
      <div className={styles.tabs} role="tablist" aria-label={t("company.tabsAria")}>
        {NGX_SHEET_TABS.map((def) => (
          <button
            key={def.key}
            type="button"
            role="tab"
            id={`ngx-tab-${def.key}`}
            aria-selected={active === def.key}
            aria-controls={`ngx-tabpanel-${def.key}`}
            className={active === def.key ? styles.tabActive : styles.tab}
            data-testid={`ngx-tab-${def.key}`}
            onClick={() => {
              setTab(def.key);
              trackFeature("company_sheet", `${slug}-tab:${def.key}`);
            }}
          >
            {t(`company.tabs.${def.key}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`ngx-tabpanel-${active}`} aria-labelledby={`ngx-tab-${active}`}>
        {panels[active]}
      </div>
    </>
  );
}
