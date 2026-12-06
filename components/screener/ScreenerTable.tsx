"use client";

// Screener premium — filtres thématiques + tri par colonne.

import { useCallback, useMemo, useState } from "react";
import LockedTeaser from "@/components/entitlements/LockedTeaser";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n/I18nProvider";
import { displayRiskSummary } from "@/components/marche/market-copy";
import { C } from "@/lib/theme/colors";
import { usePersistedState } from "@/lib/ui/use-persisted-state";
import type { CompanyWithMetrics } from "@/lib/calc/market-summary-stats";
import ColumnFilterRow from "@/components/ui/ColumnFilterRow";
import CompanyMark from "@/components/ui/CompanyMark";
import ChangeValue from "@/components/ui/ChangeValue";
import SignalBadge from "@/components/ui/SignalBadge";
import ScoreBadge from "@/components/ui/ScoreBadge";
import ConfidenceDot from "@/components/ui/ConfidenceDot";
import ScoreSignalLegend from "@/components/ui/ScoreSignalLegend";
import {
  applyColumnSort,
  type ColumnFilterDef,
  type ColumnSortState,
} from "@/lib/ui/column-filters";
import ValuationModeToggle, { type ScoreMode } from "@/components/valuation/ValuationModeToggle";
import ValuationScoreCell from "@/components/valuation/ValuationScoreCell";
import { valuationScoreForRow, type ValuationLiteMap } from "@/lib/valuation/view";
import type { ValuationScore } from "@/lib/valuation/score";
import styles from "./Screener.module.css";

type FilterKey = "rentabilite" | "dividendes" | "croissance" | "valorisation" | "solidite";

function num(v: string | number): number {
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isNaN(n) ? -Infinity : n;
}

