"use client";

import { useI18n } from "@/components/i18n/I18nProvider";
import ScoreBadge from "@/components/ui/ScoreBadge";
import SignalBadge from "@/components/ui/SignalBadge";
import type { ValuationScore } from "@/lib/valuation/score";
import type { ValuationConfidence } from "@/lib/valuation/types";
import type { SignalLabel } from "@/lib/ui/score-signal-tokens";
import styles from "./Valuation.module.css";

const CONFIDENCE_TO_LEVEL: Record<ValuationConfidence, string | null> = {
  high: "Élevée",
  medium: "Moyenne",
  unavailable: null,
};

/** Les deux scores côte à côte (fiche société). */
export default function ValuationScoreCompare({
  classicScore,
  classicSignal,
  classicConfidence,
  valuation,
  valuationConfidence,
  onSeeDetail,
}: {
  classicScore: number | null;
  classicSignal?: SignalLabel | null;
  classicConfidence?: string | null;
  valuation: ValuationScore | null;
  valuationConfidence: ValuationConfidence;
  onSeeDetail?: () => void;
}) {
  const { t } = useI18n();
  const level = CONFIDENCE_TO_LEVEL[valuationConfidence];
  return (
    <div data-testid="valuation-compare">
      <div className={styles.compare}>
        <div className={styles.compareTile}>
          <span className={styles.compareLabel} title={t("valuation.classicTip")}>
            {t("valuation.classicLabel")}
          </span>
          <div className={styles.compareValue}>
            <ScoreBadge score={classicScore} outOf />
            {classicSignal ? <SignalBadge label={classicSignal} confidence={classicConfidence} /> : null}
          </div>
        </div>
        <div className={styles.compareTileActive}>
          <span className={styles.compareLabel} title={t("valuation.scoreTip")}>
            {t("valuation.scoreLabel")}
          </span>
          {valuation ? (
            <div className={styles.compareValue}>
              <ScoreBadge score={valuation.score} outOf title={t("valuation.scoreTip")} />
              <SignalBadge label={valuation.signal.label as SignalLabel} confidence={level} />
            </div>
          ) : (
            <span className={styles.nd}>{t("valuation.unavailable")}</span>
          )}
          {valuation && level ? (
            <span className={styles.nd}>
              {t("valuation.section.reliabilityValue", { value: t(`valuation.confidence.${valuationConfidence}`) })}
            </span>
          ) : null}
        </div>
      </div>
      <p className={styles.compareNote}>{t("valuation.compareNote")}</p>
      {onSeeDetail ? (
        <button type="button" className={styles.linkBtn} onClick={onSeeDetail}>
          {t("valuation.seeDetail")} →
        </button>
      ) : null}
    </div>
  );
}
