// Catalogue léger des indices pour la recherche (code, nom, place).
// Mis en cache 1 h, invalidé par l'étiquette d'ingestion `market-indices`.
import { prisma } from "@/lib/prisma";
import { cachedLoader, MARKET_INDICES_REVALIDATE_S, MARKET_INDICES_TAG } from "@/lib/cache/market-cache";
import type { IndexSearchSource } from "@/lib/search/documents";
import { onLiveExchanges } from "@/lib/markets/listing-scope";
import { isAuxiliaryIndexCode } from "@/lib/markets/registry";

export const getIndexSearchIndex = cachedLoader(
  async (): Promise<IndexSearchSource[]> => {
    // Places live seulement ; les séries auxiliaires (GSE_MCAP) ne sont pas des indices.
    const rows = await prisma.marketIndex.findMany({
      where: { exchange: onLiveExchanges() },
      select: { code: true, name: true, exchange: true },
      orderBy: [{ exchange: "asc" }, { name: "asc" }],
    });
    return rows.filter((row) => !isAuxiliaryIndexCode(row.code)).map((row) => ({
      code: row.code,
      name: row.name,
      exchange: String(row.exchange),
    }));
  },
  ["index-search-index-v2"],
  { revalidate: MARKET_INDICES_REVALIDATE_S, tags: [MARKET_INDICES_TAG] },
);
