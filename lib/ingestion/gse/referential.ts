// Référentiel GSE = page « Listed Companies » (tables 34-36) ∪ dernière séance
// de la table 39. Pur : testable sur fixtures.
//
// Statut de cotation :
// - ACTIVE     : présent dans la dernière séance publiée ;
// - SUSPENDED  : présent mais marqué `*` (cotation suspendue, cours figé) ;
// - NOT_QUOTED : listé sur la page des sociétés mais absent des cours
//                (ex. SWL, TBL au 01/12/2026) → créé inactif.
// Un code présent dans les cours mais absent de la page (ex. AADS) est gardé :
// la page des sociétés est moins tenue à jour que le flux de cours.

import type { InstrumentType } from "@/lib/markets/instrument-type";
import { latestGseSession, type GseBoard, type GseDailyRow, type GseListedRow } from "./official-list";
import { classifyGseTicker, type GseClassification } from "./sectors";

export type GseListingStatus = "ACTIVE" | "SUSPENDED" | "NOT_QUOTED";

export interface GseSecurity {
  ticker: string;
  name: string;
  board: GseBoard;
  instrumentType: InstrumentType;
  listingStatus: GseListingStatus;
  listedSince: string | null;
  issuedShares: number | null;
  classification: GseClassification;
  /** Faux si le titre n'est pas dans la table de classement curatée. */
  classified: boolean;
  inListedPage: boolean;
  inDailyTable: boolean;
  /** Dernière séance et clôture VWAP vues (information ; les cours arrivent en 1.2). */
  lastSession: string | null;
  lastClose: number | null;
}

/** Noms des codes absents de la page des sociétés. */
export const GSE_FALLBACK_NAMES: Readonly<Record<string, string>> = {
  AADS: "AngloGold Ashanti Depositary Shares",
};

/** Certificats de dépôt cotés à la GSE. */
const DEPOSITARY_TICKERS = new Set(["AADS"]);

export function gseInstrumentType(ticker: string, board: GseBoard, name: string): InstrumentType {
  if (board === "ETF") return "ETF";
  if (DEPOSITARY_TICKERS.has(ticker)) return "DEPOSITARY";
  if (/PREF$/.test(ticker) || /\bPREF(ERENCE)?\b/i.test(name)) return "PREFERENCE";
  return "EQUITY";
}

function displayName(row: { ticker: string; name: string }, instrumentType: InstrumentType): string {
  const name = row.name.trim() || GSE_FALLBACK_NAMES[row.ticker] || row.ticker;
  if (instrumentType === "PREFERENCE" && !/pref/i.test(name)) return `${name} (Preference Shares)`;
  return name;
}

export interface BuildGseReferentialResult {
  securities: GseSecurity[];
  session: string | null;
  /** Codes de la page des sociétés absents de la dernière séance. */
  notQuoted: string[];
  /** Codes cotés absents de la page des sociétés. */
  quotedOnly: string[];
}

export function buildGseReferential(listed: readonly GseListedRow[], daily: readonly GseDailyRow[]): BuildGseReferentialResult {
  const { session, rows: latest } = latestGseSession(daily);
  const latestByTicker = new Map(latest.map((row) => [row.ticker, row]));
  const listedByTicker = new Map<string, GseListedRow>();
  for (const row of listed) if (!listedByTicker.has(row.ticker)) listedByTicker.set(row.ticker, row);

  const tickers = [...new Set([...listedByTicker.keys(), ...latestByTicker.keys()])].sort();
  const securities: GseSecurity[] = [];
  for (const ticker of tickers) {
    const page = listedByTicker.get(ticker);
    const quote = latestByTicker.get(ticker);
    const board: GseBoard = page?.board ?? "MAIN";
    const rawName = page?.name ?? GSE_FALLBACK_NAMES[ticker] ?? "";
    const instrumentType = gseInstrumentType(ticker, board, rawName);
    const { classification, known } = classifyGseTicker(ticker);
    securities.push({
      ticker,
      name: displayName({ ticker, name: rawName }, instrumentType),
      board,
      instrumentType,
      listingStatus: !quote ? "NOT_QUOTED" : quote.suspended ? "SUSPENDED" : "ACTIVE",
      listedSince: page?.listedSince ?? null,
      issuedShares: page?.issuedShares ?? null,
      classification,
      classified: known,
      inListedPage: Boolean(page),
      inDailyTable: Boolean(quote),
      lastSession: quote ? quote.date : null,
      lastClose: quote?.closeVwap ?? null,
    });
  }
  return {
    securities,
    session,
    notQuoted: securities.filter((s) => !s.inDailyTable).map((s) => s.ticker),
    quotedOnly: securities.filter((s) => !s.inListedPage).map((s) => s.ticker),
  };
}