export default function ScreenerTable({
  companies,
  gatedVisitor = false,
  valuations = null,
}: {
  companies: CompanyWithMetrics[];
  gatedVisitor?: boolean;
  /** Score valorisation (Graham calibré) par ticker ; null = indisponible ou visiteur restreint. */
  valuations?: ValuationLiteMap | null;
}) {
  const { t, labels, locale } = useI18n();
  const pathname = usePathname();
  const pageKey = `ouestbourse:screener:${pathname}`;
  const [active, setActive] = usePersistedState<FilterKey>(`${pageKey}:active`, "rentabilite");
  const [sector, setSector] = usePersistedState(`${pageKey}:sector`, "Tous");
  const [country, setCountry] = usePersistedState(`${pageKey}:country`, "Tous");
  const [query, setQuery] = usePersistedState(`${pageKey}:query`, "");
  const [colSort, setColSort] = useState<ColumnSortState | null>(null);
  const [scoreMode, setScoreMode] = usePersistedState<ScoreMode>(`${pageKey}:scoreMode`, "classic");
  const valuationEnabled = !gatedVisitor && valuations != null;
  const mode: ScoreMode = valuationEnabled ? scoreMode : "classic";

  const valuationByTicker = useMemo(() => {
    const map = new Map<string, ValuationScore | null>();
    if (!valuations) return map;
    for (const { co, metrics } of companies) {
      map.set(co.ticker, valuationScoreForRow(valuations.byTicker[co.ticker], metrics, valuations.weights));
    }
    return map;
  }, [companies, valuations]);
  /** Score de classement selon le mode (valorisation indisponible → en fin de liste). */
  const rankScore = useCallback(
    (row: CompanyWithMetrics) =>
      mode === "valuation" ? (valuationByTicker.get(row.co.ticker)?.score ?? -1) : row.metrics.score,
    [mode, valuationByTicker]
  );

  const filters: Array<{ key: FilterKey; label: string }> = [
    { key: "rentabilite", label: t("screener.filters.profitability") },
    { key: "dividendes", label: t("screener.filters.dividends") },
    { key: "croissance", label: t("screener.filters.growth") },
    { key: "valorisation", label: t("screener.filters.valuation") },
    { key: "solidite", label: t("screener.filters.quality") },
  ];

  const colDefs = useMemo<ColumnFilterDef<CompanyWithMetrics>[]>(
    () => [
      {
        key: "company",
        label: t("screener.columns.company"),
        sortKind: "text",
        getValue: ({ co }) => `${co.ticker} ${co.name}`,
      },
      { key: "sector", label: t("screener.columns.sector"), sortKind: "text", getValue: ({ co }) => co.sector },
      { key: "country", label: t("screener.columns.country"), sortKind: "text", getValue: ({ co }) => co.country },
      { key: "score", label: t("screener.columns.score"), sortKind: "number", getValue: ({ metrics }) => String(metrics.score) },
      ...(valuationEnabled
        ? [
            {
              key: "valuationScore",
              label: t("valuation.scoreShort"),
              sortKind: "number" as const,
              getValue: ({ co }: CompanyWithMetrics) => {
                const v = valuationByTicker.get(co.ticker);
                return v ? String(v.score) : "N/D";
              },
            },
          ]
        : []),
      {
        key: "perf5",
        label: t("screener.columns.perf5"),
        sortKind: "number",
        getValue: ({ metrics }) => String(metrics.perf5Percent),
      },
      {
        key: "yield",
        label: t("screener.columns.yield"),
        sortKind: "number",
        getValue: ({ metrics }) => String(metrics.dividendYieldPercent),
      },
      {
        key: "per",
        label: t("screener.columns.per"),
        sortKind: "number",
        getValue: ({ co }) => (co.per > 0 ? co.per.toFixed(1) : "N/D"),
      },
      {
        key: "signal",
        label: t("screener.columns.signal"),
        sortKind: "text",
        getValue: ({ co, metrics }) =>
          mode === "valuation" ? (valuationByTicker.get(co.ticker)?.signal.label ?? "N/D") : metrics.signal.label,
      },
      {
        key: "risk",
        label: t("screener.columns.risk"),
        sortKind: "number",
        getValue: ({ metrics }) => String(metrics.riskAnalysis.riskScore),
      },
      {
        key: "confidence",
        label: t("screener.columns.confidence"),
        sortKind: "text",
        getValue: ({ metrics }) => metrics.confidence,
      },
    ],
    [t, valuationEnabled, valuationByTicker, mode]
  );

  const sectors = useMemo(
    () => ["Tous", ...Array.from(new Set(companies.map((c) => c.co.sector))).sort((a, b) => a.localeCompare(b, "fr"))],
    [companies]
  );
  const countries = useMemo(
    () => ["Tous", ...Array.from(new Set(companies.map((c) => c.co.country))).sort((a, b) => a.localeCompare(b, "fr"))],
    [companies]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = companies.filter(({ co }) => {
      if (sector !== "Tous" && co.sector !== sector) return false;
      if (country !== "Tous" && co.country !== country) return false;
      if (!q) return true;
      return co.ticker.toLowerCase().includes(q) || co.name.toLowerCase().includes(q);
    });
    if (!colSort && !gatedVisitor) {
      switch (active) {
        case "rentabilite":
          list = [...list].sort((a, b) => rankScore(b) - rankScore(a));
          break;
        case "dividendes":
          list = [...list].sort((a, b) => num(b.metrics.dividendYieldPercent) - num(a.metrics.dividendYieldPercent));
          break;
        case "croissance":
          list = [...list].sort((a, b) => num(b.metrics.perf5Percent) - num(a.metrics.perf5Percent));
          break;
        case "valorisation":
          list = list.filter((c) => c.co.per > 0).sort((a, b) => a.co.per - b.co.per);
          break;
        case "solidite":
          list = [...list].sort((a, b) => {
            // Moins de risque + meilleure confiance d'abord
            const dRisk = a.metrics.riskAnalysis.riskScore - b.metrics.riskAnalysis.riskScore;
            if (dRisk !== 0) return dRisk;
            const rank = (c: string) => (c === "Élevée" ? 2 : c === "Moyenne" ? 1 : 0);
            const d = rank(b.metrics.confidence) - rank(a.metrics.confidence);
            return d !== 0 ? d : rankScore(b) - rankScore(a);
          });
          break;
      }
      return list;
    }
    if (active === "valorisation" && !gatedVisitor) {
      list = list.filter((c) => c.co.per > 0);
    }
    return applyColumnSort(list, colDefs, colSort);
  }, [companies, active, sector, country, query, colSort, colDefs, gatedVisitor, rankScore]);

  return (
    <div className={styles.shell} data-align-left>
      <div className={styles.toolbar}>
        <div className={styles.chips}>
          {gatedVisitor ? (
            <LockedTeaser body={t("entitlements.screenerFilters")} />
          ) : (
            filters.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setActive(f.key);
                  setColSort(null);
                }}
                aria-pressed={active === f.key}
                className={active === f.key ? styles.chipActive : styles.chip}
              >
                {f.label}
              </button>
            ))
          )}
        </div>
        <div className={styles.filters}>
          <label className={styles.filterLabel}>
            {t("screener.sector")}
            <select value={sector} onChange={(e) => setSector(e.target.value)} className={styles.select}>
              {sectors.map((s) => (
                <option key={s} value={s}>
                  {s === "Tous" ? t("screener.all") : labels.sector(s)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.filterLabel}>
            {t("screener.country")}
            <select value={country} onChange={(e) => setCountry(e.target.value)} className={styles.select}>
              {countries.map((c) => (
                <option key={c} value={c}>
                  {c === "Tous" ? t("screener.all") : labels.country(c)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.filterLabel}>
            {t("screener.search")}
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("screener.searchPlaceholder")}
              className={styles.search}
            />
          </label>
        </div>
        {valuationEnabled ? <ValuationModeToggle value={mode} onChange={(m) => { setScoreMode(m); setColSort(null); }} /> : null}
        <div className={styles.resultCount}>
          {t(filtered.length > 1 ? "screener.resultsMany" : "screener.resultsOne", { count: filtered.length })}
        </div>
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <ColumnFilterRow columns={colDefs} sort={colSort} onSortChange={setColSort} />
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={valuationEnabled ? 11 : 10} className={styles.empty}>
                  {t("screener.emptyRow")}
                </td>
              </tr>
            ) : (
              filtered.map(({ co, metrics }) => {
                const valuationScore = valuationByTicker.get(co.ticker) ?? null;
                const showValuationSignal = mode === "valuation";
                return (
                <tr key={co.ticker}>
                  <td>
                    <Link href={`/actions/${co.ticker}`} className={styles.tickerLink}>
                      <span className="ob-ticker-with-mark">
                        <CompanyMark ticker={co.ticker} name={co.name} size={24} market="BRVM" />
                        <span aria-hidden="true">{co.countryFlag}</span>
                        <strong>{co.ticker}</strong>
                      </span>
                      <span className={styles.nameDim}> — {co.name}</span>
                    </Link>
                  </td>
                  <td className={styles.dim}>{labels.sector(co.sector)}</td>
                  <td className={styles.dim}>{labels.country(co.country)}</td>
                  <td>
                    {gatedVisitor ? <LockedTeaser compact /> : <ScoreBadge score={metrics.score} />}
                  </td>
                  {valuationEnabled ? (
                    <td>
                      <ValuationScoreCell score={valuationScore} />
                    </td>
                  ) : null}
                  <td>
                    {gatedVisitor ? (
                      <LockedTeaser compact />
                    ) : metrics.perf5Percent !== "N/D" ? (
                      <ChangeValue value={num(metrics.perf5Percent)} digits={1} />
                    ) : (
                      <span className="ob-nd">N/D</span>
                    )}
                  </td>
                  <td className="ob-num" style={{ color: C.teal }}>
                    {metrics.dividendYieldPercent}%
                  </td>
                  <td className="ob-num">{gatedVisitor ? <LockedTeaser compact /> : co.per > 0 ? co.per.toFixed(1) : <span className="ob-nd">N/D</span>}</td>
                  <td>
                    {gatedVisitor ? (
                      <LockedTeaser compact />
                    ) : showValuationSignal ? (
                      valuationScore ? (
                        <SignalBadge label={valuationScore.signal.label} title={t("valuation.scoreTip")} />
                      ) : (
                        <span className="ob-nd">{t("valuation.unavailableShort")}</span>
                      )
                    ) : (
                      <SignalBadge
                        label={metrics.signal.label}
                        title={labels.signalSummary({
                          label: metrics.signal.label,
                          score: metrics.score,
                          confidence: metrics.confidence,
                          signalSummary: metrics.signalSummary,
                          signalReasons: metrics.signalReasons,
                        })}
                      />
                    )}
                  </td>
                  <td
                    title={gatedVisitor ? undefined : displayRiskSummary(metrics.riskAnalysis, locale, labels)}
                    style={{
                      color:
                        gatedVisitor || metrics.riskAnalysis.riskScore < 40
                          ? C.green
                          : metrics.riskAnalysis.riskScore > 65
                            ? C.red
                            : C.gold,
                      fontWeight: 600,
                      fontSize: "0.72rem",
                      cursor: gatedVisitor ? "default" : "help",
                    }}
                  >
                    {gatedVisitor ? <LockedTeaser compact /> : labels.riskTier(metrics.riskAnalysis.riskTier)}
                  </td>
                  <td className={styles.dim}>
                    {gatedVisitor ? <LockedTeaser compact /> : <ConfidenceDot value={metrics.confidence} />}
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <ScoreSignalLegend />
    </div>
  );
}
