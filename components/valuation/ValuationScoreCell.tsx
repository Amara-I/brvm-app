"use client";

import { useI18n } from "@/components/i18n/I18nProvider";
import ScoreBadge from "@/components/ui/ScoreBadge";
import type { ValuationScore } from "@/lib/valuation/score";

/** Cellule de liste : Score valorisation, ou « Indispo. » (sans le confondre avec un score faible). */
export default function ValuationScoreCell({ score, className }: { score: ValuationScore | null; className?: string }) {
  const { t } = useI18n();
  if (!score) {
    return (
      <span className="ob-nd" title={t("valuation.unavailable")}>
        {t("valuation.unavailableShort")}
      </span>
    );
  }
  return <ScoreBadge score={score.score} className={className} title={t("valuation.scoreTip")} />;
}
