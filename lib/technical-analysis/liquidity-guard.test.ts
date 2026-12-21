import { describe, expect, it } from "vitest";
import { liquidityCalibration } from "@/lib/markets/liquidity-calibration";
import { analyzePriceHistory } from "./analyze";
import { clearTechnicalAnalysisCache, analyzePriceHistoryCached } from "./cache";
import { assessLiquidity, tradedShareOf } from "./liquidity";
import type { CloseInput, PriceBar } from "./types";

function day(index: number): string {
  const date = new Date(Date.UTC(2025, 0, 6));
  date.setUTCDate(date.getUTCDate() + index);
  return date.toISOString().slice(0, 10);
}

/** Tendance haussière avec repli final : même série que le test « fin d'un repli », volumes pilotés. */
function pullbackSeries(volumeAt: (i: number) => number | null): CloseInput[] {
  const values: number[] = [];
  let price = 1000;
  for (let i = 0; i < 160; i++) {
    price += i % 12 < 8 ? 8 : -5.2;
    values.push(Math.round(price));
  }
  let p = values[values.length - 1]!;
  for (let i = 0; i < 7; i++) values.push((p -= 14));
  values.push(p + 10);
  return values.map((value, i) => ({ time: day(i), value, volume: volumeAt(i) }));
}

const GUARD = liquidityCalibration("GSE").guard!;
const bars = (n: number, volumeAt: (i: number) => number | null): PriceBar[] =>
  Array.from({ length: n }, (_, i) => ({ time: day(i), open: 100 + i, close: 100 + i, high: 101 + i, low: 99 + i, volume: volumeAt(i) }));

describe("part de séances avec échange", () => {
  it("compte les volumes > 0 sur les 60 dernières séances", () => {
    expect(tradedShareOf(bars(100, (i) => (i % 4 === 0 ? 100 : 0)))).toBeCloseTo(0.25, 2);
    expect(tradedShareOf(bars(100, () => 100))).toBe(1);
  });
  it("inconnue sous 20 séances ou sans volume (jamais déduite)", () => {
    expect(tradedShareOf(bars(15, () => 100))).toBeNull();
    expect(tradedShareOf(bars(100, () => null))).toBeNull();
  });
});

describe("garde-fou de liquidité (marché étroit)", () => {
  it("sans garde-fou (BRVM, NGX) : aucun champ de garde-fou actif, signal inchangé", () => {
    clearTechnicalAnalysisCache();
    const series = pullbackSeries((i) => (i % 5 < 3 ? 0 : 12000));
    const base = analyzePriceHistory(series);
    expect(base.liquidity.guard ?? null).toBeNull();
    expect(["ACHAT FORT", "ACHAT"]).toContain(base.signal.label);
  });

  it("moins de la moitié des séances avec échange : signal neutralisé (Conserver), confiance faible, avertissement", () => {
    clearTechnicalAnalysisCache();
    const series = pullbackSeries((i) => (i % 5 < 3 ? 0 : 12000)); // 40 % de séances avec échange
    const guarded = analyzePriceHistory(series, { liquidityGuard: GUARD });
    expect(guarded.liquidity.guard).toBe("neutralized");
    expect(guarded.liquidity.illiquid).toBe(true);
    expect(guarded.liquidity.tradedShare).toBeCloseTo(0.4, 1);
    expect(guarded.signal.label).toBe("CONSERVER");
    expect(guarded.signal.confidence).toBe("Faible");
    expect(guarded.signal.stage).toBe("none");
    expect(guarded.signal.entryKind).toBeNull();
    expect(guarded.signal.triggeredAt).toBeNull();
    expect(guarded.liquidity.warningFr).toContain("très peu échangé");
    expect(guarded.liquidity.warningEn).toContain("neutralised");
  });

  it("entre 50 % et 80 % : confiance plafonnée à Moyenne, jamais de signal fort", () => {
    clearTechnicalAnalysisCache();
    const series = pullbackSeries((i) => (i % 10 < 3 ? 0 : 12000)); // 70 %
    const capped = analyzePriceHistory(series, { liquidityGuard: GUARD });
    expect(capped.liquidity.guard).toBe("capped");
    expect(capped.signal.confidence).not.toBe("Élevée");
    expect(["ACHAT FORT", "VENDRE"]).not.toContain(capped.signal.label);
    expect(capped.liquidity.warningFr).toBeTruthy();
  });

  it("titre actif (≥ 80 % des séances avec échange) : aucun effet", () => {
    clearTechnicalAnalysisCache();
    const series = pullbackSeries((i) => (i % 10 === 0 ? 0 : 12000)); // 90 %
    const plain = analyzePriceHistory(series);
    const guarded = analyzePriceHistory(series, { liquidityGuard: GUARD });
    expect(guarded.liquidity.guard ?? null).toBeNull();
    expect(guarded.signal).toEqual(plain.signal);
  });

  it("volume inconnu (null) : le garde-fou ne s'active pas", () => {
    clearTechnicalAnalysisCache();
    const guarded = analyzePriceHistory(pullbackSeries(() => null), { liquidityGuard: GUARD });
    expect(guarded.liquidity.tradedShare).toBeNull();
    expect(guarded.liquidity.guard ?? null).toBeNull();
  });

  it("assessLiquidity : un titre déjà illiquide garde son avertissement générique hors garde-fou", () => {
    const l = assessLiquidity(bars(100, () => 100), GUARD);
    expect(l.guard ?? null).toBeNull();
  });

  it("le cache distingue les analyses avec et sans garde-fou", () => {
    clearTechnicalAnalysisCache();
    const series = pullbackSeries((i) => (i % 5 < 3 ? 0 : 12000));
    const plain = analyzePriceHistoryCached(series);
    const guarded = analyzePriceHistoryCached(series, { liquidityGuard: GUARD });
    expect(plain.signal.label).not.toBe("CONSERVER");
    expect(guarded.signal.label).toBe("CONSERVER");
  });
});
