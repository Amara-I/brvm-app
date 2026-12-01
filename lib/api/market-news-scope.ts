import type { Prisma } from "@prisma/client";
import { LIVE_MARKET_CODES } from "@/lib/markets/registry";
import type { ListingExchange } from "@/lib/markets/listing-scope";
/**
 * Les articles historiques non étiquetés restent visibles dans « Tous ».
 * Un ticker sans place est borné aux places live : depuis la 0.2 le ticker
 * n'est unique que par place (ETI NGX / ETI GSE).
 */
export function marketNewsWhere(exchange?: ListingExchange, ticker?: string): Prisma.NewsArticleWhereInput {
  return {
    ...(ticker ? { company: { ticker, exchange: exchange ?? { in: [...LIVE_MARKET_CODES] } } } : {}),
    ...(exchange && !ticker ? { OR: [
      { company: { exchange } },
      { companyId: null, sourceName: { startsWith: `${exchange} · ` } },
    ] } : {}),
  };
}
