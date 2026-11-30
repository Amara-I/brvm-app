import { LIVE_MARKET_CODES, MARKET_REGISTRY } from "@/lib/markets/registry";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { loadRecentIndexLevels } from "./market-summary-snapshot";
import type { ListingExchange } from "@/lib/markets/listing-scope";

export const getLandingMarkets = unstable_cache(async () => Promise.all(LIVE_MARKET_CODES.map(async (exchange) => {
  const [count, levels] = await Promise.all([
    prisma.company.count({ where: { isActive: true, exchange } }), loadRecentIndexLevels(exchange),
  ]);
  const index = levels.find((i) => i.code === MARKET_REGISTRY[exchange].indices.headlineCode);
  return { exchange, count, index: index ?? null };
})), ["landing-markets-v1"], { revalidate: 60 });
export type LandingMarket = { exchange: ListingExchange; count: number | null; index: Awaited<ReturnType<typeof loadRecentIndexLevels>>[number] | null };
