-- Phase 0.2 GSE — étape CONTRACT.
--
-- Retire les unicités « ticker seul » : `companies.ticker` (ETI et TOTAL
-- existent à la NGX et à la GSE) et `chart_series (kind, symbol, range_key)`.
-- Les clés restantes sont `uniq_company_exchange_ticker (exchange, ticker)` et
-- `uniq_chart_series_exchange_kind_symbol_range` (créée par l'étape EXPAND).
-- Aucune donnée n'est modifiée ; aucune clé étrangère ne vise companies.ticker.
--
-- ORDRE : seulement APRÈS que le code de la PR 0.2 est en production (l'ancien
-- code fait des upsert ON CONFLICT sur ces index), et AVANT tout import GSE
-- (PR 1.1). Appliquer à la main (apply.sql préparé, Supabase). Idempotent.

DROP INDEX IF EXISTS "companies_ticker_key";
DROP INDEX IF EXISTS "uniq_chart_series_kind_symbol_range";
