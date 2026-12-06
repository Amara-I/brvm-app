import { LIVE_MARKET_CODES, MARKET_REGISTRY } from "@/lib/markets/registry";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { loadRecentIndexLevels } from "./market-summary-snapshot";
import type { ListingExchange } from "@/lib/markets/listing-scope";

export const getLandingMarkets = unstable_cache(async () => Promise.all(LIVE_MARKET_CODES.map(async (exchange) => {
  const [count, levels] = await Promise.all([
    prisma.company.count({ where: { isActive: true, exchange } }), loadRecentIndexLevels(exchange),
  ]);
  const { headlineCode, marketCapCode } = MARKET_REGISTRY[exchange].indices as { headlineCode: string; marketCapCode?: string };
  const index = levels.find((i) => i.code === headlineCode);
  const cap = marketCapCode ? levels.find((i) => i.code === marketCapCode) : undefined;
  // Série publiée en millions de la devise → milliards pour l'affichage.
  const marketCapBn = cap && Number.isFinite(cap.value) && cap.value > 0 ? cap.value / 1000 : null;
  return { exchange, count, index: index ?? null, marketCapBn, marketCapDate: cap?.date ?? null };
})), ["landing-markets-v2"], { revalidate: 60 });
export type LandingMarket = {
  exchange: ListingExchange;
  count: number | null;
  index: Awaited<ReturnType<typeof loadRecentIndexLevels>>[number] | null;
  /** Capitalisation officielle totale (milliards, devise de la place) quand la place la publie. */
  marketCapBn?: number | null;
  marketCapDate?: string | null;
};
