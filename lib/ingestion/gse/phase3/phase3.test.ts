import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  gseDisclosureBodyText,
  attributeGseTicker,
  gseDisclosureKind,
  parseGseDisclosurePage,
  parseGseSitemap,
  periodFromText,
  periodLabel,
  slugOf,
} from "./disclosures";
import { dividendsByFiscalYear, parseGseAgmDate, parseGseDividendNotice } from "./dividend-notice";
import { buildFundamentalsRows } from "./fundamentals";
import { buildPhase3Sql, PART_MAX_BYTES } from "./sql";

const fx = (f: string) => readFileSync(join(__dirname, "__fixtures__", f), "utf8");
const KNOWN = new Set(["GCB", "GOIL", "TOTAL", "TLW", "SCB", "SCBPREF", "MTNGH", "RBGH", "ACCESS", "EGH", "FAB", "CAL"]);

describe("publications GSE : sitemap, nature, société", () => {
  it("lit un sitemap WordPress", () => {
    const xml = `<urlset><url><loc>https://gse.com.gh/financial-statement/pr-084-gcb-bank-plc-summary/</loc><lastmod>2026-04-01T14:33:00+00:00</lastmod></url></urlset>`;
    const [e] = parseGseSitemap(xml);
    expect(e.url).toBe("https://gse.com.gh/financial-statement/pr-084-gcb-bank-plc-summary/");
    expect(e.lastmod?.slice(0, 10)).toBe("2026-04-01");
    expect(slugOf(e.url)).toBe("pr-084-gcb-bank-plc-summary");
  });

  it("classe comptes annuels, intermédiaires, dividendes, AG, clôtures", () => {
    expect(gseDisclosureKind("pr-084-gcb-bank-plc-summary-separate-and-consolidated-financial-statements-for-the-year-ended-31-december-2025", "financial-statement")).toBe("ANNUAL_FS");
    expect(gseDisclosureKind("pr-379-2020-tlw-financial-statements-for-the-half-year-ending-30-june-2020", "financial-statement")).toBe("INTERIM_FS");
    expect(gseDisclosureKind("pr-144-2026-gcb-bank-plc-gcb-final-dividend-closure-of-register", "pressrelease")).toBe("DIVIDEND");
    expect(gseDisclosureKind("pr-120-2025-goil-plc-notice-of-annual-general-meeting", "pressrelease")).toBe("AGM");
    expect(gseDisclosureKind("pr-200-2024-xyz-closure-of-register", "pressrelease")).toBe("CLOSURE");
    expect(gseDisclosureKind("pr-no-106-2026-unilever-ghana-plc-unil-report-and-financial-statements-december-31-2025", "financial-statement")).toBe("ANNUAL_FS");
    expect(gseDisclosureKind("pr-026-goil-plc-unaudited-financial-statements-for-the-year-ended-december-31-2025", "financial-statement")).toBe("INTERIM_FS");
  });

  it("attribue la société : catégorie de page, anciens noms, ambiguïtés", () => {
    expect(attributeGseTicker("pr-001-anything", KNOWN, "gcb")).toBe("GCB");
    expect(attributeGseTicker("pr-001-anything", KNOWN, "access-bank-ghana")).toBe("ACCESS");
    expect(attributeGseTicker("pr-010-2019-hfc-bank-annual-report", KNOWN)).toBe("RBGH");
    expect(attributeGseTicker("pr-010-2015-scancom-results", KNOWN)).toBe("MTNGH");
    expect(attributeGseTicker("pr-011-2019-scb-preference-shares-dividend", KNOWN)).toBe("SCBPREF");
    // Tullow cité dans un communiqué TotalEnergies : l'émetteur est en tête du slug.
    expect(attributeGseTicker("pr-050-2024-totalenergies-marketing-ghana-results-tullow", KNOWN)).toBe("TOTAL");
    expect(attributeGseTicker("pr-051-2024-market-report", KNOWN)).toBeNull();
  });

  it("lit le corps HTML d'un avis sans PDF", () => {
    const html = '<html><body><div class="content-inner"><p>Final Dividend GCB has announced a final dividend of GH\u00a20.30 per share.</p></div></body></html>';
    expect(gseDisclosureBodyText(html)).toMatch(/final dividend of GH\u00a20\.30 per share/);
    expect(gseDisclosureBodyText("<html><body><p>rien</p></body></html>")).toBeNull();
  });

  it("préférentielles SCB avec une année dans le slug", () => {
    expect(attributeGseTicker("pr-180-2022-scb-march-2022-preference-share-dividend-payment", KNOWN, "scb-pref")).toBe("SCBPREF");
  });

  it("période et libellé", () => {
    expect(periodFromText("financial-statements-for-the-year-ended-31-december-2025")).toEqual({ year: 2025, month: 12 });
    expect(periodLabel("INTERIM_FS", "unaudited financial statements for the nine months ended 30 september 2025")).toBe("T3 2025");
    expect(periodLabel("INTERIM_FS", "half-year ended 30 june 2024")).toBe("S1 2024");
    expect(periodLabel("ANNUAL_FS", "year ended 31 december 2025")).toBe("2025");
  });

  it("lit une page de publication (titre, date réelle, catégorie, PDF dédoublonnés)", () => {
    const p = parseGseDisclosurePage(fx("page-gcb-fy2025.html"));
    expect(p.publishedAt).toBe("2026-04-01");
    expect(p.category).toBe("gcb");
    expect(p.title).toMatch(/^PR-084 GCB BANK PLC SUMMARY/);
    expect(p.pdfUrls).toHaveLength(2);
    expect(p.pdfUrls[1]).toMatch(/20252\.pdf$/);
  });
});

