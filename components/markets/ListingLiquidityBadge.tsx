"use client";

// Pastille « Suspendu » / « Sans échange » à côté d'un cours (places qui publient
// ces drapeaux, ex. GSE). Rien n'est affiché quand la place ne les publie pas.

import { useI18n } from "@/components/i18n/I18nProvider";
import { listingLiquidityFlag, type ListingLiquidity } from "@/lib/markets/listing-liquidity";
import styles from "./ListingLiquidity.module.css";

export default function ListingLiquidityBadge({ liquidity }: { liquidity: ListingLiquidity | null | undefined }) {
  const { t, format } = useI18n();
  const flag = listingLiquidityFlag(liquidity);
  if (!flag || !liquidity) return null;
  if (flag === "suspended") {
    return (
      <span className={`${styles.flag} ${styles.suspended}`} title={t("market.liquidityFlag.suspendedTitle")} data-testid="liquidity-suspended">
        {t("market.liquidityFlag.suspended")}
      </span>
    );
  }
  const title =
    liquidity.noTradeStreak > 1
      ? t("market.liquidityFlag.noTradeStreakTitle", { count: format.integer(liquidity.noTradeStreak) })
      : t("market.liquidityFlag.noTradeTitle");
  return (
    <span className={styles.flag} title={title} data-testid="liquidity-no-trade">
      {t("market.liquidityFlag.noTrade")}
    </span>
  );
}
