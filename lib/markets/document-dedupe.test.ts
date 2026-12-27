import { describe, expect, it } from "vitest";
import { dedupeMarketDocuments, gseDocumentSlug } from "./document-dedupe";

const docs = [
  { url: "https://gse.com.gh/pressrelease/gcb-resultats-2025/" },
  { url: "https://gse.com.gh/financial-statement/gcb-resultats-2025/" },
  { url: "https://gse.com.gh/pressrelease/autre/" },
];

describe("doublons de documents GSE", () => {
  it("lit le slug quel que soit le dossier", () => {
    expect(gseDocumentSlug(docs[0]!.url)).toBe("gcb-resultats-2025");
    expect(gseDocumentSlug(docs[1]!.url)).toBe("gcb-resultats-2025");
  });
  it("garde une seule publication, de préférence financial-statement", () => {
    expect(dedupeMarketDocuments("GSE", docs).map((d) => d.url)).toEqual([docs[1]!.url, docs[2]!.url]);
  });
  it("ne touche pas la NGX", () => {
    expect(dedupeMarketDocuments("NGX", docs)).toHaveLength(3);
  });
});
