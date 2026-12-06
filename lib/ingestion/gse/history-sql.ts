// Phase 1.3 — SQL contrôlé de l'historique GSE (aucune DDL, rien n'est écrit
// sans accord). Une partie par année (< 2 Mo, applicable via l'éditeur SQL ou
// `execute_sql`), chacune dans sa transaction et idempotente.
//
// - `ON CONFLICT … DO NOTHING` : une séance déjà en base (cron 1.2, seed du
//   03/12) n'est jamais réécrite.
// - Identifiants préfixés par lot (`gse_h5_`, `gse_h5iv_`) : le rollback ne
//   supprime QUE les lignes insérées par ce lot.

import type { GseIndexPrint } from "./market-summary";
import type { GseSessionQuote } from "./session-quotes";

export interface GseHistoryBatch {
  /** Nom du lot (commentaires, README). */
  name: string;
  /** Préfixe d'identifiant `price_history.id`. */
  pricePrefix: string;
  /** Préfixe d'identifiant `market_index_values.id`. */
  indexPrefix: string;
}

export const GSE_HISTORY_5Y_BATCH: GseHistoryBatch = { name: "gse-histo-5y", pricePrefix: "gse_h5_", indexPrefix: "gse_h5iv_" };

function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function num(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? "NULL" : String(n);
}

export interface GseHistorySqlPart {
  file: string;
  label: string;
  rows: number;
  sql: string;
}

export interface GseHistorySql {
  parts: GseHistorySqlPart[];
  /** Toutes les parties dans une seule transaction. */
  apply: string;
  rollback: string;
  verify: string;
}

function priceInsert(batch: GseHistoryBatch, quotes: readonly GseSessionQuote[]): string {
  const values = quotes
    .map((r) => `  (${q(r.ticker)},${q(r.date)},${num(r.closePrice)},${num(r.changePercent ?? null)},${num(r.volume)})`)
    .join(",\n");
  return `INSERT INTO price_history (id, company_id, date, close_price, change_percent, volume, source, is_canonical, ingested_at, created_at)
SELECT ${q(batch.pricePrefix)} || md5(c.id || ':' || v.d || ':GSE_OFFICIEL'), c.id, v.d::date, v.close_price, v.change_percent, v.volume,
       'GSE_OFFICIEL'::data_source, true, now(), now()
FROM (VALUES
${values}
) AS v(ticker, d, close_price, change_percent, volume)
JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker
ON CONFLICT (company_id, date, source) DO NOTHING;`;
}

function indexInsert(batch: GseHistoryBatch, prints: readonly GseIndexPrint[]): string {
  const codes = [...new Set(prints.map((p) => p.code))].sort();
  const names = new Map(prints.map((p) => [p.code, p.name]));
  const indexRows = codes.map((code) => `  (${q(`gse_idx_${code.toLowerCase()}`)}, ${q(code)}, ${q(names.get(code) ?? code)})`).join(",\n");
  const values = prints.map((p) => `  (${q(p.code)},${q(p.date)},${num(p.value)},${num(p.changePercent)},${num(p.volume)})`).join(",\n");
  return `INSERT INTO market_indices (id, exchange, currency, code, name)
SELECT v.id, 'GSE'::exchange_code, 'GHS', v.code, v.name
FROM (VALUES
${indexRows}
) AS v(id, code, name)
ON CONFLICT (code) DO NOTHING;

INSERT INTO market_index_values (id, market_index_id, date, value, change_percent, volume, source, is_canonical, created_at)
SELECT ${q(batch.indexPrefix)} || md5(mi.id || ':' || v.d || ':GSE_OFFICIEL'), mi.id, v.d::date, v.value, v.change_percent, v.volume,
       'GSE_OFFICIEL'::data_source, true, now()
FROM (VALUES
${values}
) AS v(code, d, value, change_percent, volume)
JOIN market_indices mi ON mi.code = v.code AND mi.exchange = 'GSE'
ON CONFLICT (market_index_id, date, source) DO NOTHING;`;
}

const GUARD = `-- Garde-fou : le référentiel GSE (phase 1.1) doit être en place.
DO $$ BEGIN
  IF (SELECT count(*) FROM companies WHERE exchange = 'GSE') < 40 THEN
    RAISE EXCEPTION 'Référentiel GSE absent ou incomplet : lot annulé';
  END IF;
END $$;`;

