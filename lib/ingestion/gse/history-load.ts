// Phase 1.3 — lecture paginée des tables officielles GSE pour l'historique.
//
// Table 39 triée par date décroissante PUIS par identifiant décroissant
// (tri secondaire stable : une séance coupée entre deux pages n'est ni
// perdue ni doublée). On s'arrête dès qu'une page atteint une séance
// antérieure à `from` : la séance de `from` est alors complète.
// Lecture polie : délai de 2 s par hôte et robots.txt (http-client), pages
// de 1 000 lignes (~25 séances), jeton wpDataTables relu au besoin.

import { fetchHtml, fetchJson } from "../http-client";
import { GSE_SUMMARY_COLUMNS, GSE_SUMMARY_DATE_COLUMN, parseGseMarketSummaryRows, type GseMarketSummaryRow } from "./market-summary";
import { GSE_DAILY_COLUMNS, parseGseDailyRows, type GseDailyRow } from "./official-list";
import { GSE_TABLES, GSE_TRADING_DATA_URL, gseTableAjaxUrl } from "./urls";
import { buildWdtForm, extractWdtNonce, parseWdtPayload } from "./wdt";

export const GSE_HISTORY_PAGE_ROWS = 1_000;
/** Garde-fou : ~190 pages pour tout l'historique officiel (~2007). */
export const GSE_HISTORY_MAX_PAGES = 220;

export interface GseHistoryPage {
  start: number;
  rows: string[][];
  recordsTotal: number;
}

export interface LoadGseHistoryResult {
  daily: GseDailyRow[];
  summary: GseMarketSummaryRow[];
  pages: GseHistoryPage[];
  summaryRaw: string[][];
  recordsTotal: number;
  /** Lignes brutes sans date ou sans code (écartées). */
  rejectedRows: number;
  warnings: string[];
}

/** Formulaire DataTables avec tri secondaire (colonne 0 = wdt_ID). */
export function buildHistoryForm(nonce: string, start: number, length: number): Record<string, string> {
  return {
    ...buildWdtForm({ nonce, columns: GSE_DAILY_COLUMNS.length, start, length, orderColumn: 1, orderDir: "desc" }),
    "order[1][column]": "0",
    "order[1][dir]": "desc",
  };
}

/** Date ISO la plus ancienne d'une page brute (null si aucune date lisible). */
function oldestDate(rows: readonly (readonly string[])[]): string | null {
  let min: string | null = null;
  for (const r of parseGseDailyRows(rows)) if (!min || r.date < min) min = r.date;
  return min;
}

export async function loadGseHistory(opts: {
  from: string;
  pageRows?: number;
  maxPages?: number;
  onPage?: (page: GseHistoryPage, oldest: string | null) => void;
}): Promise<LoadGseHistoryResult> {
  const pageRows = opts.pageRows ?? GSE_HISTORY_PAGE_ROWS;
  const maxPages = opts.maxPages ?? GSE_HISTORY_MAX_PAGES;
  const out: LoadGseHistoryResult = { daily: [], summary: [], pages: [], summaryRaw: [], recordsTotal: 0, rejectedRows: 0, warnings: [] };

  const html = await fetchHtml(GSE_TRADING_DATA_URL, { cacheTtlMs: 0 });
  const dailyNonce = extractWdtNonce(html, GSE_TABLES.dailyShares);
  const summaryNonce = extractWdtNonce(html, GSE_TABLES.marketSummary);
  if (!dailyNonce) throw new Error("GSE : jeton wpDataTables de la table 39 introuvable");

  const raw: string[][] = [];
  for (let i = 0; i < maxPages; i++) {
    const start = i * pageRows;
    const payload = await fetchJson<unknown>(gseTableAjaxUrl(GSE_TABLES.dailyShares), {
      method: "POST",
      form: buildHistoryForm(dailyNonce, start, pageRows),
      cacheTtlMs: 0,
      timeoutMs: 60_000,
    });
    const parsed = parseWdtPayload(payload, GSE_DAILY_COLUMNS.length);
    if (!parsed) throw new Error(`GSE : réponse inattendue de la table 39 (start=${start})`);
    const page = { start, rows: parsed.rows, recordsTotal: parsed.recordsTotal };
    out.pages.push(page);
    out.recordsTotal = parsed.recordsTotal;
    raw.push(...parsed.rows);
    const oldest = oldestDate(parsed.rows);
    opts.onPage?.(page, oldest);
    if (parsed.rows.length < pageRows) break;
    if (oldest && oldest < opts.from) break;
    if (i === maxPages - 1) out.warnings.push(`GSE : arrêt au garde-fou de ${maxPages} pages`);
  }
  out.daily = parseGseDailyRows(raw);
  out.rejectedRows = raw.length - out.daily.length;

  if (!summaryNonce) {
    out.warnings.push("GSE : jeton de la table 47 introuvable — indices non lus");
  } else {
    const payload = await fetchJson<unknown>(gseTableAjaxUrl(GSE_TABLES.marketSummary), {
      method: "POST",
      form: buildWdtForm({ nonce: summaryNonce, columns: GSE_SUMMARY_COLUMNS.length, length: 5_000, orderColumn: GSE_SUMMARY_DATE_COLUMN, orderDir: "desc" }),
      cacheTtlMs: 0,
      timeoutMs: 60_000,
    });
    const parsed = parseWdtPayload(payload, GSE_SUMMARY_COLUMNS.length);
    if (!parsed) out.warnings.push("GSE : réponse inattendue de la table 47");
    else {
      out.summaryRaw = parsed.rows;
      out.summary = parseGseMarketSummaryRows(parsed.rows);
      if (parsed.recordsTotal > parsed.rows.length) out.warnings.push(`GSE : table 47 tronquée (${parsed.rows.length}/${parsed.recordsTotal})`);
    }
  }
  return out;
}
