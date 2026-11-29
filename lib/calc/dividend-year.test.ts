import { describe, expect, it } from "vitest";
import { latestDividendYear } from "@/lib/calc/dividend-year";

describe("latestDividendYear", () => {
  it("prend l'exercice précédent quand le cours est de l'année en cours", () => {
    // Exercice 2025 versé en 2026 ; cours le plus récent : 2026.
    expect(latestDividendYear({ 2024: 1655, 2025: 1740 }, 2026)).toBe(2025);
  });

  it("préfère l'exercice de l'année du cours s'il existe", () => {
    expect(latestDividendYear({ 2025: 1740, 2026: 1800 }, 2026)).toBe(2026);
  });

  it("compte un 0 enregistré comme « pas de dividende »", () => {
    expect(latestDividendYear({ 2025: 0 }, 2026)).toBe(2025);
  });

  it("N/D si le dernier dividende est plus ancien qu'un exercice", () => {
    expect(latestDividendYear({ 2022: 66.15 }, 2026)).toBeNull();
    expect(latestDividendYear({}, 2026)).toBeNull();
    expect(latestDividendYear({ 2025: 10 }, undefined)).toBeNull();
  });
});
