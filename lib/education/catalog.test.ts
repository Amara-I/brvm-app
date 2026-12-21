import { describe, expect, it } from "vitest";
import {
  EDUCATION_TERMS,
  EDUCATION_THEMES,
  getTermBySlug,
  getThemeBySlug,
  termsByTheme,
} from "./catalog";
import { isEducationTermTranslated, localizeTheme } from "./localize";

describe("education catalog — Bourse du Ghana", () => {
  it("expose le thème GSE et ses 6 fiches (VWAP, ±10 %, T+3, GSE-CI/FSI, GH₵)", () => {
    expect(getThemeBySlug("bourse-du-ghana")?.categorySlug).toBe("bases");
    const terms = termsByTheme("bourse-du-ghana");
    expect(terms.map((t) => t.slug)).toEqual([
      "bourse-du-ghana-gse",
      "cedi-ghaneen-ghs",
      "cours-de-cloture-vwap-gse",
      "limite-de-variation-gse",
      "reglement-t3-gse",
      "indices-gse-ci-fsi",
    ]);
    expect(getTermBySlug("cours-de-cloture-vwap-gse")?.definition).toMatch(/VWAP/);
    expect(getTermBySlug("limite-de-variation-gse")?.definition).toMatch(/±10 %/);
    expect(getTermBySlug("reglement-t3-gse")?.definition).toMatch(/T\+3/);
    expect(getTermBySlug("indices-gse-ci-fsi")?.definition).toMatch(/GSE-CI/);
  });

  it("a une traduction anglaise et des liens internes valides", () => {
    for (const t of termsByTheme("bourse-du-ghana")) {
      expect(isEducationTermTranslated(t.slug, "en"), t.slug).toBe(true);
      for (const r of t.relatedSlugs ?? []) expect(getTermBySlug(r), r).toBeDefined();
    }
    expect(localizeTheme(getThemeBySlug("bourse-du-ghana")!, "en").title).toBe("Ghana Stock Exchange (GSE)");
  });
});

describe("education catalog — taille de position", () => {
  it("expose le thème et les 3 fiches", () => {
    const theme = getThemeBySlug("taille-position");
    expect(theme?.title).toBe("Taille de position");
    expect(theme?.categorySlug).toBe("risques");

    const terms = termsByTheme("taille-position");
    expect(terms.map((t) => t.slug)).toEqual([
      "taille-de-position",
      "taux-perte-acceptable",
      "stop-loss-brvm",
    ]);
  });

  it("relie la fiche méthode à la calculette", () => {
    const term = getTermBySlug("taille-de-position");
    expect(term?.ctaHref).toBe("/outils/taille-position?example=sogb");
    expect(term?.example).toMatch(/60 titres/);
    expect(term?.details).toMatch(/Q = \(capital/);
  });

  it("conserve des slugs uniques", () => {
    const slugs = EDUCATION_TERMS.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const themeSlugs = EDUCATION_THEMES.map((t) => t.slug);
    expect(new Set(themeSlugs).size).toBe(themeSlugs.length);
  });

  it("explique la gestion du risque (fiche + piliers)", () => {
    const term = getTermBySlug("gestion-du-risque");
    expect(term?.themeSlug).toBe("risques");
    expect(term?.definition).toMatch(/score 0–100/i);
    expect(term?.relatedSlugs).toContain("taille-de-position");
    expect(getTermBySlug("risque-de-marche")?.title).toBe("Risque de marché");
    expect(getTermBySlug("risque-fondamental")?.title).toBe("Risque fondamental");
    expect(getTermBySlug("risque-operationnel")?.title).toBe("Risque opérationnel");
  });

  it("expose le thème Types de portefeuille et 6 fiches", () => {
    const theme = getThemeBySlug("types-de-portefeuille");
    expect(theme?.categorySlug).toBe("analyse");
    expect(termsByTheme("types-de-portefeuille").map((t) => t.slug)).toContain("portefeuille-croissance");
    expect(getTermBySlug("portefeuille-rente")?.blocks?.some((b) => b.type === "formula")).toBe(true);
  });
});
