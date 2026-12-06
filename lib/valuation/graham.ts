// Nombre de Graham calibré, formule de croissance (indicative), seuils et garde-fous.
// Toutes les fonctions sont pures et testées (graham.test.ts).
import type { ValuationConfig, ValuationThresholds } from "./config";
import type {
  EpsMode,
  GrahamNullReason,
  GuardCriterion,
  GuardFamily,
  GuardResult,
  ValuationGroup,
  ValuationSignal,
  YearValue,
} from "./types";

export function median(values: readonly number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function finite(x: number | null | undefined): x is number {
  return x != null && Number.isFinite(x);
}

// ---------------------------------------------------------------------------
// Calibration de K (option A : PER × PBR médian du jour, par groupe et par place)
// ---------------------------------------------------------------------------

export interface KSample {
  exchange: string;
  group: ValuationGroup;
  /** PER × PBR courant de la société (null si non significatif). */
  peTimesPb: number | null;
}

export interface KCalibration {
  /** Clé `${exchange}:${group}` et `${exchange}:*`. */
  byKey: Record<string, { k: number; peers: number }>;
}

/**
 * Médiane du PER × PBR positif du jour par (place, groupe), plus la médiane de la place.
 * Un groupe de moins de `minPeers` sociétés n'a pas de K propre (repli sur la place).
 */
export function calibrateK(samples: readonly KSample[], cfg: ValuationConfig["calibration"]): KCalibration {
  const buckets = new Map<string, number[]>();
  const push = (key: string, v: number) => {
    const list = buckets.get(key) ?? [];
    list.push(v);
    buckets.set(key, list);
  };
  for (const s of samples) {
    if (!finite(s.peTimesPb) || s.peTimesPb <= 0) continue;
    const ex = s.exchange.trim().toUpperCase();
    push(`${ex}:${s.group}`, s.peTimesPb);
    push(`${ex}:*`, s.peTimesPb);
  }
  const byKey: KCalibration["byKey"] = {};
  for (const [key, values] of buckets) {
    if (values.length < cfg.minPeers) continue;
    const m = median(values);
    if (m == null) continue;
    byKey[key] = { k: Math.min(cfg.kMax, Math.max(cfg.kMin, m)), peers: values.length };
  }
  return { byKey };
}

export function multiplierFor(
  calibration: KCalibration,
  exchange: string,
  group: ValuationGroup,
): { k: number | null; source: "group" | "exchange" | null; peers: number } {
  const ex = exchange.trim().toUpperCase();
  const own = calibration.byKey[`${ex}:${group}`];
  if (own) return { k: own.k, source: "group", peers: own.peers };
  const all = calibration.byKey[`${ex}:*`];
  if (all) return { k: all.k, source: "exchange", peers: all.peers };
  return { k: null, source: null, peers: 0 };
}

// ---------------------------------------------------------------------------
// BPA retenu : moyenne 3 exercices consécutifs, sinon dernier exercice (qualité réduite)
// ---------------------------------------------------------------------------

/** Au-delà de cet âge (années), les comptes sont jugés périmés (même règle que les fiches NGX). */
export const MAX_ACCOUNTS_AGE_YEARS = 2;

export interface EpsSelection {
  eps: number | null;
  mode: EpsMode | null;
  years: number[];
  latestYear: number | null;
  stale: boolean;
}

export function selectEps(history: readonly YearValue[], asOfYear: number): EpsSelection {
  const rows = history
    .filter((r): r is { year: number; value: number } => finite(r.value))
    .sort((a, b) => b.year - a.year);
  if (rows.length === 0) return { eps: null, mode: null, years: [], latestYear: null, stale: false };
  const latest = rows[0];
  if (asOfYear - latest.year > MAX_ACCOUNTS_AGE_YEARS) {
    return { eps: null, mode: null, years: [], latestYear: latest.year, stale: true };
  }
  const window = rows.filter((r) => r.year > latest.year - 3);
  if (window.length === 3) {
    const avg = window.reduce((s, r) => s + r.value, 0) / 3;
    return { eps: avg, mode: "avg3y", years: window.map((r) => r.year), latestYear: latest.year, stale: false };
  }
  return { eps: latest.value, mode: "ttm", years: [latest.year], latestYear: latest.year, stale: false };
}

// ---------------------------------------------------------------------------
// Nombre de Graham : √(K × BPA × ANPA)
// ---------------------------------------------------------------------------

export function grahamNumber(
  k: number | null,
  eps: number | null,
  bvps: number | null,
): { value: number | null; reason: GrahamNullReason | null } {
  if (!finite(eps)) return { value: null, reason: "missing_earnings" };
  if (eps <= 0) return { value: null, reason: "negative_earnings" };
  if (!finite(bvps)) return { value: null, reason: "missing_book_value" };
  if (bvps <= 0) return { value: null, reason: "negative_book_value" };
  if (!finite(k) || k <= 0) return { value: null, reason: "missing_multiplier" };
  return { value: Math.sqrt(k * eps * bvps), reason: null };
}

// ---------------------------------------------------------------------------
// Formule de croissance (indicative) : V = BPA × (8,5 + 2g) × 4,4 / Y
// ---------------------------------------------------------------------------

/** Taux de croissance annuel du BPA (%) sur la plage disponible, extrémités positives requises. */
export function epsGrowthPercent(history: readonly YearValue[]): number | null {
  const rows = history
    .filter((r): r is { year: number; value: number } => finite(r.value))
    .sort((a, b) => a.year - b.year);
  if (rows.length < 3) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];
  const span = last.year - first.year;
  if (span < 2 || first.value <= 0 || last.value <= 0) return null;
  return (Math.pow(last.value / first.value, 1 / span) - 1) * 100;
}

