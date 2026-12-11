// Classement des sociétés pour la calibration de K et les garde-fous défensifs.
import type { GuardFamily, ValuationGroup } from "./types";

/** Banques dont le nom ne contient pas « bank » isolé (NGX : holdings ; GSE : CalBank, Ecobank Ghana, Société Générale Ghana). */
const BANK_HOLDINGS = new Set(["ACCESSCORP", "FCMB", "GTCO", "STANBIC", "STERLINGNG", "FIRSTHOLDCO", "ETI", "ETIT", "CAL", "EGH", "SOGEGH"]);
/** Assureurs dont le nom ne contient pas « insurance / assurance ». */
const INSURERS = new Set(["CONHALLPLC", "ROYALEX", "EGL", "SIC"]);

const BANK_NAME = /\b(bank|banque|banco|bancaire)\b|\bBOA\b/i;
const INSURANCE_NAME = /insur|assur/i;
const FINANCIAL_SECTOR = /^(banques?|finance|financial services|financi[eè]res?)$/i;

function isFinancialSector(sector: string): boolean {
  return FINANCIAL_SECTOR.test(sector.trim()) || /banque|financial/i.test(sector);
}

export function valuationGroupFor(input: { ticker: string; name: string; sector: string }): ValuationGroup {
  const ticker = input.ticker.trim().toUpperCase();
  const name = input.name ?? "";
  if (INSURERS.has(ticker) || INSURANCE_NAME.test(name)) return "insurance";
  if (/^banques?$/i.test(input.sector.trim())) return "banks";
  if (isFinancialSector(input.sector) && (BANK_HOLDINGS.has(ticker) || BANK_NAME.test(name))) return "banks";
  return "others";
}

/** Banques, assureurs et autres financières : pas de liquidité générale ni de dette / fonds propres. */
export function guardFamilyFor(input: { ticker: string; name: string; sector: string }): GuardFamily {
  if (valuationGroupFor(input) !== "others") return "financial";
  return isFinancialSector(input.sector) ? "financial" : "nonFinancial";
}
