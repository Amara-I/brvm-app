// Parseurs des tables officielles GSE (sans réseau, testés sur fixtures réelles).
//
// - `parseGseListedCompanies` : page « Listed Companies » (HTML rendu côté
//   serveur), tables 34 (Main Market), 35 (ETF), 36 (Ghana Alternative Market).
//   La table 37 (GFIM, obligations d'entreprises) est hors périmètre.
// - `parseGseDailyRows` : table 39 « Daily Shares & ETFs » (JSON DataTables),
//   une ligne par titre et par séance. Clôture = VWAP.

import * as cheerio from "cheerio";
import { GSE_TABLES } from "./urls";
import { normalizeGseCode } from "./ticker-aliases";

export type GseBoard = "MAIN" | "GAX" | "ETF";

export interface GseListedRow {
  ticker: string;
  rawSymbol: string;
  name: string;
  board: GseBoard;
  /** Date de cotation ISO (YYYY-MM-DD) si publiée. */
  listedSince: string | null;
  issuedShares: number | null;
}

export interface GseDailyRow {
  /** Séance ISO (YYYY-MM-DD). */
  date: string;
  ticker: string;
  rawCode: string;
  suspended: boolean;
  yearHigh: number | null;
  yearLow: number | null;
  prevCloseVwap: number | null;
  open: number | null;
  last: number | null;
  /** Clôture officielle (VWAP). */
  closeVwap: number | null;
  change: number | null;
  bid: number | null;
  offer: number | null;
  volume: number | null;
  value: number | null;
}

/** Colonnes de la table 39 (ordre de l'API, vérifié le 01/12/2026). */
export const GSE_DAILY_COLUMNS = [
  "wdt_ID",
  "dailydate",
  "sharecode",
  "yearhighgh",
  "yearlowgh",
  "previousclosingpricevwapgh",
  "openingpricegh",
  "lasttransactionpricegh",
  "closingpricevwapgh",
  "pricechangegh",
  "closingbidpricegh",
  "closingofferpricegh",
  "totalsharestraded",
  "totalvaluetradedgh",
] as const;

const BOARD_BY_TABLE: ReadonlyArray<[number, GseBoard]> = [
  [GSE_TABLES.mainMarket, "MAIN"],
  [GSE_TABLES.etf, "ETF"],
  [GSE_TABLES.alternativeMarket, "GAX"],
];

/** `21/12/2022` → `2022-12-21` ; null si vide ou invalide. */
export function parseGseDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  if (!m) return null;
  const [, d, mo, y] = m;
  const day = Number(d);
  const month = Number(mo);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** `1,234.50` → 1234.5 ; vide → null. */
export function parseGseNumber(raw: string | null | undefined): number | null {
  const s = String(raw ?? "").replace(/[,\s\u00a0]/g, "").trim();
  if (!s || s === "-") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Nombre d'actions émises (« 417,339,100 (Ordinary Shares) ») ; null si illisible ou abrégé. */
export function parseIssuedShares(raw: string): number | null {
  const m = /(\d{1,3}(?:[,.]\d{3})+|\d{4,})/.exec(raw);
  if (!m) return null;
  const n = Number(m[1]!.replace(/[,.]/g, ""));
  return Number.isFinite(n) && n >= 10_000 ? n : null;
}

function clean(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

export function parseGseListedCompanies(html: string): { rows: GseListedRow[]; tablesFound: GseBoard[] } {
  const $ = cheerio.load(html);
  const rows: GseListedRow[] = [];
  const tablesFound: GseBoard[] = [];
  for (const [tableId, board] of BOARD_BY_TABLE) {
    const table = $(`table[data-wpdatatable_id="${tableId}"]`).first();
    if (table.length === 0) continue;
    tablesFound.push(board);
    const headers = table
      .find("thead th")
      .toArray()
      .map((th) => clean($(th).text()).toLowerCase());
    const col = (re: RegExp) => headers.findIndex((h) => re.test(h));
    const symbolCol = col(/^symbol$/);
    const nameCol = col(/^company$/);
    const listedCol = col(/^date listed$/);
    const sharesCol = col(/^issued shares$/);
    if (symbolCol < 0 || nameCol < 0) continue;
    table.find("tbody tr").each((_, tr) => {
      const cells = $(tr)
        .find("td")
        .toArray()
        .map((td) => clean($(td).text()));
      const code = normalizeGseCode(cells[symbolCol] ?? "");
      const name = cells[nameCol] ?? "";
      if (!code || !name) return;
      rows.push({
        ticker: code.ticker,
        rawSymbol: code.raw,
        name,
        board,
        listedSince: listedCol >= 0 ? parseGseDate(cells[listedCol] ?? "") : null,
        issuedShares: sharesCol >= 0 ? parseIssuedShares(cells[sharesCol] ?? "") : null,
      });
    });
  }
  return { rows, tablesFound };
}

/** Lignes brutes de la table 39 → lignes typées (lignes sans date ni code écartées). */
export function parseGseDailyRows(rows: readonly (readonly string[])[]): GseDailyRow[] {
  const out: GseDailyRow[] = [];
  for (const r of rows) {
    const date = parseGseDate(r[1] ?? "");
    const code = normalizeGseCode(r[2] ?? "");
    if (!date || !code) continue;
    out.push({
      date,
      ticker: code.ticker,
      rawCode: code.raw,
      suspended: code.suspended,
      yearHigh: parseGseNumber(r[3]),
      yearLow: parseGseNumber(r[4]),
      prevCloseVwap: parseGseNumber(r[5]),
      open: parseGseNumber(r[6]),
      last: parseGseNumber(r[7]),
      closeVwap: parseGseNumber(r[8]),
      change: parseGseNumber(r[9]),
      bid: parseGseNumber(r[10]),
      offer: parseGseNumber(r[11]),
      volume: parseGseNumber(r[12]),
      value: parseGseNumber(r[13]),
    });
  }
  return out;
}

/** Séance la plus récente et ses lignes (la table est triée par date décroissante). */
export function latestGseSession(rows: readonly GseDailyRow[]): { session: string | null; rows: GseDailyRow[] } {
  let session: string | null = null;
  for (const row of rows) if (!session || row.date > session) session = row.date;
  return { session, rows: session ? rows.filter((row) => row.date === session) : [] };
}
