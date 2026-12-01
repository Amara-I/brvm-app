// Détection des nouvelles cotations : BRVM (création de fiche depuis brvm.org)
// et GSE (référentiel), sur une base simulée en mémoire.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseBrvmQuotesPage, type ParsedBrvmQuote } from "./brvm-market-parser";
import { parseGseDailyRows, parseGseListedCompanies } from "./gse/official-list";
import { buildGseReferential } from "./gse/referential";
import { parseWdtPayload } from "./gse/wdt";
import { brvmCountryFromName, brvmProvisionalSector, syncBrvmListings } from "./run-brvm-listings";
import { upsertGseListings } from "./run-gse-referential";

type Row = { id: string; exchange: string; ticker: string; name: string; isActive: boolean; profileMeta: unknown; [k: string]: unknown };

function fakeDb(rows: Row[]) {
  let seq = 0;
  const sectors = new Map<string, { id: string; name: string; slug: string }>([
    ["banques", { id: "sec_banques", name: "Banques", slug: "banques" }],
    ["financial-services", { id: "sec_fin", name: "FINANCIAL SERVICES", slug: "financial-services" }],
  ]);
  const db = {
    rows,
    company: {
      findMany: vi.fn(async ({ where }: { where: { exchange?: string; ticker?: { in: string[] } } }) =>
        rows.filter((r) => (!where.exchange || r.exchange === where.exchange) && (!where.ticker || where.ticker.in.includes(r.ticker))),
      ),
      create: vi.fn(async ({ data }: { data: Row }) => {
        if (rows.some((r) => r.exchange === data.exchange && r.ticker === data.ticker)) throw new Error("unique (exchange, ticker)");
        const row = { ...data, id: `c${++seq}`, isActive: data.isActive ?? true } as Row;
        rows.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
    },
    country: {
      findUnique: vi.fn(async ({ where }: { where: { code: string } }) => ({ id: `country_${where.code.toLowerCase()}`, code: where.code })),
      upsert: vi.fn(async ({ where }: { where: { code: string } }) => ({ id: `country_${where.code.toLowerCase()}`, code: where.code })),
    },
    sector: {
      findUnique: vi.fn(async ({ where }: { where: { slug?: string; name?: string } }) =>
        where.slug ? (sectors.get(where.slug) ?? null) : ([...sectors.values()].find((s) => s.name === where.name) ?? null),
      ),
      create: vi.fn(async ({ data }: { data: { name: string; slug: string } }) => {
        const s = { id: `sec_${data.slug}`, ...data };
        sectors.set(data.slug, s);
        return s;
      }),
    },
  };
  return db;
}

const BRVM_PAGE = (rows: Array<[string, string, string]>) => `
<table><thead><tr><th>Symbole</th><th>Nom</th><th>Volume</th><th>Cours veille (FCFA)</th><th>Cours Ouverture (FCFA)</th><th>Cours Clôture (FCFA)</th><th>Variation (%)</th></tr></thead>
<tbody>${rows.map(([s, n, c]) => `<tr><td>${s}</td><td>${n}</td><td>1 000</td><td>${c}</td><td>${c}</td><td>${c}</td><td>0,00</td></tr>`).join("")}</tbody></table>`;

const BRVM_BASE: Array<[string, string, string]> = [
  ["ABJC", "SERVAIR ABIDJAN  COTE D'IVOIRE", "2 590"],
  ["BBGC", "BRIDGE BANK GROUP COTE D'IVOIRE", "8 195"],
  ["BICB", "BANQUE INTERNATIONALE POUR L'INDUSTRIE ET LE COMMERCE DU BENIN", "7 555"],
  ["SNTS", "SONATEL SENEGAL", "25 000"],
  ["ORAC", "ORANGE COTE D'IVOIRE", "15 000"],
];

function brvmDb(): Row[] {
  return [
    { id: "b1", exchange: "BRVM", ticker: "ABJC", name: "Servair Abidjan CI", isActive: true, profileMeta: null },
    { id: "b2", exchange: "BRVM", ticker: "BBGCI", name: "Bridge Bank Group CI", isActive: true, profileMeta: null },
    { id: "b3", exchange: "BRVM", ticker: "BICB", name: "BIIC Bénin", isActive: true, profileMeta: null },
    { id: "b4", exchange: "BRVM", ticker: "SNTS", name: "Sonatel", isActive: true, profileMeta: null },
    { id: "b5", exchange: "BRVM", ticker: "ORAC", name: "Orange CI", isActive: true, profileMeta: null },
  ];
}

function listing(rows: Array<[string, string, string]>) {
  const parsed = parseBrvmQuotesPage(BRVM_PAGE(rows), "2026-12-01");
  return { date: "2026-12-01", fetchedAt: "2026-12-01T17:00:00Z", quotes: parsed.quotes as ParsedBrvmQuote[] };
}

let logSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
  delete process.env.LISTING_AUTO_CREATE_BRVM;
  delete process.env.ADMIN_EMAILS;
  delete process.env.ALERT_EMAIL_TO;
});
afterEach(() => logSpy.mockRestore());

