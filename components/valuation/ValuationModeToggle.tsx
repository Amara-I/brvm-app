"use client";

import { useI18n } from "@/components/i18n/I18nProvider";
import styles from "./Valuation.module.css";

export type ScoreMode = "classic" | "valuation";

/** Bascule du score utilisé pour le classement et l'affichage (liste, screener). */
export default function ValuationModeToggle({
  value,
  onChange,
}: {
  value: ScoreMode;
  onChange: (mode: ScoreMode) => void;
}) {
  const { t } = useI18n();
  return (
    <div className={styles.toggle} role="group" aria-label={t("valuation.mode.aria")}>
      {(["classic", "valuation"] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          aria-pressed={value === mode}
          className={value === mode ? styles.toggleBtnActive : styles.toggleBtn}
          title={mode === "classic" ? t("valuation.classicTip") : t("valuation.scoreTip")}
          onClick={() => onChange(mode)}
        >
          {t(`valuation.mode.${mode}`)}
        </button>
      ))}
    </div>
  );
}