export function buildGseHistorySql(input: {
  quotes: readonly GseSessionQuote[];
  prints: readonly GseIndexPrint[];
  batch?: GseHistoryBatch;
  from: string;
  to: string;
  generatedAt: string;
  source: string;
}): GseHistorySql {
  const batch = input.batch ?? GSE_HISTORY_5Y_BATCH;
  const header = (what: string) => `-- ${batch.name} — ${what}
-- Généré le ${input.generatedAt} par scripts/gse/backfill-history.ts (source : ${input.source}).
-- Fenêtre ${input.from} → ${input.to}. Aucune DDL. Idempotent (ON CONFLICT DO NOTHING).
-- Séance sans échange : volume = 0, variation 0, cours = dernier cours traité (VWAP reporté).`;

  const byYear = new Map<string, GseSessionQuote[]>();
  for (const quote of input.quotes) {
    const y = quote.date.slice(0, 4);
    const list = byYear.get(y);
    if (list) list.push(quote);
    else byYear.set(y, [quote]);
  }
  const parts: GseHistorySqlPart[] = [];
  let n = 1;
  for (const [year, list] of [...byYear.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const label = `cours ${year} (${list[0]!.date} → ${list[list.length - 1]!.date})`;
    parts.push({
      file: `apply.part${n++}-cours-${year}.sql`,
      label,
      rows: list.length,
      sql: `${header(label)}\nBEGIN;\n\n${GUARD}\n\n-- ${list.length} cours (price_history, GSE_OFFICIEL, canoniques).\n${priceInsert(batch, list)}\n\nCOMMIT;\n`,
    });
  }
  if (input.prints.length > 0) {
    const dates = input.prints.map((p) => p.date).sort();
    const label = `indices GSE-CI / GSE-FSI / capitalisation (${dates[0]} → ${dates[dates.length - 1]})`;
    parts.push({
      file: `apply.part${n++}-indices.sql`,
      label,
      rows: input.prints.length,
      sql: `${header(label)}\nBEGIN;\n\n-- ${input.prints.length} niveaux (market_index_values, GSE_OFFICIEL, canoniques).\n${indexInsert(batch, input.prints)}\n\nCOMMIT;\n`,
    });
  }

  const apply = `${header(`lot complet (${parts.length} parties)`)}
-- Équivaut à appliquer ${parts.map((p) => p.file).join(", ")} dans cet ordre.
BEGIN;

${GUARD}
${parts
  .map((p) => {
    const body = p.sql.split("\n");
    // Corps de la partie sans en-tête, BEGIN, garde-fou ni COMMIT.
    const startIdx = body.findIndex((l) => l.startsWith(`-- ${p.rows} `));
    const endIdx = body.lastIndexOf("COMMIT;");
    return `\n-- ===== ${p.label} =====\n${body.slice(startIdx, endIdx).join("\n").trimEnd()}`;
  })
  .join("\n")}

COMMIT;
`;

  const rollback = `-- Rollback du lot ${batch.name} (généré le ${input.generatedAt}).
-- Supprime UNIQUEMENT les lignes insérées par ce lot (identifiants ${batch.pricePrefix}… et ${batch.indexPrefix}…) :
-- la séance du 03/12/2026 (seed 1.2) et les séances du cron quotidien restent en place.
BEGIN;
DELETE FROM price_history WHERE id LIKE ${q(`${batch.pricePrefix.replace(/_/g, "\\_")}%`)} AND source = 'GSE_OFFICIEL';
DELETE FROM market_index_values WHERE id LIKE ${q(`${batch.indexPrefix.replace(/_/g, "\\_")}%`)} AND source = 'GSE_OFFICIEL';
-- Graphes GSE éventuellement reconstruits depuis cet historique (le cron les refait) :
DELETE FROM chart_series WHERE exchange = 'GSE';
COMMIT;
`;

  const verify = `-- Vérifications du lot ${batch.name} (lecture seule).
-- 1. Volume inséré par le lot et fenêtre couverte.
SELECT count(*) AS cours_lot, min(date) AS premiere, max(date) AS derniere,
       count(DISTINCT date) AS seances, count(DISTINCT company_id) AS titres,
       count(*) FILTER (WHERE volume = 0) AS sans_echange
FROM price_history WHERE id LIKE ${q(`${batch.pricePrefix.replace(/_/g, "\\_")}%`)};
-- 2. Couverture par titre (toutes sources GSE confondues).
SELECT c.ticker, count(ph.*) AS cours, min(ph.date) AS premiere, max(ph.date) AS derniere,
       count(*) FILTER (WHERE ph.volume = 0) AS sans_echange
FROM companies c LEFT JOIN price_history ph ON ph.company_id = c.id AND ph.source = 'GSE_OFFICIEL'
WHERE c.exchange = 'GSE' GROUP BY c.ticker ORDER BY c.ticker;
-- 3. Indices.
SELECT mi.code, count(*) AS niveaux, min(v.date) AS premiere, max(v.date) AS derniere
FROM market_index_values v JOIN market_indices mi ON mi.id = v.market_index_id
WHERE mi.exchange = 'GSE' GROUP BY mi.code ORDER BY mi.code;
-- 4. Un seul canonique par titre et par jour, et aucune ligne GSE ailleurs.
SELECT count(*) AS doublons_canoniques FROM (
  SELECT company_id, date FROM price_history ph JOIN companies c ON c.id = ph.company_id
  WHERE c.exchange = 'GSE' AND ph.is_canonical GROUP BY company_id, date HAVING count(*) > 1) d;
SELECT count(*) AS cours_gse_hors_gse FROM price_history ph JOIN companies c ON c.id = ph.company_id
WHERE ph.source = 'GSE_OFFICIEL' AND c.exchange <> 'GSE';
SELECT count(*) AS cours_non_positifs FROM price_history WHERE id LIKE ${q(`${batch.pricePrefix.replace(/_/g, "\\_")}%`)} AND close_price <= 0;
-- 5. Taille de la base (palier gratuit 500 Mo).
SELECT pg_size_pretty(pg_database_size(current_database())) AS base,
       pg_size_pretty(pg_total_relation_size('price_history')) AS price_history;
`;

  return { parts, apply, rollback, verify };
}