describe("BRVM : parseur du tableau officiel", () => {
  it("garde le nom et le symbole publié, alias appliqué", () => {
    const { quotes } = parseBrvmQuotesPage(BRVM_PAGE(BRVM_BASE), "2026-12-01");
    const bridge = quotes.find((q) => q.symbol === "BBGC");
    expect(bridge).toMatchObject({ ticker: "BBGCI", name: "BRIDGE BANK GROUP COTE D'IVOIRE", closePrice: 8195 });
  });

  it("déduit pays et secteur provisoires du nom", () => {
    expect(brvmCountryFromName("SONATEL SENEGAL")).toBe("SN");
    expect(brvmCountryFromName("ORANGE COTE D'IVOIRE")).toBe("CI");
    expect(brvmCountryFromName("SOCIETE X")).toBeNull();
    expect(brvmProvisionalSector("BANK OF AFRICA MALI")).toBe("Banques");
    expect(brvmProvisionalSector("NOUVELLE INDUSTRIE TOGO")).toBe("Autres");
  });
});

describe("BRVM : veille de la cote", () => {
  it("crée la fiche de base d'une introduction et rend son cours du jour", async () => {
    const db = fakeDb(brvmDb());
    const res = await syncBrvmListings(db as never, listing([...BRVM_BASE, ["NWCT", "NOUVELLE COTEE TOGO", "5 000"]]));
    expect(res.created.map((c) => c.ticker)).toEqual(["NWCT"]);
    const row = db.rows.find((r) => r.ticker === "NWCT")!;
    expect(row).toMatchObject({ exchange: "BRVM", currency: "XOF", name: "NOUVELLE COTEE TOGO", countryId: "country_tg", sectorId: "sec_autres" });
    expect(row.profileMeta).toMatchObject({ source: "BRVM_OFFICIEL", officialSymbol: "NWCT", autoCreatedOn: "2026-12-01" });
    expect(res.createdIds.get("NWCT")).toBe(row.id);
    expect(res.createdQuotes).toEqual([expect.objectContaining({ ticker: "NWCT", closePrice: 5000, source: "BRVM_OFFICIEL", date: "2026-12-01" })]);
    expect(res.events.map((e) => e.kind)).toEqual(["created"]);
  });

  it("changement de symbole : alerte, aucune création", async () => {
    const db = fakeDb(brvmDb());
    // Nouveau code « BRGC » pour Bridge Bank, sans alias déclaré.
    const rows = BRVM_BASE.map(([s, n, c]) => (s === "BBGC" ? (["BRGC", n, c] as [string, string, string]) : ([s, n, c] as [string, string, string])));
    const res = await syncBrvmListings(db as never, listing(rows));
    expect(res.created).toEqual([]);
    expect(db.company.create).not.toHaveBeenCalled();
    expect(res.events).toEqual([expect.objectContaining({ kind: "renamed", ticker: "BBGCI", detail: expect.stringContaining("BRGC") })]);
    expect((db.rows.find((r) => r.ticker === "BBGCI")!.profileMeta as Record<string, any>).listingWatch.suspectedNewSymbol).toBe("BRGC");
  });

  it("titre disparu : alerte d'absence, la société reste active", async () => {
    const db = fakeDb(brvmDb());
    const res = await syncBrvmListings(db as never, listing(BRVM_BASE.filter(([s]) => s !== "ORAC")));
    expect(res.events).toEqual([expect.objectContaining({ kind: "missing", ticker: "ORAC" })]);
    expect(db.rows.find((r) => r.ticker === "ORAC")!.isActive).toBe(true);
  });

  it("plafond dépassé ou création coupée : alerte seule", async () => {
    const extra: Array<[string, string, string]> = ["AAAA", "BBBB", "CCCC", "DDDD"].map((s) => [s, `SOCIETE ${s} SENEGAL`, "1 000"]);
    const db = fakeDb(brvmDb());
    const res = await syncBrvmListings(db as never, listing([...BRVM_BASE, ...extra]));
    expect(res.created).toEqual([]);
    expect(res.events.filter((e) => e.kind === "added_not_created")).toHaveLength(4);

    process.env.LISTING_AUTO_CREATE_BRVM = "false";
    const db2 = fakeDb(brvmDb());
    const res2 = await syncBrvmListings(db2 as never, listing([...BRVM_BASE, ["NWCT", "NOUVELLE COTEE TOGO", "5 000"]]));
    expect(res2.created).toEqual([]);
    expect(res2.events[0]).toMatchObject({ kind: "added_not_created", detail: expect.stringContaining("désactivée") });
  });
});