export function grahamGrowthValue(input: {
  eps: number | null;
  growthPercent: number | null;
  referenceYieldPercent: number | null;
  capPercent: number;
}): { value: number | null; growthUsed: number | null; warnings: string[] } {
  const warnings: string[] = [];
  const { eps, referenceYieldPercent: y } = input;
  if (y == null) return { value: null, growthUsed: null, warnings: ["reference_yield_missing"] };
  if (!Number.isFinite(y) || y <= 0) return { value: null, growthUsed: null, warnings: ["reference_yield_invalid"] };
  if (!finite(eps) || eps <= 0) return { value: null, growthUsed: null, warnings: ["growth_requires_positive_eps"] };
  if (!finite(input.growthPercent)) return { value: null, growthUsed: null, warnings: ["growth_rate_missing"] };
  let g = input.growthPercent;
  if (g > input.capPercent) {
    g = input.capPercent;
    warnings.push("growth_capped");
  }
  if (g < 0) {
    g = 0;
    warnings.push("growth_floored");
  }
  const value = (eps * (8.5 + 2 * g) * 4.4) / y;
  return { value: Number.isFinite(value) ? value : null, growthUsed: g, warnings };
}

// ---------------------------------------------------------------------------
// Seuils (option A) et score 0–100
// ---------------------------------------------------------------------------

/** < 0,80 → +2 ; < 0,90 → +1 ; ≤ 1,20 → 0 ; ≤ 1,50 → −1 ; au-delà → −2 ; null → 0. */
export function signalFromRatio(ratio: number | null, t: ValuationThresholds): ValuationSignal {
  if (!finite(ratio) || ratio <= 0) return 0;
  if (ratio < t.strongUnder) return 2;
  if (ratio < t.under) return 1;
  if (ratio <= t.fairMax) return 0;
  if (ratio <= t.overMax) return -1;
  return -2;
}

/** Pilier valorisation 0–100 : 50 au juste prix, 100 à moitié prix, 0 au double. */
export function pointsFromRatio(ratio: number | null): number | null {
  if (!finite(ratio) || ratio <= 0) return null;
  return Math.min(100, Math.max(0, 50 - 50 * Math.log2(ratio)));
}

// ---------------------------------------------------------------------------
// Garde-fous défensifs
// ---------------------------------------------------------------------------

export function evaluateGuards(input: {
  family: GuardFamily;
  asOfYear: number;
  netIncomeHistory: readonly YearValue[];
  bvps: number | null;
  debtToEquityPercent: number | null;
  currentRatio: number | null;
  roePercent: number | null;
  cfg: ValuationConfig["guards"];
}): GuardResult {
  const { cfg } = input;
  const since = input.asOfYear - cfg.lossLookbackYears;
  const recent = input.netIncomeHistory.filter((r) => r.year >= since && finite(r.value)) as {
    year: number;
    value: number;
  }[];
  const losses = recent.filter((r) => r.value < 0).length;
  const criteria: GuardCriterion[] = [
    {
      key: "noLoss5y",
      status: recent.length === 0 ? "dormant" : losses === 0 ? "pass" : "fail",
      value: recent.length === 0 ? null : losses,
      threshold: 0,
    },
    {
      key: "positiveEquity",
      status: !finite(input.bvps) ? "dormant" : input.bvps > 0 ? "pass" : "fail",
      value: input.bvps,
      threshold: 0,
    },
  ];
  if (input.family === "nonFinancial") {
    const de = input.debtToEquityPercent;
    criteria.push({
      key: "debtToEquity",
      status: !finite(de) ? "dormant" : de <= cfg.debtToEquityMaxPercent ? "pass" : "fail",
      value: finite(de) ? de : null,
      threshold: cfg.debtToEquityMaxPercent,
    });
    const cr = input.currentRatio;
    criteria.push({
      key: "currentRatio",
      status: !finite(cr) ? "dormant" : cr >= cfg.currentRatioMin ? "pass" : "fail",
      value: finite(cr) ? cr : null,
      threshold: cfg.currentRatioMin,
    });
  } else {
    const roe = input.roePercent;
    const min = cfg.roeMinPercent;
    criteria.push({
      key: "roe",
      status: min == null || !finite(roe) ? "dormant" : roe >= min ? "pass" : "fail",
      value: finite(roe) ? roe : null,
      threshold: min,
    });
    // Ratio de solvabilité réglementaire : non collecté → toujours dormant.
    criteria.push({ key: "solvency", status: "dormant", value: null, threshold: null });
  }
  return { family: input.family, criteria, failed: criteria.some((c) => c.status === "fail") };
}

/** Un échec de garde-fou fait perdre un cran à un signal positif, sans jamais le rendre négatif. */
export function applyGuard(signal: ValuationSignal, guard: GuardResult): ValuationSignal {
  if (!guard.failed || signal <= 0) return signal;
  return (signal - 1) as ValuationSignal;
}

/** Plafond du pilier 0–100 correspondant à un signal rétrogradé (cohérence score / signal). */
export function guardCapPoints(signal: ValuationSignal, t: ValuationThresholds): number {
  if (signal >= 2) return 100;
  if (signal === 1) return pointsFromRatio(t.strongUnder) ?? 100;
  return pointsFromRatio(t.under) ?? 50;
}
