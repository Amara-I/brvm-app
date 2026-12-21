import * as XLSX from "xlsx";
import { MARKET_REGISTRY } from "@/lib/markets/registry";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";

export interface MarketExportRow {
  ticker: string;
  name: string;
  sector: string;
  country: string;
  prices: Record<number, number>;
  dividends: Record<number, number>;
  source: string | null;
  priceAsOf: string | null;
  ingestedAt: string | null;
}

/**
 * Ajoute la feuille « Données {place} » d'une place secondaire (NGX en NGN, GSE en GHS).
 * Ne mélange jamais les devises (une feuille par place, devise lue dans le registre) et
 * ne transforme pas une absence en zéro.
 */
export function appendMarketExport(
  buffer: Buffer,
  market: SecondaryMarketCode,
  rows: MarketExportRow[],
  years: number[],
): Buffer {
  const book = XLSX.read(buffer, { type: "buffer" }); // uniquement notre classeur généré, jamais un fichier utilisateur
  const currency = MARKET_REGISTRY[market].currency.code;
  const headers = ["Ticker", "Société", "Marché", "Devise", "Pays", "Secteur", "Source cours", "Séance", "Collecté le",
    ...years.flatMap((y) => [`Cours ${y} (${currency})`, `Div. ${y} (${currency})`])];
  const values = rows.map((r) => [r.ticker, r.name, market, currency, r.country, r.sector,
    r.source ?? "N/D", r.priceAsOf ?? "N/D", r.ingestedAt ?? "N/D",
    ...years.flatMap((y) => [r.prices[y] ?? "N/D", r.dividends[y] ?? "N/D"])]);
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, ...values]), `Données ${market}`);
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

/** Feuille « Données NGX » (comportement historique). */
export function appendNgxExport(buffer: Buffer, rows: MarketExportRow[], years: number[]): Buffer {
  return appendMarketExport(buffer, "NGX", rows, years);
}
