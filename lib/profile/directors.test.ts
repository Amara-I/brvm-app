import { describe, expect, it } from "vitest";
import { parseDirectors } from "./directors";

describe("parseDirectors", () => {
  it("sépare PCA et DG collés sans séparateur", () => {
    expect(
      parseDirectors("Président du Conseil d’Administration : Birane WANEAdministrateur Directeur Général : Ehouman KASSI")
    ).toEqual({ chairman: "Birane WANE", ceo: "Ehouman KASSI" });
    expect(parseDirectors("PCA : Abdou Rafiou BELLODG : Marius ADANZOUNON")).toEqual({
      chairman: "Abdou Rafiou BELLO",
      ceo: "Marius ADANZOUNON",
    });
  });

  it("ne prend pas un directeur adjoint pour le DG", () => {
    expect(
      parseDirectors(
        "Président du Conseil d’Administration : Alioune NDIAYE Directeur Général : Brelotte BADirectrice Générale adjointe : Aminata NDIAYE NIANG"
      )
    ).toEqual({ chairman: "Alioune NDIAYE", ceo: "Brelotte BA" });
  });

  it("PDG = présidence et direction générale", () => {
    expect(parseDirectors("Président Directeur Général: ABDUL BEYDOUN")).toEqual({
      chairman: "ABDUL BEYDOUN",
      ceo: "ABDUL BEYDOUN",
    });
  });

  it("forme « Nom (Président) »", () => {
    expect(parseDirectors("Monsieur Jordi CALVO (Président)Monsieur Frédéric TAILHEURET (Directeur Général)")).toEqual({
      chairman: "Jordi CALVO",
      ceo: "Frédéric TAILHEURET",
    });
  });

  it("ignore les fonctions du groupe et laisse N/D sans libellé", () => {
    expect(parseDirectors("PDG NSIA Groupe : JEAN KACOU DIAGOU").chairman).toBeNull();
    expect(parseDirectors("Abdel Zampalégré Directeur Général")).toEqual({ chairman: null, ceo: null });
    expect(parseDirectors(null)).toEqual({ chairman: null, ceo: null });
    expect(parseDirectors("Directeur Général : Sadio CISSE")).toEqual({ chairman: null, ceo: "Sadio CISSE" });
  });
});
