# Phase 0.2 GSE — schéma et clé (place, ticker)

## Changements de schéma

| Objet | Avant | Après |
|---|---|---|
| `exchange_code` | BRVM, NGX | BRVM, NGX, **GSE** |
| `data_source` | … NGX_OFFICIEL | … + **GSE_OFFICIEL** |
| `countries` | — | + `country_gh` (GH, Ghana, 🇬🇭) |
| `companies` | `companies_ticker_key (ticker)` + `uniq_company_exchange_ticker (exchange, ticker)` | **`uniq_company_exchange_ticker` seul** |
| `chart_series` | `uniq_chart_series_kind_symbol_range (kind, symbol, range_key)` | **`uniq_chart_series_exchange_kind_symbol_range (exchange, kind, symbol, range_key)`** |

Aucune colonne ajoutée ni supprimée, aucune ligne modifiée. Aucune clé
étrangère ne vise `companies.ticker` (toutes visent `companies.id`). Les tables
qui portent un ticker en plus de `company_id` (`watchlist_items`,
`price_alerts`, `alert_rules`) sont résolues par `company_id`.
`chart_analyses.ticker` (sans place) garde le ticker nu pour BRVM et NGX ;
toute autre place y est préfixée (`GSE:ETI`).

## Deux migrations (expand / contract)

1. `20261201090000_gse_schema_expand` — enums, pays GH, nouvel index
   `chart_series`. **Compatible avec l'ancien et le nouveau code.**
2. `20261201090100_gse_schema_contract` — retire `companies_ticker_key` et
   `uniq_chart_series_kind_symbol_range`. **Incompatible avec l'ancien code**
   (ses `upsert` font `ON CONFLICT` sur ces index) : seulement une fois le code
   0.2 en production, et avant tout import GSE (PR 1.1).

Le nouveau code n'utilise aucun `ON CONFLICT` sur ces index (écriture
`chart_series` = lecture des ids puis `update`/`create`) : il fonctionne avant
expand, entre expand et contract, et après contract (simulé sur une base
PostgreSQL 17 locale).

## Ordre conseillé

1. `preflight.sql` (lecture seule) : tout à `true`.
2. `expand/apply.sql` — avant ou au moment du merge (sans risque).
3. Merge → déploiement Vercel prêt.
4. `contract/apply.sql` — juste après le déploiement.
5. `verify.sql` : tout à `true`.

Le build Vercel tente `prisma migrate deploy` (`scripts/try-migrate-deploy.cjs`)
mais n'a appliqué aucune des dernières migrations ; les fichiers `apply.sql`
sont idempotents et enregistrent la ligne `_prisma_migrations` (même checksum
que Prisma) : un `migrate deploy` ultérieur ne rejoue rien.

## Rollback

- `contract/rollback.sql` recrée les deux index ; il refuse d'agir si un ticker
  existe déjà sur deux places (après la PR 1.1).
- `expand/rollback.sql` retire l'index composite `chart_series` et le pays GH
  (s'il n'est pas utilisé). Les valeurs d'enum `GSE` / `GSE_OFFICIEL` restent :
  PostgreSQL ne sait pas retirer une valeur d'enum, et elles sont sans effet
  tant qu'aucune ligne ne les utilise.
