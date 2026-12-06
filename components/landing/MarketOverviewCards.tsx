import { MARKET_REGISTRY } from "@/lib/markets/registry";
import Link from "next/link";
import type { LandingMarket } from "@/lib/api/landing-markets";
import { getI18n } from "@/lib/i18n/get-i18n";
import { dataSourceLabel } from "@/lib/api/data-source-label";
import styles from "./MarketOverviewCards.module.css";

export default function MarketOverviewCards({ markets }: { markets: LandingMarket[] }) {
  const { format } = getI18n();
  const aria = `Marchés ${markets.map((m) => m.exchange).join(", ")}`;
  return <section className={styles.grid} aria-label={aria}>
    {markets.map(({ exchange, count, index, marketCapBn, marketCapDate }) => <article key={exchange} className={styles.card}>
      <h2><Link href={MARKET_REGISTRY[exchange].routes.overview}>{exchange}</Link></h2>
      <dl>
        <div><dt>{MARKET_REGISTRY[exchange].indices.headlineLabel}</dt><dd>{index ? format.decimal(index.value, 2) : "N/D"}</dd></div>
        <div><dt>Variation de séance</dt><dd>{index?.changePercent != null ? format.percent(index.changePercent, 2, true) : "N/D"}</dd></div>
        <div><dt>Sociétés actives dans la base</dt><dd>{count ?? "N/D"}</dd></div>
        <div><dt>Capitalisation officielle ({MARKET_REGISTRY[exchange].currency.code})</dt><dd>{marketCapBn != null ? `${format.decimal(marketCapBn, 1)} Mds ${MARKET_REGISTRY[exchange].currency.symbol}` : "N/D"}</dd></div>
      </dl>
      {marketCapBn != null
        ? <p>Capitalisation totale publiée par la place (séance du {marketCapDate ?? "N/D"}).</p>
        : <p>Capitalisation agrégée officielle non disponible dans ce flux ; aucune somme partielle présentée comme un total.</p>}
      <small>Source indice : {index ? dataSourceLabel(index.source) : "N/D"} · Séance : {index?.date ?? "N/D"}</small>
    </article>)}
  </section>;
}
