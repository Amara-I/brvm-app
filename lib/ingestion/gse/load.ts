// Lecture réseau des tables officielles GSE (référentiel + dernière séance).
//
// 2 pages HTML + 1 requête JSON par run, espacées du délai de politesse du
// registre (2 s, `lib/ingestion/http-client.ts`). robots.txt vérifié avant
// chaque requête. Le jeton wpDataTables est relu à chaque run.

import { fetchHtml, fetchJson } from "../http-client";
import { GSE_DAILY_COLUMNS, parseGseDailyRows, parseGseListedCompanies, type GseDailyRow, type GseListedRow } from "./official-list";
import { buildGseReferential, type BuildGseReferentialResult } from "./referential";
import { GSE_LISTED_COMPANIES_URL, GSE_TABLES, GSE_TRADING_DATA_URL, gseTableAjaxUrl } from "./urls";
import { buildWdtForm, extractWdtNonce, parseWdtPayload } from "./wdt";

/** Lignes lues dans la table 39 : ~40 titres par séance → 2 à 3 séances. */
export const GSE_DAILY_PROBE_ROWS = 120;

export interface LoadGseReferentialResult extends BuildGseReferentialResult {
  ok: boolean;
  listed: GseListedRow[];
  daily: GseDailyRow[];
  warnings: string[];
}

export async function loadGseDailyRows(length = GSE_DAILY_PROBE_ROWS): Promise<{ rows: GseDailyRow[]; total: number; warnings: string[] }> {
  const warnings: string[] = [];
  const page = await fetchHtml(GSE_TRADING_DATA_URL, { cacheTtlMs: 60_000 });
  const nonce = extractWdtNonce(page, GSE_TABLES.dailyShares);
  if (!nonce) return { rows: [], total: 0, warnings: ["GSE : jeton wpDataTables de la table 39 introuvable (page modifiée ?)"] };
  const payload = await fetchJson<unknown>(gseTableAjaxUrl(GSE_TABLES.dailyShares), {
    method: "POST",
    form: buildWdtForm({ nonce, columns: GSE_DAILY_COLUMNS.length, length, orderColumn: 1, orderDir: "desc" }),
    cacheTtlMs: 60_000,
  });
  const parsed = parseWdtPayload(payload, GSE_DAILY_COLUMNS.length);
  if (!parsed) return { rows: [], total: 0, warnings: ["GSE : réponse inattendue de la table 39"] };
  const rows = parseGseDailyRows(parsed.rows);
  if (rows.length < parsed.rows.length) warnings.push(`GSE : ${parsed.rows.length - rows.length} ligne(s) sans date ni code écartée(s)`);
  return { rows, total: parsed.recordsTotal, warnings };
}

export async function loadGseReferential(): Promise<LoadGseReferentialResult> {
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
  try {
    const loaded = await loadGseDailyRows();
    daily = loaded.rows;
    warnings.push(...loaded.warnings);
  } catch (err) {
    warnings.push(`GSE : table 39 illisible (${err instanceof Error ? err.message : String(err)})`);
  }
  const built = buildGseReferential(listed, daily);
  // Il faut la séance du jour pour juger des statuts ; la page seule ne suffit pas.
  const ok = daily.length > 0 && built.securities.length > 0;
  return { ...built, ok, listed, daily, warnings };
}
