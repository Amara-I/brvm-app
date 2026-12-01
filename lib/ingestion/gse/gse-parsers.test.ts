import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { instrumentTypeOf, isIndexLevelInstrument } from "@/lib/markets/instrument-type";
import { planGseCompany } from "../run-gse-referential";
import { latestGseSession, parseGseDailyRows, parseGseDate, parseGseListedCompanies, parseIssuedShares } from "./official-list";
import { buildGseReferential } from "./referential";
import { GSE_CLASSIFICATION, classifyGseTicker } from "./sectors";
import { buildGseSeedSql, GSE_SEED_BATCH } from "./seed-sql";
import { normalizeGseCode } from "./ticker-aliases";
import { buildWdtForm, extractWdtNonce, parseWdtPayload } from "./wdt";

// Fixtures réelles gse.com.gh du 01/12/2026 (réduites aux tableaux).
const FIX = path.join(__dirname, "__fixtures__");
const listedHtml = readFileSync(path.join(FIX, "listed-companies.html"), "utf8");
const tradingHtml = readFileSync(path.join(FIX, "trading-and-data-nonce.html"), "utf8");
const dailyJson = JSON.parse(readFileSync(path.join(FIX, "daily-shares-table39.json"), "utf8")) as unknown;

function loadDaily() {
  const page = parseWdtPayload(dailyJson, 14);
  if (!page) throw new Error("fixture table 39 illisible");
  return { page, rows: parseGseDailyRows(page.rows) };
}

describe("codes GSE", () => {
  it("retire les marqueurs de suspension et applique les alias", () => {
    expect(normalizeGseCode("**ALW**")).toEqual({ ticker: "ALW", raw: "**ALW**", suspended: true });
    expect(normalizeGseCode("PBC**")?.suspended).toBe(true);
    expect(normalizeGseCode("SCB-PREF")?.ticker).toBe("SCBPREF");
    expect(normalizeGseCode("SCBPREF")?.ticker).toBe("SCBPREF");
    expect(normalizeGseCode("  ")).toBeNull();
  });

  it("lit les dates et les actions émises", () => {
    expect(parseGseDate("21/12/2022")).toBe("2022-12-21");
    expect(parseGseDate("")).toBeNull();
    expect(parseIssuedShares("417,339,100 (Ordinary Shares)")).toBe(417339100);
    expect(parseIssuedShares("480")).toBeNull();
  });
});

describe("page « Listed Companies »", () => {
  const { rows, tablesFound } = parseGseListedCompanies(listedHtml);

  it("lit le Main Market, l'ETF et le GAX, sans les obligations GFIM", () => {
    expect(tablesFound).toEqual(["MAIN", "ETF", "GAX"]);
    expect(rows.filter((r) => r.board === "MAIN")).toHaveLength(35);
    expect(rows.filter((r) => r.board === "ETF").map((r) => r.ticker)).toEqual(["GLD"]);
    expect(rows.filter((r) => r.board === "GAX").map((r) => r.ticker).sort()).toEqual(["DIGICUT", "HORDS", "IIL", "MMH", "SAMBA"]);
    expect(rows.some((r) => /Cocoa Board|ESLA/.test(r.name))).toBe(false);
  });

  it("garde nom, date de cotation et actions émises", () => {
    const access = rows.find((r) => r.ticker === "ACCESS");
    expect(access).toMatchObject({ name: "Access Bank Ghana Plc", listedSince: "2022-12-21", issuedShares: 118093134 });
    expect(rows.find((r) => r.ticker === "SCBPREF")?.rawSymbol).toBe("SCB-PREF");
  });
});

describe("table 39 « Daily Shares & ETFs »", () => {
  it("extrait le jeton wpDataTables de la page", () => {
    expect(extractWdtNonce(tradingHtml, 39)).toMatch(/^[0-9a-f]{10}$/);
    expect(extractWdtNonce(tradingHtml, 99)).toBeNull();
  });

  it("construit la requête DataTables (14 colonnes, tri par date décroissante)", () => {
    const form = buildWdtForm({ nonce: "abc", columns: 14, length: 120 });
    expect(form.wdtNonce).toBe("abc");
    expect(form.length).toBe("120");
    expect(form["order[0][column]"]).toBe("1");
    expect(form["columns[13][data]"]).toBe("13");
  });

  it("refuse une réponse inattendue (jeton expiré = corps vide)", () => {
    expect(parseWdtPayload("")).toBeNull();
    expect(parseWdtPayload({ data: [["1", "2"]] }, 14)).toBeNull();
  });

  it("type les lignes : clôture VWAP, volumes, suspension", () => {
    const { page, rows } = loadDaily();
    expect(page.recordsTotal).toBeGreaterThan(180_000);
    const access = rows.find((r) => r.ticker === "ACCESS" && r.date === "2026-12-01");
    expect(access).toMatchObject({ closeVwap: 16.9, prevCloseVwap: 18.75, change: -1.85, volume: 2672, value: 45382.5 });
    const alw = rows.find((r) => r.ticker === "ALW");
    expect(alw?.suspended).toBe(true);
    expect(alw?.rawCode).toBe("**ALW**");
  });

  it("isole la dernière séance (40 titres)", () => {
    const { session, rows } = latestGseSession(loadDaily().rows);
    expect(session).toBe("2026-12-01");
    expect(rows).toHaveLength(40);
  });
});

