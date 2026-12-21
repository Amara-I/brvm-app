// Drapeaux de liquidité par titre, rangés dans `companies.profile_meta.liquidity`
// (aucune migration). Écrits par l'ingestion GSE (phase 1.2), lus plus tard
// par la fiche (pastille « Sans échange »). Le signal technique et la note lisent la part
// de séances avec échange dans les volumes (`lib/markets/liquidity-calibration.ts`, phase 4.1).
// Par séance, le drapeau est `price_history.volume = 0`.
//
// Mise à jour idempotente : seules les séances postérieures à `lastSession`
// sont prises en compte ; relancer le cron sur la même séance ne change rien.

export interface LiquidityMeta {
  /** Dernière séance vue (YYYY-MM-DD). */
  lastSession: string;
  /** Dernière séance avec au moins un échange, si connue. */
  lastTradeDate: string | null;
  /** Séances consécutives sans échange jusqu'à `lastSession` incluse. */
  noTradeStreak: number;
  /** La dernière séance n'a eu aucun échange (cours reporté). */
  noTradeLastSession: boolean;
  /** Cotation suspendue sur la dernière séance. */
  suspended: boolean;
}

export interface LiquidityObservation {
  date: string;
  noTrade: boolean;
  suspended?: boolean;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Lecture tolérante de `profileMeta.liquidity` (null si absent ou illisible). */
export function readLiquidityMeta(profileMeta: unknown): LiquidityMeta | null {
  const raw = record(record(profileMeta).liquidity);
  if (typeof raw.lastSession !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.lastSession)) return null;
  const streak = Number(raw.noTradeStreak);
  return {
    lastSession: raw.lastSession,
    lastTradeDate: typeof raw.lastTradeDate === "string" ? raw.lastTradeDate : null,
    noTradeStreak: Number.isFinite(streak) && streak >= 0 ? Math.floor(streak) : 0,
    noTradeLastSession: raw.noTradeLastSession === true,
    suspended: raw.suspended === true,
  };
}

/** Nouvel état après les séances observées (null si rien de nouveau). */
export function nextLiquidityMeta(
  prev: LiquidityMeta | null,
  observations: readonly LiquidityObservation[],
): LiquidityMeta | null {
  const fresh = [...observations]
    .filter((o) => !prev || o.date > prev.lastSession)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (fresh.length === 0) return null;
  let state: LiquidityMeta = prev
    ? { ...prev }
    : { lastSession: "", lastTradeDate: null, noTradeStreak: 0, noTradeLastSession: false, suspended: false };
  for (const o of fresh) {
    state = {
      lastSession: o.date,
      lastTradeDate: o.noTrade ? state.lastTradeDate : o.date,
      noTradeStreak: o.noTrade ? state.noTradeStreak + 1 : 0,
      noTradeLastSession: o.noTrade,
      suspended: o.suspended === true,
    };
  }
  return state;
}

/** `profileMeta` avec la liquidité remplacée (les autres champs sont conservés). */
export function withLiquidityMeta(profileMeta: unknown, liquidity: LiquidityMeta): Record<string, unknown> {
  return { ...record(profileMeta), liquidity: { ...liquidity } };
}