describe("avis de dividende GSE", () => {
  it("GCB PR 144/2026 : final GH₵1,00, exercice 2025, dates", () => {
    const [n, ...rest] = parseGseDividendNotice(fx("gcb-dividende-2026.txt"));
    expect(rest).toHaveLength(0);
    expect(n).toMatchObject({
      type: "final",
      dps: 1,
      currency: "GHS",
      fiscalYear: 2025,
      qualifyingDate: "2026-04-30",
      exDate: "2026-04-28",
      closureFrom: "2026-05-04",
      closureTo: "2026-05-05",
      paymentDate: "2026-06-30",
    });
  });

  it("pesewas, dollars, rappel de l'exercice précédent ignoré", () => {
    const [p] = parseGseDividendNotice("The Board has declared a final dividend of 8 pesewas per share for the year ended 31 December 2024.");
    expect(p).toMatchObject({ dps: 0.08, currency: "GHS", fiscalYear: 2024 });
    const [u] = parseGseDividendNotice("an interim dividend of US$0.11 per share");
    expect(u).toMatchObject({ dps: 0.11, currency: "USD", type: "interim" });
    const goil = parseGseDividendNotice("a final dividend of GH¢0.060 per share (2024: GH¢0.056 per share) in respect of the 2025 financial year");
    expect(goil.map((x) => x.dps)).toEqual([0.06]);
  });

  it("additionne interim + final par exercice, en GH₵ seulement", () => {
    const years = dividendsByFiscalYear([
      { ...base(), type: "interim", dps: 0.1, fiscalYear: 2025, exDate: "2025-09-01" },
      { ...base(), type: "final", dps: 0.25, fiscalYear: 2025, exDate: "2026-04-28" },
      { ...base(), type: "final", dps: 0.25, fiscalYear: 2025, exDate: "2026-04-28" },
      { ...base(), type: "final", dps: 0.11, currency: "USD", fiscalYear: 2025 },
    ]);
    expect(years).toHaveLength(1);
    expect(years[0].year).toBe(2025);
    expect(years[0].amount).toBeCloseTo(0.35, 6);
  });

  it("« dividend per share of GHS… for the financial year » (ACCESS), ligatures PDF, OCR « o.29 » (FAB)", () => {
    const [a] = parseGseDividendNotice("the shareholders approved the payment of a \ufb01nal dividend per share of GHS0.6240 for the \ufb01nancial year ended 31st December 2025.");
    expect(a).toMatchObject({ dps: 0.624, currency: "GHS", type: "final", fiscalYear: 2025 });
    const [f] = parseGseDividendNotice("to pay a final dividend of GHS o.29 per share for the 2025 financial year");
    expect(f).toMatchObject({ dps: 0.29, currency: "GHS", fiscalYear: 2025 });
    const [r] = parseGseDividendNotice("amend the Bank's final dividend rate to GHS o.264388 per share.");
    expect(r).toMatchObject({ dps: 0.264388 });
  });

  it("« South African cents » n'est pas un montant en dollars ; rappel « for 2010 was » ignoré", () => {
    const [z] = parseGseDividendNotice("declared an interim dividend of 80 South African cents per share");
    expect(z).toMatchObject({ dps: 0.8, currency: "OTHER" });
    const [s] = parseGseDividendNotice("payment of a final dividend of GH¢3.05 per share for the 2011 financial year. The final dividend for 2010 was GH1.267 per share.");
    expect(s.fiscalYear).toBe(2011);
  });

  it("un montant répété sans qualificatif ne compte pas deux fois", () => {
    const years = dividendsByFiscalYear([
      { ...base(), type: "final", dps: 0.005, fiscalYear: 2008 },
      { ...base(), type: "unspecified", dps: 0.005, fiscalYear: 2008 },
    ]);
    expect(years).toHaveLength(1);
    expect(years[0].amount).toBeCloseTo(0.005, 6);
    expect(years[0].parts[0].type).toBe("final");
  });

  it("date d'AG", () => {
    expect(parseGseAgmDate("The Annual General Meeting of the Company will be held on Thursday, May 28, 2026 at 10:00 am")).toBe("2026-05-28");
    expect(parseGseAgmDate("No meeting here")).toBeNull();
  });
});

