// SQL contrôlé d'une (ou plusieurs) séance(s) GSE, pour un premier chargement
// relu puis appliqué à la main sur Supabase (même règle que la 1.1 : rien
// n'est écrit sans accord). Mêmes valeurs que `runGseDailyIngest` :
// `buildGseSessionQuotes` (garde-fous de liquidité) et `gseIndexPrints`.
//
// Pas de DDL. Idempotent (ON CONFLICT). Rollback = suppression des lignes
// GSE_OFFICIEL des séances concernées (+ indices/taux créés par ce lot).

import type { EurCrossRate } from "@/lib/markets/fx";
import type { LiquidityMeta } from "../liquidity-meta";
import type { GseIndexPrint } from "./market-summary";
import { GSE_INDEX_CODES } from "./market-summary";
import type { GseSessionQuote } from "./session-quotes";

export const GSE_SESSION_BATCH = "gse-cours-1.2";

function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function num(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? "NULL" : String(n);
}

export interface GseSessionSql {
  apply: string;
  rollback: string;
  verify: string;
}

export function buildGseSessionSql(input: {
  quotes: readonly GseSessionQuote[];
  prints: readonly GseIndexPrint[];
  fx: EurCrossRate | null;
  /** Drapeaux de liquidité à poser (`planGseLiquidityUpdates`). */
  liquidity?: ReadonlyArray<{ ticker: string; liquidity: LiquidityMeta }>;
  generatedAt: string;
}): GseSessionSql {
  const dates = [...new Set(input.quotes.map((q) => q.date))].sort();
  const printDates = [...new Set(input.prints.map((p) => p.date))].sort();
  const codes = [...new Set(input.prints.map((p) => p.code))].sort();
  const names = new Map(input.prints.map((p) => [p.code, p.name]));
  const dateList = dates.map(q).join(", ");
  const printDateList = printDates.map(q).join(", ");

  const priceValues = input.quotes
    .map((r) => `  (${q(r.ticker)}, ${q(r.date)}, ${num(r.closePrice)}, ${num(r.changePercent ?? null)}, ${num(r.volume)})`)
    .join(",\n");
  const indexRows = codes
    .map((code) => `  (${q(`gse_idx_${code.toLowerCase()}`)}, ${q(code)}, ${q(names.get(code) ?? code)})`)
    .join(",\n");
  const indexValues = input.prints
    .map((p) => `  (${q(p.code)}, ${q(p.date)}, ${num(p.value)}, ${num(p.changePercent)}, ${num(p.volume)})`)
    .join(",\n");

  const sections: string[] = [];
  sections.push(`-- Phase 1.2 GSE — cours ${dates.join(", ") || "(aucun)"} + indices ${printDates.join(", ") || "(aucun)"}.
-- Généré le ${input.generatedAt} par scripts/gse/dry-run-session.ts (source : Ghana Stock Exchange, gse.com.gh).
-- Lot ${GSE_SESSION_BATCH}. Aucune DDL. Idempotent (ON CONFLICT). GSE cachée (live: false).
-- Séance sans échange : volume = 0, variation 0, cours = dernier cours traité (VWAP reporté).
BEGIN;`);

  if (input.quotes.length > 0) {
    sections.push(`
-- ${input.quotes.length} cours (price_history, source GSE_OFFICIEL, canoniques : source unique de ces titres).
INSERT INTO price_history (id, company_id, date, close_price, change_percent, volume, source, is_canonical, ingested_at, created_at)
SELECT 'gse_ph_' || md5(c.id || ':' || v.d || ':GSE_OFFICIEL'), c.id, v.d::date, v.close_price, v.change_percent, v.volume,
       'GSE_OFFICIEL'::data_source, true, now(), now()
FROM (VALUES
${priceValues}
) AS v(ticker, d, close_price, change_percent, volume)
JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker
ON CONFLICT (company_id, date, source) DO UPDATE
  SET close_price = EXCLUDED.close_price,
      change_percent = EXCLUDED.change_percent,
      volume = EXCLUDED.volume,
      is_canonical = true,
      ingested_at = now();`);
  }

  if (codes.length > 0) {
    sections.push(`
-- Indices GSE (place GSE, devise GHS). ${GSE_INDEX_CODES.marketCap} = capitalisation (GH₵ millions), statistique de place.
INSERT INTO market_indices (id, exchange, currency, code, name)
SELECT v.id, 'GSE'::exchange_code, 'GHS', v.code, v.name
FROM (VALUES
${indexRows}
) AS v(id, code, name)
ON CONFLICT (code) DO NOTHING;

INSERT INTO market_index_values (id, market_index_id, date, value, change_percent, volume, source, is_canonical, created_at)
SELECT 'gse_iv_' || md5(mi.id || ':' || v.d || ':GSE_OFFICIEL'), mi.id, v.d::date, v.value, v.change_percent, v.volume,
       'GSE_OFFICIEL'::data_source, true, now()
FROM (VALUES
${indexValues}
) AS v(code, d, value, change_percent, volume)
JOIN market_indices mi ON mi.code = v.code AND mi.exchange = 'GSE'
ON CONFLICT (market_index_id, date, source) DO UPDATE
  SET value = EXCLUDED.value,
      change_percent = COALESCE(EXCLUDED.change_percent, market_index_values.change_percent),
      volume = COALESCE(EXCLUDED.volume, market_index_values.volume),
      is_canonical = true;`);
  }

  if (input.fx) {
    sections.push(`
-- Taux indicatif EUR→GHS (${input.fx.source}), pour l'équivalent FCFA = GH₵ × 655,957 / ${input.fx.perEur}.
INSERT INTO fx_rates (id, date, base_currency, quote_currency, rate, source, created_at)
VALUES (${q(`gse_fx_eur_ghs_${input.fx.date}`)}, ${q(input.fx.date)}::date, 'EUR', 'GHS', ${num(input.fx.perEur)}, ${q(input.fx.source)}, now())
ON CONFLICT (date, base_currency, quote_currency) DO UPDATE SET rate = EXCLUDED.rate, source = EXCLUDED.source;`);
  }
  if (input.liquidity?.length) {
    const liqValues = input.liquidity.map((l) => `  (${q(l.ticker)}, ${q(JSON.stringify(l.liquidity))}::jsonb)`).join(",\n");
    sections.push(`
-- Drapeaux de liquidité (profile_meta.liquidity), lus plus tard par les signaux.
UPDATE companies c SET profile_meta = jsonb_set(COALESCE(c.profile_meta, '{}'::jsonb), '{liquidity}', v.liq), updated_at = now()
FROM (VALUES
${liqValues}
) AS v(ticker, liq)
WHERE c.exchange = 'GSE' AND c.ticker = v.ticker;`);
  }
  sections.push("\nCOMMIT;\n");

  const rollback = `-- Rollback du lot ${GSE_SESSION_BATCH} (généré le ${input.generatedAt}).
-- Supprime uniquement les lignes GSE_OFFICIEL des séances chargées, puis les
-- indices GSE s'ils n'ont plus aucune valeur, et le taux EUR→GHS du lot.
BEGIN;
${
  dates.length
    ? `DELETE FROM price_history ph USING companies c
WHERE ph.company_id = c.id AND c.exchange = 'GSE' AND ph.source = 'GSE_OFFICIEL' AND ph.date IN (${dateList});`
    : "-- (aucun cours)"
}
${
  printDates.length
    ? `DELETE FROM market_index_values v USING market_indices mi
WHERE v.market_index_id = mi.id AND mi.exchange = 'GSE' AND v.source = 'GSE_OFFICIEL' AND v.date IN (${printDateList});
DELETE FROM market_indices mi
WHERE mi.exchange = 'GSE' AND mi.code IN (${codes.map(q).join(", ")})
  AND NOT EXISTS (SELECT 1 FROM market_index_values v WHERE v.market_index_id = mi.id);`
    : "-- (aucun indice)"
}
${input.fx ? `DELETE FROM fx_rates WHERE id = ${q(`gse_fx_eur_ghs_${input.fx.date}`)};` : "-- (aucun taux)"}
-- Les graphes GSE (chart_series exchange = 'GSE') éventuellement construits ensuite :
DELETE FROM chart_series WHERE exchange = 'GSE';
-- Drapeaux de liquidité posés par le cron (profile_meta.liquidity) :
UPDATE companies SET profile_meta = profile_meta - 'liquidity' WHERE exchange = 'GSE' AND profile_meta ? 'liquidity';
COMMIT;
`;

  const verify = `-- Vérifications du lot ${GSE_SESSION_BATCH} (lecture seule).
SELECT ph.date, count(*) AS cours, count(*) FILTER (WHERE ph.volume = 0) AS sans_echange,
       count(*) FILTER (WHERE ph.is_canonical) AS canoniques
FROM price_history ph JOIN companies c ON c.id = ph.company_id
WHERE c.exchange = 'GSE' AND ph.source = 'GSE_OFFICIEL'${dates.length ? ` AND ph.date IN (${dateList})` : ""}
GROUP BY ph.date ORDER BY ph.date;
SELECT mi.code, mi.exchange, v.date, v.value, v.change_percent, v.volume
FROM market_index_values v JOIN market_indices mi ON mi.id = v.market_index_id
WHERE mi.exchange = 'GSE' ORDER BY v.date DESC, mi.code LIMIT 20;
SELECT date, rate, source FROM fx_rates WHERE base_currency = 'EUR' AND quote_currency = 'GHS' ORDER BY date DESC LIMIT 3;
-- Aucune ligne GSE ne doit apparaître côté BRVM/NGX :
SELECT count(*) AS indices_gse_mal_classes FROM market_indices WHERE code LIKE 'GSE%' AND exchange <> 'GSE';
SELECT count(*) AS cours_gse_hors_gse FROM price_history ph JOIN companies c ON c.id = ph.company_id
WHERE ph.source = 'GSE_OFFICIEL' AND c.exchange <> 'GSE';
`;

  return { apply: sections.join("\n"), rollback, verify };
}
