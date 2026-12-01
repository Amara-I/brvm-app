// SQL contrôlé du premier chargement GSE (phase 1.1, pas de DDL).
//
// Produit `apply.sql` / `rollback.sql` relus avant application manuelle sur
// Supabase (le build Vercel ne migre pas, et la règle du projet est de ne rien
// écrire en base sans accord). Mêmes valeurs que `upsertGseListings` en mode
// `seed` : `planGseCompany` est la seule source des fiches.

import type { GseCompanyPlan } from "../run-gse-referential";

export const GSE_SEED_BATCH = "gse-referentiel-1.1";

function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function companyId(ticker: string): string {
  return `gse_${ticker.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
}

export interface GseSeedSql {
  apply: string;
  rollback: string;
  verify: string;
}

export function buildGseSeedSql(plans: readonly GseCompanyPlan[], generatedAt: string): GseSeedSql {
  const slugs = [...new Set(plans.map((p) => p.sectorSlug))].sort();
  const values = plans.map((p) => {
    const meta = JSON.stringify({ ...p.profileMeta, seedBatch: GSE_SEED_BATCH });
    return [
      `  (${q(companyId(p.ticker))}, 'GSE'::exchange_code, 'GHS', ${q(p.ticker)}, ${q(p.name)},`,
      `   (SELECT id FROM countries WHERE code = 'GH'), (SELECT id FROM sectors WHERE slug = ${q(p.sectorSlug)}),`,
      `   ${q(p.color)}, ${q(meta)}::jsonb, ${p.listedSince ? `${q(p.listedSince)}::timestamp` : "NULL"}, ${p.isActive ? "true" : "false"}, now(), now())`,
    ].join("\n");
  });

  const apply = `-- Phase 1.1 GSE — fiches de base des titres de la Ghana Stock Exchange.
-- Généré le ${generatedAt} par scripts/gse/seed-referential.ts (source : gse.com.gh).
-- ${plans.length} lignes companies (exchange = 'GSE'). Aucune DDL. Idempotent (ON CONFLICT).
-- La GSE reste cachée (live: false) : aucune page ni API ne lit ces lignes.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM countries WHERE code = 'GH') THEN
    RAISE EXCEPTION 'pays GH absent (migration 0.2 non appliquée)';
  END IF;
  IF (SELECT count(*) FROM sectors WHERE slug IN (${slugs.map(q).join(", ")})) <> ${slugs.length} THEN
    RAISE EXCEPTION 'secteur manquant parmi : ${slugs.join(", ")}';
  END IF;
END $$;

INSERT INTO companies (id, exchange, currency, ticker, name, country_id, sector_id, color, profile_meta, listed_since, is_active, created_at, updated_at)
VALUES
${values.join(",\n")}
ON CONFLICT (exchange, ticker) DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM companies WHERE exchange = 'GSE') < ${plans.length} THEN
    RAISE EXCEPTION 'chargement GSE incomplet';
  END IF;
END $$;

COMMIT;
`;

  const rollback = `-- Rollback phase 1.1 GSE : retire les fiches créées par ${GSE_SEED_BATCH}.
-- Refuse si des cours / dividendes / positions GSE existent déjà (la suppression
-- est en cascade : on ne veut pas effacer des données de la phase 1.2+ par erreur).
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM price_history ph JOIN companies c ON c.id = ph.company_id
    WHERE c.exchange = 'GSE' AND c.profile_meta->>'seedBatch' = '${GSE_SEED_BATCH}'
  ) THEN
    RAISE EXCEPTION 'des cours GSE existent : rollback manuel requis';
  END IF;
  IF EXISTS (
    SELECT 1 FROM portfolio_holdings h JOIN companies c ON c.id = h.company_id
    WHERE c.exchange = 'GSE' AND c.profile_meta->>'seedBatch' = '${GSE_SEED_BATCH}'
  ) THEN
    RAISE EXCEPTION 'des positions de portefeuille GSE existent : rollback manuel requis';
  END IF;
END $$;

DELETE FROM companies WHERE exchange = 'GSE' AND profile_meta->>'seedBatch' = '${GSE_SEED_BATCH}';

COMMIT;
`;

  const verify = `-- Contrôles après application (lecture seule).
SELECT count(*) AS gse_companies,
       count(*) FILTER (WHERE is_active) AS actives,
       count(*) FILTER (WHERE profile_meta->>'instrumentType' = 'ETF') AS etf,
       count(*) FILTER (WHERE profile_meta->>'board' = 'GAX') AS gax,
       count(*) FILTER (WHERE profile_meta->>'listingStatus' = 'SUSPENDED') AS suspendues
FROM companies WHERE exchange = 'GSE';
SELECT exchange, ticker, name FROM companies WHERE ticker IN ('ETI', 'TOTAL') ORDER BY ticker, exchange;
SELECT s.slug, count(*) FROM companies c JOIN sectors s ON s.id = c.sector_id WHERE c.exchange = 'GSE' GROUP BY s.slug ORDER BY 2 DESC;
`;
  return { apply, rollback, verify };
}
