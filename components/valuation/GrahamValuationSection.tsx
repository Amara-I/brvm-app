"use client";

import { useI18n } from "@/components/i18n/I18nProvider";
import ScoreBadge from "@/components/ui/ScoreBadge";
import { contributionKey, formatContribution, type ValuationScore } from "@/lib/valuation/score";
import type { GuardCriterion, ValuationResult } from "@/lib/valuation/types";
import styles from "./Valuation.module.css";

function finite(x: number | null | undefined): x is number {
  return x != null && Number.isFinite(x);
}

const STATUS_CLASS: Record<GuardCriterion["status"], string> = {
  pass: styles.statusPass,
  fail: styles.statusFail,
  dormant: styles.statusDormant,
};

/** Section « Valorisation Graham » de la fiche société. */
export default function GrahamValuationSection({
  result,
  score,
  price,
  currency,
  asOf,
  referenceYieldConfigured,
}: {
  result: ValuationResult | null;
  score: ValuationScore | null;
  price: number | null;
  currency: string;
  asOf: string | null;
  referenceYieldConfigured: boolean;
}) {
  const { t, format } = useI18n();
  const money = (v: number | null | undefined) => (finite(v) ? format.money(v, currency) : t("common.nd"));
  const ratio = (v: number | null | undefined) => (finite(v) ? `${format.decimal(v, 1)}×` : t("common.nd"));

  if (!result || result.confidence === "unavailable") {
    const reason = result?.details.nullReason;
    return (
      <section className={styles.section} id="valorisation-graham" data-testid="graham-section">
        <div className={styles.head}>
          <h2 className={styles.title}>{t("valuation.section.title")}</h2>
          <span className={styles.pillMuted}>{t("valuation.unavailable")}</span>
        </div>
        <p className={styles.lead}>{reason ? t(`valuation.reason.${reason}`) : t("valuation.section.unavailableBody")}</p>
        <p className={styles.note}>{t("valuation.section.disclaimer")}</p>
      </section>
    );
  }

  const d = result.details;
  const signal = result.contribution_to_score;
  const contribLabel = `${formatContribution(signal)} (${t(`valuation.contrib.${contributionKey(signal)}`)})`;
  const gap = d.grahamGapPercent;
  const gapPill =
    finite(gap) && gap >= 0 ? styles.pillUp : finite(gap) && gap < 0 ? styles.pillDown : styles.pillMuted;
  const contribPill = signal > 0 ? styles.pillUp : signal < 0 ? styles.pillDown : styles.pillFlat;
  const showGrowth = referenceYieldConfigured && finite(result.graham_growth_value);

  return (
    <section className={styles.section} id="valorisation-graham" data-testid="graham-section">
      <div className={styles.head}>
        <div>
          <h2 className={styles.title}>{t("valuation.section.title")}</h2>
          <p className={styles.lead}>{t("valuation.section.lead")}</p>
        </div>
        <div className={styles.badges}>
          <span className={contribPill} title={t("valuation.section.contribution")}>
            {contribLabel}
          </span>
          <span className={result.confidence === "high" ? styles.pillUp : styles.pillFlat}>
            {t("valuation.section.reliabilityValue", { value: t(`valuation.confidence.${result.confidence}`) })}
          </span>
        </div>
      </div>

      <div className={styles.grid}>
        <div className={styles.cell}>
          <div className={styles.cellLabel}>
            <span
              className={styles.tip}
              title={t("valuation.section.grahamTip", { group: t(`valuation.group.${d.group}`) })}
            >
              {t("valuation.section.grahamNumber")}
            </span>
          </div>
          <div className={styles.cellValue}>{result.graham_number != null ? money(result.graham_number) : t(`valuation.reason.${d.nullReason ?? "missing_earnings"}`)}</div>
          {finite(price) ? <div className={styles.cellHint}>{money(price)}</div> : null}
        </div>
        <div className={styles.cell}>
          <div className={styles.cellLabel}>{t("valuation.section.gap")}</div>
          <div className={styles.cellValue}>
            {finite(gap) ? (
              <span className={gapPill}>
                {gap >= 0
                  ? t("valuation.section.gapUnder", { pct: format.percent(gap, 1) })
                  : t("valuation.section.gapOver", { pct: format.percent(-gap, 1) })}
              </span>
            ) : (
              t("common.nd")
            )}
          </div>
        </div>
        <div className={styles.cell}>
          <div className={styles.cellLabel}>
            <span className={styles.tip} title={t("valuation.section.growthTip", { warning: d.growthWarning })}>
              {t("valuation.section.growth")}
            </span>
          </div>
          <div className={styles.cellValue}>
            {showGrowth ? money(result.graham_growth_value) : <span className={styles.nd}>{t("valuation.section.growthHidden")}</span>}
          </div>
        </div>
        <div className={styles.cell}>
          <div className={styles.cellLabel}>
            {d.epsMode === "ttm" ? (
              <span className={styles.tip} title={t("valuation.section.epsTtmNote")}>
                {t("valuation.section.epsTtm")}
              </span>
            ) : (
              t("valuation.section.eps3y")
            )}
          </div>
          <div className={styles.cellValue}>{money(d.epsUsed)}</div>
          {d.epsYears.length > 0 ? (
            <div className={styles.cellHint}>{[...d.epsYears].sort((a, b) => a - b).join(" · ")}</div>
          ) : null}
        </div>
        <div className={styles.cell}>
          <div className={styles.cellLabel}>{t("valuation.section.bvps")}</div>
          <div className={styles.cellValue}>{money(d.bvps)}</div>
          {d.bvpsSource === "pbr" ? <div className={styles.cellHint}>{t("valuation.section.bvpsFromPbr")}</div> : null}
        </div>
        <div className={styles.cell}>
          <div className={styles.cellLabel}>
            {t("valuation.section.impliedPe")} · {t("valuation.section.impliedPb")}
          </div>
          <div className={styles.cellValue}>
            {ratio(d.impliedPe)} · {ratio(d.impliedPb)}
          </div>
          {finite(d.k) ? (
            <div className={styles.cellHint}>
              {t("valuation.section.k")} {format.decimal(d.k, 1)} —{" "}
              {d.kSource === "group"
                ? t("valuation.section.kSourceGroup", { peers: d.kPeers })
                : t("valuation.section.kSourceExchange", { peers: d.kPeers })}
            </div>
          ) : null}
        </div>
      </div>

      <div className={styles.split}>
        <div>
          <h3 className={styles.subTitle}>{t("valuation.section.methodsTitle")}</h3>
          <ul className={styles.list}>
            {d.fairValues.map((fv) => (
              <li key={fv.method}>
                <span>{t(`valuation.method.${fv.method}`)}</span>
                <strong>{money(fv.value)}</strong>
              </li>
            ))}
            <li>
              <span>{t("valuation.section.consensus")}</span>
              <strong>{money(d.consensus)}</strong>
            </li>
          </ul>
        </div>
        <div>
          <h3 className={styles.subTitle}>{t("valuation.section.guardsTitle")}</h3>
          <ul className={styles.list}>
            {d.guard.criteria.map((c) => (
              <li key={c.key}>
                <span>{t(`valuation.guard.${c.key}`, { threshold: c.threshold ?? "" })}</span>
                <strong className={STATUS_CLASS[c.status]}>{t(`valuation.guard.${c.status}`)}</strong>
              </li>
            ))}
          </ul>
          {result.warnings.includes("guard_downgrade") ? <p className={styles.warn}>{t("valuation.section.guardDowngrade")}</p> : null}
        </div>
        {score ? (
          <div>
            <h3 className={styles.subTitle}>
              {t("valuation.section.pillarsTitle")} <ScoreBadge score={score.score} outOf />
            </h3>
            <ul className={styles.list}>
              {(["valuation", "technical", "risk", "quality"] as const).map((key) => (
                <li key={key}>
                  <span>{t(`valuation.pillar.${key}`)}</span>
                  <strong>{score.breakdown[key] != null ? format.decimal(score.breakdown[key] as number, 1) : t("common.nd")}</strong>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <p className={styles.note}>
        {t("valuation.section.disclaimer")}
        {asOf ? <> · {t("valuation.section.asOf", { date: format.date(asOf) })}</> : null}
      </p>
    </section>
  );
}
