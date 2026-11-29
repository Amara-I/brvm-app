import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "./markdown";

describe("markdown BourseBot", () => {
  it("liens internes, https externes, rien d'autre", () => {
    expect(safeHref("/actions/SNTS")).toEqual({ href: "/actions/SNTS", internal: true });
    expect(safeHref("https://brwm-app.vercel.app/screener")).toEqual({ href: "/screener", internal: true });
    expect(safeHref("https://www.sikafinance.com/x")).toEqual({ href: "https://www.sikafinance.com/x", internal: false });
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("//evil.example")).toBeNull();
    expect(safeHref("http://insecure.example")).toBeNull();
  });

  it("gras, italique, lien", () => {
    expect(parseInline("Cours **3 575 FCFA** → [Voir la fiche](/actions/SNTS) _source_")).toEqual([
      { kind: "text", text: "Cours " },
      { kind: "strong", text: "3 575 FCFA" },
      { kind: "text", text: " → " },
      { kind: "link", text: "Voir la fiche", href: "/actions/SNTS", internal: true },
      { kind: "text", text: " " },
      { kind: "em", text: "source" },
    ]);
    expect(parseInline("[x](javascript:alert(1))")[0]).toEqual({ kind: "text", text: "x" });
  });

  it("paragraphes et puces", () => {
    const blocks = parseMarkdown("Intro\nsuite\n\n- un\n- deux\n## Titre");
    expect(blocks.map((b) => b.kind)).toEqual(["p", "ul", "p"]);
    expect(blocks[1]).toMatchObject({ items: [[{ text: "un" }], [{ text: "deux" }]] });
    expect(blocks[2]).toMatchObject({ lines: [[{ kind: "strong", text: "Titre" }]] });
  });

  it("listes numérotées (classements), distinctes des puces", () => {
    const blocks = parseMarkdown("Critères : score ≥ 60\n1. [Sonatel](/actions/SNTS) — **72/100**\n2. Orange\n- note");
    expect(blocks.map((b) => b.kind)).toEqual(["p", "ol", "ul"]);
    expect(blocks[1]).toMatchObject({ kind: "ol", start: 1 });
    expect((blocks[1] as { items: unknown[] }).items).toHaveLength(2);
  });

  it("ne traite pas le HTML", () => {
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([{ kind: "text", text: "<img src=x onerror=alert(1)>" }]);
  });
});
