"use client";

// Vue d'ensemble d'une place secondaire (NGX, GSE…) : même en-tête et mêmes mécaniques d'actualisation que la BRVM
// (components/marche/MarketBoardClient.tsx) — bouton « Actualiser les cours »,
// relecture au plus toutes les 10 minutes (onglet visible, y compris au retour), données relues en base
// sans re-scraper. L'ingestion officielle est déclenchée par le bouton et par
// le cron quotidien /api/cron/ingest.

import { useCallback, useRef, useState } from "react";
import MarketChrome from "@/components/marche/MarketChrome";
import styles from "@/components/marche/MarketBoard.module.css";
import ngxStyles from "@/components/ngx/NgxMarket.module.css";
import NgxMarketBoard from "@/components/ngx/NgxMarketBoard";
import type { NgxBoardRow } from "@/lib/markets/ngx-board-row";
import EmptyState from "@/components/ui/EmptyState";
import { useMarketI18n } from "@/components/markets/useMarketI18n";
import NgxEtfStrip from "@/components/ngx/NgxEtfStrip";
import { translateDataSourceLabel } from "@/components/marche/market-copy";
import { getExchange } from "@/lib/markets/african-exchanges";
import {
  formatNgxAvgYield,
  type NgxMarketKpis,
  type NgxOverviewBoardPayload,
} from "@/lib/markets/ngx-overview-board";
import type { MarketIndexSnapshot } from "@/lib/api/market-summary-snapshot";
import { preserveScrollDuring } from "@/lib/ui/scroll-restoration";
import { useThrottledPoll } from "@/lib/ui/use-throttled-poll";
import { useLiveQuotes } from "@/lib/ui/use-live-quotes";
import type { LatestQuote } from "@/lib/quotes/types";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import { secondaryIndexHref, type SecondaryMarketCode } from "@/lib/markets/secondary-market";

const NUMERIC_DATE: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
};

function formatSessionDate(
  sessionDate: string | null,
  format: { date: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string }
): string {
  if (!sessionDate) return "N/D";
  return format.date(`${sessionDate}T00:00:00.000Z`, NUMERIC_DATE);
}

export interface NgxOverviewClientProps {
  initial: NgxOverviewBoardPayload;
  gatedVisitor?: boolean;
  /** Place affichée (NGX par défaut). */
  market?: SecondaryMarketCode;
}

export default function NgxOverviewClient({ initial, gatedVisitor = false, market = "NGX" }: NgxOverviewClientProps) {
  const { t, format } = useMarketI18n(market);
  const exchange = getExchange(market);
  const def = MARKET_REGISTRY[market];
  const exchangeQuery = `exchange=${encodeURIComponent(market)}`;
  const [rows, setRows] = useState<NgxBoardRow[]>(initial.rows);
  const [kpis, setKpis] = useState<NgxMarketKpis>(initial.kpis);
  const [indices, setIndices] = useState<MarketIndexSnapshot[]>(initial.indices);
  const [sourceLabel, setSourceLabel] = useState(initial.sourceLabel);
  const [etfs, setEtfs] = useState(initial.etfs ?? []);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(() => formatSessionDate(initial.sessionDate, format));

  const applyPayload = useCallback(
    (payload: NgxOverviewBoardPayload) => {
      setRows(payload.rows);
      setKpis(payload.kpis);
      setIndices(payload.indices);
      setSourceLabel(payload.sourceLabel);
      setEtfs(payload.etfs ?? []);
      setLastUpdate(formatSessionDate(payload.sessionDate, format));
    },
    [format]
  );

  const reloadFromDb = useCallback(async () => {
    await preserveScrollDuring(async () => {
      try {
        const res = await fetch(`/api/market/ngx-board?${exchangeQuery}`, { cache: "no-store" });
        const json = await res.json();
        if (json.ok && json.data) {
          applyPayload(json.data as NgxOverviewBoardPayload);
        }
      } catch {
        // best-effort : le prochain cycle ou Actualiser suffira
      }
    });
  }, [applyPayload, exchangeQuery]);

  // Relecture douce : au plus toutes les 10 min, onglet visible uniquement
  // (le cron quotidien et « Actualiser les cours » apportent les nouveaux cours).
  const markFresh = useThrottledPoll(reloadFromDb);

  // Derniers cours live NGX (09:30–14:30 heure de Lagos : 60 s), mêmes lignes que
  // les notifications : seuls le cours, la variation et la date de séance changent.
  const sessionRef = useRef<string | null>(initial.sessionDate);
  const onLiveQuotes = useCallback(
    (changed: LatestQuote[]) => {
      const byTicker = new Map(changed.map((q) => [q.ticker, q]));
      setRows((prev) => {
        let dirty = false;
        const next = prev.map((row) => {
          const q = byTicker.get(row.ticker);
          if (!q || !(q.close > 0)) return row;
          if (row.close === q.close && row.changePercent === q.changePercent) return row;
          dirty = true;
          const fcfa = row.fcfa != null && row.close ? (row.fcfa / row.close) * q.close : row.fcfa;
          return { ...row, close: q.close, changePercent: q.changePercent, fcfa };
        });
        return dirty ? next : prev;
      });
      const newest = changed.reduce((max, q) => (q.date > max ? q.date : max), "");
      if (newest && (!sessionRef.current || newest > sessionRef.current)) {
        sessionRef.current = newest;
        setLastUpdate(formatSessionDate(newest, format));
      }
    },
    [format]
  );
  useLiveQuotes({ market, onChange: onLiveQuotes });

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await preserveScrollDuring(async () => {
        const res = await fetch(`/api/market/refresh-ngx-quotes?${exchangeQuery}`, { method: "POST", cache: "no-store" });
        const json = await res.json();
        if (json.ok && json.data) {
          applyPayload(json.data as NgxOverviewBoardPayload);
          markFresh();
        }
      });
    } finally {
      setRefreshing(false);
    }
  }, [applyPayload, markFresh, exchangeQuery]);

  return (
    <div className={styles.page} data-testid="ngx-overview">
      <MarketChrome
        lastUpdate={lastUpdate}
        refreshing={refreshing}
        onRefresh={handleRefresh}
        companiesCount={kpis.listed}
        totalMktCap={kpis.totalCapBn ?? 0}
        buySignals={gatedVisitor ? 0 : kpis.buySignals}
        gatedVisitor={gatedVisitor}
        avgYield={formatNgxAvgYield(kpis.avgYieldPercent)}
        indexPills={indices}
        currency={exchange.currency}
        capCurrency={def.currency.symbol}
        currencyLabel={t("ngx.market.currencyLabel")}
        exchangeCode={exchange.code}
        exchangeName={exchange.name}
        region={exchange.region}
        indexHref={(code) => secondaryIndexHref(market, code)}
        indicesFallbackHref={def.routes.indices}
      />

      {etfs.length > 0 ? <NgxEtfStrip etfs={etfs} market={market} /> : null}

      {rows.length === 0 ? (
        <EmptyState title={t("ngx.market.emptyTitle")} body={t("ngx.market.emptyBody")} />
      ) : (
        <NgxMarketBoard rows={rows} gatedVisitor={gatedVisitor} market={market} />
      )}

      <p className={ngxStyles.attribution}>
        {t("ngx.market.attribution")}{" "}
        {sourceLabel ? t("ngx.market.sourceLine", { source: translateDataSourceLabel(sourceLabel, t) }) : ""}
      </p>
    </div>
  );
}