function base() {
  return {
    type: "final" as const,
    dps: 1,
    currency: "GHS" as const,
    fiscalYear: 2025 as number | null,
    qualifyingDate: null,
    exDate: null as string | null,
    closureFrom: null,
    closureTo: null,
    paymentDate: null,
    agmDate: null,
    snippet: "",
  };
}

describe("fondamentaux revus → lignes", () => {
  const reviewed = {
    companies: {
      GOIL: {
        unit: 1000,
        sharesOutstanding: { value: 391_863_128, asOf: "2025-12-31", sourceUrl: "https://gse.com.gh/x.pdf" },
        years: {
          "2025": { revenue: 18_549_204, netIncome: 90_672, equity: 991_541, eps: 0.231, sourceUrl: "https://gse.com.gh/x.pdf" },
          "2024": { netIncome: 84_698, equity: 894_082, sourceUrl: "https://gse.com.gh/x.pdf" },
        },
      },
      XYZ: { unit: 1000, years: { "2025": { netIncome: 1, sourceUrl: "https://gse.com.gh/y.pdf" } } },
    },
  };

  it("convertit en milliards de GH₵, garde les montants précis dans la méta, N/D reste N/D", () => {
    const { ratios, meta, report } = buildFundamentalsRows(reviewed, new Set(["GOIL"]));
    expect(ratios).toHaveLength(2);
    const r25 = ratios.find((r) => r.year === 2025)!;
    expect(r25.netIncomeBn).toBeCloseTo(0.090672, 9);
    expect(r25.revenueBn).toBeCloseTo(18.549204, 9);
    expect(r25.roePercent).toBeCloseTo(9.14, 2);
    expect(ratios.find((r) => r.year === 2024)!.revenueBn).toBeNull();
    const years = meta[0].gseFundamentals.years as Record<string, Record<string, unknown>>;
    expect(years["2025"].equityBn).toBeCloseTo(0.991541, 9);
    expect(years["2025"].epsNgn).toBe(0.231);
    expect(years["2024"].epsNgn).toBeUndefined();
    expect(report.grahamReady).toEqual(["GOIL"]);
    expect(report.rejected).toEqual(["XYZ : inconnu du référentiel GSE"]);
  });

  it("BPA invraisemblable (pesewas saisis comme GH₵) rejeté", () => {
    const { ratios, report } = buildFundamentalsRows(
      { companies: { GOIL: { unit: 1000, years: { "2025": { netIncome: 1, eps: 7780, sourceUrl: "https://gse.com.gh/x.pdf" } } } } },
      new Set(["GOIL"]),
    );
    expect(ratios).toHaveLength(0);
    expect(report.rejected[0]).toMatch(/invraisemblable/);
  });
});

