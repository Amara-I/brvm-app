import { describe, expect, it } from "vitest";
import { LIQUIDITY_BANDS } from "@/lib/fundamental/brvm-analysis";
import { POLICY_THRESHOLDS } from "@/lib/ngx/policy";
import {
  guardLevelOf,
  liquidityCalibration,
  restoreNoTradeVolumes,
  tradedGuardLevel,
} from "./liquidity-calibration";

describe("calibrage de liquidité par place", () => {
  it("NGX : valeurs historiques inchangées, aucun garde-fou", () => {
    const ngx = liquidityCalibration("NGX");
    expect(ngx.bands).toEqual({ ok: 100_000_000, low: 10_000_000, tradedRatioOk: 0.8, noTradeIlliquidBelow: 0.5 });
    expect(ngx.guard).toBeNull();
    expect(ngx.nullVolumeMeansNoTrade).toBe(false);
    expect(ngx.scoreCurve[0]).toEqual([1e6, 5]);
    expect(POLICY_THRESHOLDS.trading.liquidityOk).toBe(ngx.bands.ok);
    expect(POLICY_THRESHOLDS.trading.liquidityLow).toBe(ngx.bands.low);
    expect(POLICY_THRESHOLDS.trading.tradedRatio).toBe(ngx.bands.tradedRatioOk);
  });

  it("place absente ou inconnue : repli sur la NGX (comportement historique)", () => {
    expect(liquidityCalibration(undefined)).toBe(liquidityCalibration("NGX"));
    expect(liquidityCalibration("XXX")).toBe(liquidityCalibration("NGX"));
    expect(liquidityCalibration("gse")).toBe(liquidityCalibration("GSE"));
  });

  it("GSE : seuils en cédis et garde-fous de marché étroit", () => {
    const gse = liquidityCalibration("GSE");
    expect(gse.bands.ok).toBeLessThan(liquidityCalibration("NGX").bands.ok / 100);
    expect(gse.guard).toEqual({ neutralizeBelow: 0.5, capConfidenceBelow: 0.8 });
    expect(gse.nullVolumeMeansNoTrade).toBe(true);
    expect(LIQUIDITY_BANDS.GSE).toMatchObject(gse.bands);
    expect(LIQUIDITY_BANDS.NGX).toMatchObject(liquidityCalibration("NGX").bands);
  });

  it("courbes de points croissantes, bornées à 0–100", () => {
    for (const market of ["NGX", "GSE"]) {
      const curve = liquidityCalibration(market).scoreCurve;
      for (let i = 1; i < curve.length; i += 1) {
        expect(curve[i]![0]).toBeGreaterThan(curve[i - 1]![0]);
        expect(curve[i]![1]).toBeGreaterThanOrEqual(curve[i - 1]![1]);
      }
      expect(curve[0]![1]).toBeGreaterThanOrEqual(0);
      expect(curve[curve.length - 1]![1]).toBeLessThanOrEqual(100);
    }
  });

  it("niveaux de garde-fou : neutralisé, plafonné, normal ; part inconnue = normal (rien n'est inventé)", () => {
    expect(tradedGuardLevel("GSE", 0)).toBe("neutralized");
    expect(tradedGuardLevel("GSE", 0.49)).toBe("neutralized");
    expect(tradedGuardLevel("GSE", 0.5)).toBe("capped");
    expect(tradedGuardLevel("GSE", 0.79)).toBe("capped");
    expect(tradedGuardLevel("GSE", 0.8)).toBe("ok");
    expect(tradedGuardLevel("GSE", null)).toBe("ok");
    expect(tradedGuardLevel("GSE", Number.NaN)).toBe("ok");
    expect(tradedGuardLevel("NGX", 0)).toBe("ok");
    expect(guardLevelOf(null, 0)).toBe("ok");
  });

  it("volume absent du cache compact : 0 (sans échange) à la GSE, inchangé à la NGX", () => {
    const pts = [
      { time: "2026-12-01", value: 1, volume: null },
      { time: "2026-12-02", value: 1, volume: 500 },
      { time: "2026-12-03", value: 1 },
    ];
    expect(restoreNoTradeVolumes("GSE", pts).map((p) => p.volume)).toEqual([0, 500, 0]);
    expect(restoreNoTradeVolumes("NGX", pts).map((p) => p.volume ?? null)).toEqual([null, 500, null]);
    // Pas de mutation de l'entrée.
    expect(pts[0]!.volume).toBeNull();
  });
});