describe("référentiel GSE", () => {
  const listed = parseGseListedCompanies(listedHtml).rows;
  const ref = buildGseReferential(listed, loadDaily().rows);
  const by = (t: string) => ref.securities.find((s) => s.ticker === t)!;

  it("réunit page des sociétés et dernière séance (42 titres)", () => {
    expect(ref.session).toBe("2026-12-01");
    expect(ref.securities).toHaveLength(42);
    expect(ref.notQuoted).toEqual(["SWL", "TBL"]);
    expect(ref.quotedOnly).toEqual(["AADS"]);
  });

  it("donne le statut de cotation et le type d'instrument", () => {
    expect(by("ALW").listingStatus).toBe("SUSPENDED");
    expect(by("PBC").listingStatus).toBe("SUSPENDED");
    expect(by("SWL").listingStatus).toBe("NOT_QUOTED");
    expect(by("MTNGH").listingStatus).toBe("ACTIVE");
    expect(by("AADS")).toMatchObject({ instrumentType: "DEPOSITARY", name: "AngloGold Ashanti Depositary Shares" });
    expect(by("SCBPREF")).toMatchObject({ instrumentType: "PREFERENCE", name: "Standard Chartered Bank Ghana PLC (Preference Shares)" });
    expect(by("GLD")).toMatchObject({ board: "ETF", instrumentType: "ETF" });
    expect(by("SAMBA").board).toBe("GAX");
  });

  it("classe chaque titre de la cote dans un secteur existant", () => {
    for (const s of ref.securities) expect(s.classified, s.ticker).toBe(true);
    expect(Object.keys(GSE_CLASSIFICATION).length).toBeGreaterThanOrEqual(42);
    expect(classifyGseTicker("NOUVEAU")).toMatchObject({ known: false, classification: { appSector: "UNCLASSIFIED" } });
  });

  it("ETF : fiche porteuse de cours, affichée au niveau des indices", () => {
    const gld = planGseCompany(by("GLD"));
    expect(gld.profileMeta).toMatchObject({ board: "ETF", instrumentType: "ETF", source: "GSE_OFFICIEL", domicile: "ZA" });
    expect(isIndexLevelInstrument(gld.profileMeta)).toBe(true);
    expect(isIndexLevelInstrument(planGseCompany(by("MTNGH")).profileMeta)).toBe(false);
    // Lignes BRVM / NGX existantes : pas de champ → action ordinaire.
    expect(instrumentTypeOf(null)).toBe("EQUITY");
    expect(instrumentTypeOf({ instrumentType: "?" })).toBe("EQUITY");
  });

  it("fiche de base : pays GH via le SQL, devise GHS, inactif si non coté, domicile étranger", () => {
    const tbl = planGseCompany(by("TBL"));
    expect(tbl.isActive).toBe(false);
    expect(tbl.profileMeta.domicile).toBe("GM");
    const eti = planGseCompany(by("ETI"));
    expect(eti).toMatchObject({ isActive: true, sectorSlug: "financial-services" });
    expect(eti.profileMeta.domicile).toBe("TG");
  });

  it("SQL de chargement idempotent, clé (place, ticker), rollback borné au lot", () => {
    const plans = ref.securities.map((s) => planGseCompany(s));
    const sql = buildGseSeedSql(plans, "2026-12-01T00:00:00Z");
    expect(sql.apply).toContain("ON CONFLICT (exchange, ticker) DO NOTHING");
    expect(sql.apply).toContain("'GSE'::exchange_code");
    expect(sql.apply.match(/\('gse_/g)).toHaveLength(42);
    expect(sql.apply).toContain("'ETI'");
    expect(sql.apply).toContain("'TOTAL'");
    expect(sql.apply).not.toMatch(/CREATE|ALTER|DROP/);
    expect(sql.rollback).toContain(`profile_meta->>'seedBatch' = '${GSE_SEED_BATCH}'`);
    expect(sql.rollback).toContain("RAISE EXCEPTION");
  });
});

describe("hooks registre GSE", () => {
  it("convertit une ligne en clôture VWAP avec variation", async () => {
    const { gseRowToDailyQuote } = await import("./hooks");
    const { rows } = loadDaily();
    const access = rows.find((r) => r.ticker === "ACCESS" && r.date === "2026-12-01")!;
    expect(gseRowToDailyQuote(access)).toMatchObject({ ticker: "ACCESS", date: "2026-12-01", close: 16.9, volume: 2672, changePercent: -9.87 });
  });
});