describe("SQL du lot", () => {
  const data = {
    documents: [{ ticker: "GCB", title: "PR-084 O'Brien", filename: "a.pdf", url: "https://gse.com.gh/a/", docType: "AUDITED_FS", periodLabel: "2025", publishedAt: "2026-04-01", externalId: null }],
    events: [{ ticker: "GCB", title: "Détachement du dividende", eventDate: "2026-04-28", endDate: "2026-06-30", comment: "Montant : 1,00 GH₵", url: null }],
    dividends: [{ ticker: "GCB", year: 2025, amount: 1, exDate: "2026-04-28", paymentDate: "2026-06-30" }],
    news: [{ ticker: null, title: "Rapport", slug: "gse-pr-1", url: "https://gse.com.gh/n/", publishedAt: "2026-01-05", summary: null }],
    ratios: [{ ticker: "GCB", year: 2025, revenueBn: 5.1234, operatingIncomeBn: null, netIncomeBn: 1.95, netMarginPercent: 38.1, roePercent: 31.4 }],
    meta: [{ ticker: "GCB", gseFundamentals: { years: { "2025": { equityBn: 6.23 } } } }],
  };

  it("parties transactionnelles, ordre fondamentaux → dividendes → événements → documents → actualités", () => {
    const { parts, rollback, verify } = buildPhase3Sql(data);
    expect(parts.map((p) => p.file)).toEqual([
      "apply.part01-ratios.sql",
      "apply.part02-meta.sql",
      "apply.part03-dividends.sql",
      "apply.part04-events.sql",
      "apply.part05-documents.sql",
      "apply.part06-news.sql",
    ]);
    for (const p of parts) {
      expect(p.sql).toMatch(/BEGIN;[\s\S]*COMMIT;/);
      expect(Buffer.byteLength(p.sql)).toBeLessThan(PART_MAX_BYTES);
    }
    expect(parts[4].sql).toContain("'PR-084 O''Brien'");
    expect(parts[0].sql).toContain("ON CONFLICT (company_id, year, source) DO NOTHING");
    expect(parts[1].sql).toContain("NOT (COALESCE(profile_meta, '{}'::jsonb) ? 'gseFundamentals')");
    expect(rollback).toContain("DELETE FROM dividends WHERE id LIKE 'gse\\_p3\\_div\\_%'");
    expect(verify).toContain("hors_gse");
  });

  it("découpe les gros lots sous la limite de taille", () => {
    const many = Array.from({ length: 6000 }, (_, i) => ({ ...data.documents[0], url: `https://gse.com.gh/a/${i}/`, title: `Document ${i} `.repeat(4) }));
    const { parts } = buildPhase3Sql({ ...data, documents: many });
    const docs = parts.filter((p) => p.file.includes("documents"));
    expect(docs.length).toBeGreaterThan(1);
    expect(docs.reduce((n, p) => n + p.rows, 0)).toBe(6000);
    for (const p of docs) expect(Buffer.byteLength(p.sql)).toBeLessThan(PART_MAX_BYTES);
  });
});
