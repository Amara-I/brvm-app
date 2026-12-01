-- Phase 0.2 GSE — étape EXPAND (rétrocompatible).
--
-- Ajoute la place GSE et la source officielle GSE, le pays Ghana, et la
-- nouvelle unicité (place, type, symbole, fenêtre) de `chart_series`, SANS
-- retirer les anciennes unicités : l'ancien code (upsert ON CONFLICT sur
-- (kind, symbol, range_key)) et le nouveau fonctionnent tous les deux.
-- Aucune donnée n'est modifiée ; aucune ligne n'utilise encore 'GSE'.
--
-- Le build Vercel ne migre pas : appliquer à la main (apply.sql préparé,
-- Supabase), idéalement AVANT le merge. Idempotent.

-- AlterEnum. PostgreSQL ≥ 12 : ADD VALUE est permis dans une transaction tant
-- que la valeur n'est pas utilisée dans cette même transaction (c'est le cas).
ALTER TYPE "exchange_code" ADD VALUE IF NOT EXISTS 'GSE';
ALTER TYPE "data_source" ADD VALUE IF NOT EXISTS 'GSE_OFFICIEL';

-- Nouvelle unicité chart_series. ~1 650 lignes : création quasi instantanée.
-- Aucun doublon possible : (kind, symbol, range_key) est déjà unique.
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_chart_series_exchange_kind_symbol_range"
  ON "chart_series"("exchange", "kind", "symbol", "range_key");

-- Ghana, pour les futures sociétés GSE (phase 1.1). Idempotent.
INSERT INTO "countries" ("id", "code", "name", "flag_emoji")
SELECT 'country_gh', 'GH', 'Ghana', '🇬🇭'
WHERE NOT EXISTS (SELECT 1 FROM "countries" WHERE "code" = 'GH');
