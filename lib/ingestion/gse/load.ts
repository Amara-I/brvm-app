// Lecture réseau des tables officielles GSE (référentiel + dernière séance).
//
// 2 pages HTML + 1 requête JSON par run, espacées du délai de politesse du
// registre (2 s, `lib/ingestion/http-client.ts`). robots.txt vérifié avant
// chaque requête. Le jeton wpDataTables est relu à chaque run.

import { fetchHtml, fetchJson } from "../http-client";
import { GSE_DAILY_COLUMNS, parseGseDailyRows, parseGseListedCompanies, type GseDailyRow, type GseListedRow } from "./official-list";
import { GSE_SUMMARY_COLUMNS, GSE_SUMMARY_DATE_COLUMN, parseGseMarketSummaryRows, type GseMarketSummaryRow } from "./market-summary";
import { buildGseReferential, type BuildGseReferentialResult } from "./referential";
import { GSE_LISTED_COMPANIES_URL, GSE_TABLES, GSE_TRADING_DATA_URL, gseTableAjaxUrl } from "./urls";
import { buildWdtForm, extractWdtNonce, parseWdtPayload } from "./wdt";

/** Lignes lues dans la table 39 : ~42 titres par séance → 2 à 3 séances. */
export const GSE_DAILY_PROBE_ROWS = 120;
/** Fenêtre de l'ingestion quotidienne (1.2) : ~5 séances, rattrape un cron manqué. */
export const GSE_DAILY_INGEST_ROWS = 240;
/** Séances lues dans la table 47 (indices) : variation calculée sur la séance précédente. */
export const GSE_SUMMARY_INGEST_ROWS = 10;

export interface GseTradingData {
  /** Lignes typées de la table 39 (sans date ni code : écartées). */
  daily: GseDailyRow[];
  /** Lignes brutes reçues de la table 39 (pour repérer une page pleine). */
  dailyReceived: number;
  dailyRequested: number;
  dailyTotal: number;
  /** Séances de la table 47 (indices), date décroissante. */
  summary: GseMarketSummaryRow[];
  warnings: string[];
}

/**
 * Une page HTML (jetons des tables 39 et 47) puis une requête JSON par table,
 * espacées du délai de politesse (2 s). Le jeton est relu à chaque run.
 * `summaryRows = 0` : table 47 non lue (rafraîchissement en séance).
 */
export async function loadGseTradingData(
  opts: { dailyRows?: number; summaryRows?: number; dailyStart?: number } = {},
): Promise<GseTradingData> {
  const dailyRequested = opts.dailyRows ?? GSE_DAILY_PROBE_ROWS;
  const summaryRows = opts.summaryRows ?? 0;
  const out: GseTradingData = { daily: [], dailyReceived: 0, dailyRequested, dailyTotal: 0, summary: [], warnings: [] };
  const page = await fetchHtml(GSE_TRADING_DATA_URL, { cacheTtlMs: 60_000 });

  const dailyNonce = extractWdtNonce(page, GSE_TABLES.dailyShares);
  if (!dailyNonce) {
    out.warnings.push("GSE : jeton wpDataTables de la table 39 introuvable (page modifiée ?)");
  } else {
    try {
      const payload = await fetchJson<unknown>(gseTableAjaxUrl(GSE_TABLES.dailyShares), {
        method: "POST",
        form: buildWdtForm({
          nonce: dailyNonce,
          columns: GSE_DAILY_COLUMNS.length,
          start: opts.dailyStart ?? 0,
          length: dailyRequested,
          orderColumn: 1,
          orderDir: "desc",
        }),
        cacheTtlMs: 60_000,
      });
      const parsed = parseWdtPayload(payload, GSE_DAILY_COLUMNS.length);
      if (!parsed) {
        out.warnings.push("GSE : réponse inattendue de la table 39");
      } else {
        out.daily = parseGseDailyRows(parsed.rows);
        out.dailyReceived = parsed.rows.length;
        out.dailyTotal = parsed.recordsTotal;
        if (out.daily.length < parsed.rows.length) {
          out.warnings.push(`GSE : ${parsed.rows.length - out.daily.length} ligne(s) sans date ni code écartée(s)`);
        }
      }
    } catch (err) {
      out.warnings.push(`GSE : table 39 illisible (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  if (summaryRows > 0) {
    const summaryNonce = extractWdtNonce(page, GSE_TABLES.marketSummary);
    if (!summaryNonce) {
      out.warnings.push("GSE : jeton wpDataTables de la table 47 introuvable (page modifiée ?)");
    } else {
      try {
        const payload = await fetchJson<unknown>(gseTableAjaxUrl(GSE_TABLES.marketSummary), {
          method: "POST",
          form: buildWdtForm({
            nonce: summaryNonce,
            columns: GSE_SUMMARY_COLUMNS.length,
            length: summaryRows,
            orderColumn: GSE_SUMMARY_DATE_COLUMN,
            orderDir: "desc",
          }),
          cacheTtlMs: 60_000,
        });
        const parsed = parseWdtPayload(payload, GSE_SUMMARY_COLUMNS.length);
        if (!parsed) out.warnings.push("GSE : réponse inattendue de la table 47");
        else out.summary = parseGseMarketSummaryRows(parsed.rows);
      } catch (err) {
        out.warnings.push(`GSE : table 47 illisible (${err instanceof Error ? err.message : String(err)})`);
      }
    }
  }
  return out;
}

export interface LoadGseReferentialResult extends BuildGseReferentialResult {
  ok: boolean;
  listed: GseListedRow[];
  daily: GseDailyRow[];
  warnings: string[];
}

export async function loadGseDailyRows(length = GSE_DAILY_PROBE_ROWS): Promise<{ rows: GseDailyRow[]; total: number; warnings: string[] }> {
  const data = await loadGseTradingData({ dailyRows: length });
  return { rows: data.daily, total: data.dailyTotal, warnings: data.warnings };
}

/**
 * Référentiel : page des sociétés + séance(s) de la table 39. `daily` permet de
 * réutiliser des lignes déjà lues (cron 1.2 : aucune requête en double).
 */
export async function loadGseReferential(opts: { daily?: GseDailyRow[] } = {}): Promise<LoadGseReferentialResult> {
  const warnings: string[] = [];
  let listed: GseListedRow[] = [];
  let daily: GseDailyRow[] = [];
  try {
    const html = await fetchHtml(GSE_LISTED_COMPANIES_URL, { cacheTtlMs: 60 * 60_000 });
    const parsed = parseGseListedCompanies(html);
    listed = parsed.rows;
    for (const board of ["MAIN", "ETF", "GAX"] as const) {
      if (!parsed.tablesFound.includes(board)) warnings.push(`GSE : table ${board} absente de la page des sociétés`);
    }
  } catch (err) {
    warnings.push(`GSE : page des sociétés illisible (${err instanceof Error ? err.message : String(err)})`);
  }
  if (opts.daily) {
    daily = opts.daily;
  } else {
    try {
      const loaded = await loadGseDailyRows();
      daily = loaded.rows;
      warnings.push(...loaded.warnings);
    } catch (err) {
      warnings.push(`GSE : table 39 illisible (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  const built = buildGseReferential(listed, daily);
  // Il faut la séance du jour pour juger des statuts ; la page seule ne suffit pas.
  const ok = daily.length > 0 && built.securities.length > 0;
  return { ...built, ok, listed, daily, warnings };
}
