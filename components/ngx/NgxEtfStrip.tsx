"use client";

// ETF d'une place secondaire (ex. NewGold GLD à la GSE) : affichés au niveau des
// indices, jamais dans les listes de sociétés (lib/markets/instrument-type.ts).

import Link from "next/link";
import ChangeValue from "@/components/ui/ChangeValue";
import { useMarketI18n } from "@/components/markets/useMarketI18n";
import styles from "@/components/markets/ListingLiquidity.module.css";
import type { NgxEtfRow } from "@/lib/markets/ngx-overview-board";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import { secondarySheetHref, type SecondaryMarketCode } from "@/lib/markets/secondary-market";

export default function NgxEtfStrip({ etfs, market }: { etfs: NgxEtfRow[]; market: SecondaryMarketCode }) {
  const { t, format } = useMarketI18n(market);
  const currency = MARKET_REGISTRY[market].currency.code;
  if (etfs.length === 0) return null;
  return (
    <section className={styles.etfStrip} aria-label={t("market.etf.title")} data-testid="market-etfs">
      <h2 className={styles.etfTitle}>{t("market.etf.title")}</h2>
      <ul className={styles.etfList}>
        {etfs.map((etf) => (
          <li key={etf.ticker}>
            <Link href={secondarySheetHref(market, etf.ticker)} className={styles.etfItem} title={etf.name}>
              <span className={styles.etfTicker}>{etf.ticker}</span>
              <span className={styles.etfName}>{etf.name}</span>
              <span className={styles.etfPrice}>{etf.close == null ? "N/D" : format.money(etf.close, currency)}</span>
              <ChangeValue value={etf.changePercent} />
              <span className={styles.etfFcfa}>{etf.fcfa == null ? "N/D" : format.money(etf.fcfa, "XOF")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