describe("GSE : référentiel et nouvelles cotations", () => {
  const FIX = path.join(__dirname, "gse", "__fixtures__");
  const listed = parseGseListedCompanies(readFileSync(path.join(FIX, "listed-companies.html"), "utf8")).rows;
  const daily = parseGseDailyRows(parseWdtPayload(JSON.parse(readFileSync(path.join(FIX, "daily-shares-table39.json"), "utf8")), 14)!.rows);
  const securities = buildGseReferential(listed, daily).securities;

  it("chargement initial : 42 fiches GSE, ETI / TOTAL NGX intacts", async () => {
    const db = fakeDb([
      { id: "n1", exchange: "NGX", ticker: "ETI", name: "ECOBANK TRANSNATIONAL INCORPORATED", isActive: true, profileMeta: null },
      { id: "n2", exchange: "NGX", ticker: "TOTAL", name: "TOTALENERGIES MARKETING NIGERIA PLC", isActive: true, profileMeta: null },
    ]);
    const res = await upsertGseListings(db as never, securities, { mode: "seed" });
    expect(res.created).toHaveLength(42);
    const gse = db.rows.filter((r) => r.exchange === "GSE");
    expect(gse).toHaveLength(42);
    expect(gse.every((r) => r.currency === "GHS" && r.countryId === "country_gh")).toBe(true);
    expect(db.rows.find((r) => r.exchange === "NGX" && r.ticker === "ETI")!.name).toBe("ECOBANK TRANSNATIONAL INCORPORATED");
    expect(gse.find((r) => r.ticker === "ETI")!.name).toBe("Ecobank Transnational Incorporation");
    expect(gse.find((r) => r.ticker === "SWL")!.isActive).toBe(false);
    expect((gse.find((r) => r.ticker === "GLD")!.profileMeta as Record<string, unknown>).instrumentType).toBe("ETF");
  });

  it("run quotidien : une IPO crée sa fiche (plafond du registre), le dry-run n'écrit rien", async () => {
    const db = fakeDb([]);
    await upsertGseListings(db as never, securities, { mode: "seed" });
    const ipo = { ...securities.find((s) => s.ticker === "KASA")!, ticker: "NEWIPO", name: "New IPO PLC", classified: false };
    const dry = await upsertGseListings(db as never, [...securities, ipo], { dryRun: true });
    expect(dry.created.map((c) => c.ticker)).toEqual(["NEWIPO"]);
    expect(db.rows.some((r) => r.ticker === "NEWIPO")).toBe(false);
    const res = await upsertGseListings(db as never, [...securities, ipo]);
    expect(res.created.map((c) => c.ticker)).toEqual(["NEWIPO"]);
    expect(db.rows.find((r) => r.ticker === "NEWIPO")!.profileMeta).toMatchObject({ needsReview: "secteur non classé" });
  });

  it("run quotidien : au-delà du plafond, aucun titre créé (alerte côté appelant)", async () => {
    const db = fakeDb([]);
    const res = await upsertGseListings(db as never, securities);
    expect(res.created).toEqual([]);
    expect(res.skipped).toHaveLength(42);
  });

  it("met à jour le statut de cotation (suspension) sans toucher au nom", async () => {
    const db = fakeDb([]);
    await upsertGseListings(db as never, securities, { mode: "seed" });
    const row = db.rows.find((r) => r.ticker === "MTNGH")!;
    row.name = "MTN Ghana (corrigé)";
    const suspended = securities.map((s) => (s.ticker === "MTNGH" ? { ...s, listingStatus: "SUSPENDED" as const } : s));
    const res = await upsertGseListings(db as never, suspended);
    expect(res.updated).toEqual(["MTNGH"]);
    expect(row.name).toBe("MTN Ghana (corrigé)");
    expect((row.profileMeta as Record<string, unknown>).listingStatus).toBe("SUSPENDED");
  });
});
