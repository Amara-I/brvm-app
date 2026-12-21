import { it, expect } from "vitest";
import * as XLSX from "xlsx";
import { buildBrvmWorkbook } from "./export-workbook";
import { appendMarketExport, appendNgxExport } from "./append-market-export";
it("sépare les devises et garde les absences distinctes des dividendes nuls", () => {
  const out = appendNgxExport(buildBrvmWorkbook([], [2025, 2026]), [{ ticker: "MTNN", name: "MTN", country: "Nigeria",
    sector: "Télécoms", prices: { 2026: 200 }, dividends: { 2025: 0 }, source: "NGX_OFFICIEL",
    priceAsOf: "2026-10-30", ingestedAt: "2026-10-30T17:00:00Z" }], [2025, 2026]);
  const book = XLSX.read(out, { type: "buffer" });
  expect(book.SheetNames).toEqual(["Données BRVM", "Projections", "Classements", "Données NGX"]);
  const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets["Données NGX"])[0];
  expect(data.Devise).toBe("NGN");
  expect(data["Cours 2025 (NGN)"]).toBe("N/D");
  expect(data["Div. 2025 (NGN)"]).toBe(0);
  expect(data["Cours 2026 (NGN)"]).toBe(200);
});

it("GSE : feuille « Données GSE » en GHS, séparée de la NGX, ETI GSE et ETI NGX distincts", () => {
  const years = [2025, 2026];
  const base = buildBrvmWorkbook([], years);
  const withNgx = appendNgxExport(base, [{ ticker: "ETI", name: "Ecobank Transnational (NGX)", country: "Nigeria",
    sector: "Banques", prices: { 2026: 20 }, dividends: {}, source: "NGX_OFFICIEL", priceAsOf: "2026-12-18", ingestedAt: null }], years);
  const out = appendMarketExport(withNgx, "GSE", [
    { ticker: "ETI", name: "Ecobank Transnational (GSE)", country: "Ghana", sector: "Banques", prices: { 2026: 0.55 },
      dividends: { 2025: 0 }, source: "GSE_OFFICIEL", priceAsOf: "2026-12-18", ingestedAt: "2026-12-18T17:00:00Z" },
  ], years);
  const book = XLSX.read(out, { type: "buffer" });
  expect(book.SheetNames).toEqual(["Données BRVM", "Projections", "Classements", "Données NGX", "Données GSE"]);
  const gse = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets["Données GSE"]);
  expect(gse).toHaveLength(1);
  expect(gse[0].Marché).toBe("GSE");
  expect(gse[0].Devise).toBe("GHS");
  expect(gse[0]["Cours 2026 (GHS)"]).toBe(0.55);
  expect(gse[0]["Cours 2025 (GHS)"]).toBe("N/D");
  expect(gse[0]["Div. 2025 (GHS)"]).toBe(0);
  const ngx = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets["Données NGX"]);
  expect(ngx[0].Devise).toBe("NGN");
  expect(ngx[0]["Cours 2026 (NGN)"]).toBe(20);
});
