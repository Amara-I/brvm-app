// URLs officielles de la Ghana Stock Exchange (gse.com.gh, WordPress + wpDataTables).
// robots.txt : `User-agent: * Allow: /` (Content-Signal : search=yes, ai-train=no,
// use=reference). Délai de politesse : `crawlDelaySeconds` du registre (2 s).

export const GSE_ORIGIN = "https://gse.com.gh";

/** Page « Listed Companies » : tables 34 (Main Market), 35 (ETF), 36 (GAX), 37 (GFIM, obligations, ignorée). */
export const GSE_LISTED_COMPANIES_URL = `${GSE_ORIGIN}/listed-companies/`;
/** Page « Trading and Data » : jetons des tables 39 (cours) et 47 (indices). */
export const GSE_TRADING_DATA_URL = `${GSE_ORIGIN}/trading-and-data/`;

export const GSE_TABLES = {
  mainMarket: 34,
  etf: 35,
  alternativeMarket: 36,
  fixedIncome: 37,
  dailyShares: 39,
  marketSummary: 47,
} as const;

export type GseTableId = (typeof GSE_TABLES)[keyof typeof GSE_TABLES];

/** Point d'entrée DataTables côté serveur (POST formulaire + jeton `wdtNonce`). */
export function gseTableAjaxUrl(tableId: number): string {
  return `${GSE_ORIGIN}/wp-admin/admin-ajax.php?action=get_wdtable&table_id=${tableId}`;
}
