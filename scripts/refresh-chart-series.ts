// Rebuild CLI des séries graphes précalculées.
//   npx ts-node scripts/refresh-chart-series.ts
//   npx ts-node scripts/refresh-chart-series.ts SNTS SGBC --budget-ms=20000
//   npx ts-node scripts/refresh-chart-series.ts --exchange=GSE   (place cachée : écriture seule)

import { prisma } from "../lib/prisma";
import { refreshChartSeries } from "../lib/charts/refresh-chart-series";
import { isDbMarketCode } from "../lib/markets/registry";

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("❌ DATABASE_URL manquant");
    process.exit(2);
  }
  const argv = process.argv.slice(2);
  const flags = argv.filter((a) => a.startsWith("--"));
  const symbols = argv.filter((a) => !a.startsWith("--")).map((s) => s.toUpperCase());
  const budget = Number(flags.find((f) => f.startsWith("--budget-ms="))?.split("=")[1]);
  const exchangeRaw = flags.find((f) => f.startsWith("--exchange="))?.split("=")[1]?.toUpperCase();
  if (exchangeRaw && !isDbMarketCode(exchangeRaw)) {
    console.error(`❌ place inconnue : ${exchangeRaw}`);
    process.exit(2);
  }
  const summary = await refreshChartSeries({
    symbols: symbols.length ? symbols : undefined,
    exchange: exchangeRaw && isDbMarketCode(exchangeRaw) ? exchangeRaw : undefined,
    timeBudgetMs: Number.isFinite(budget) && budget > 0 ? budget : undefined,
  });
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((err) => {
    console.error("❌", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
