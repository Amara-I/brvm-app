# GSE — cours quotidiens, indices et taux (phase 1.2)

Plan : `/workspace/gse-plan/PLAN.md` (PR 1.2). Suite de `docs/gse-referentiel.md`.
La GSE reste **cachée** (`live: false`, `routable: false`) : aucune page, aucun
menu, aucune API publique ne lit les lignes `exchange = 'GSE'`.

## Interrupteur (défaut : désactivé)

`INGESTION_ENABLE_GSE` (défaut **false**, `lib/ingestion/connector-config.ts`).
Tant qu'il n'est pas `true` sur Vercel :

- le cron quotidien `/api/cron/ingest` (17:00 UTC, `run-full-ingestion.ts`) saute l'étape `gse` ;
- `/api/cron/refresh-quotes?market=GSE|ALL` répond `gse: { skipped, "GSE désactivée" }` sans requête ni écriture.

**Aucune modification de `vercel.json`.** Le workflow GitHub `intraday-quotes.yml`
ajoute `GSE` à `ALL` (créneaux 10:00-15:00 UTC déjà couverts) ; jamais d'alertes utilisateurs pour la GSE.

## Source (gse.com.gh)

| Donnée | Où |
|---|---|
| Cours | `/trading-and-data/` table 39 « Daily Shares & ETFs » (JSON DataTables, jeton `wdtNonce`) |
| Indices | table 47 « Daily Market Summary » : GSE-CI, GSE-FSI, capitalisation (GH₵ millions), volume |
| Taux | open.er-api.com (EUR→GHS, même réponse et même cache 6 h que l'EUR→NGN) |

Un run quotidien = 1 page HTML + 2 requêtes JSON (+ la page des sociétés pour la veille de cote),
2 s entre requêtes, robots.txt respecté. En séance : 1 page + 1 requête (60 lignes).

## Règles de données

- **Clôture = VWAP** de la séance (colonne « Closing Price VWAP »), variation contre le VWAP précédent.
- **Séance sans échange** (volume 0, ~25-30 % des lignes) : cours = dernier VWAP traité, variation 0,
  volume 0. `price_history.volume = 0` est le drapeau « sans échange » (aucune migration).
- **Liquidité** par titre dans `companies.profile_meta.liquidity` :
  `{ lastSession, lastTradeDate, noTradeStreak, noTradeLastSession, suspended }` (idempotent : seules
  les séances postérieures à `lastSession` comptent). Lu plus tard par les signaux (phase 4.1).
- **Contrôles** : 25 à 60 titres par séance, séance la plus récente ≤ 10 jours, séance en bout de page
  écartée (probablement tronquée), doublons ignorés, lignes sans cours écartées (jamais de 0).
- **Collier GSE** ±10 % (`GSE_PRICE_COLLAR_PERCENT`), et ±0,01 GH₵ toujours admis sous 0,10 GH₵.
- **Indices** : `market_indices` place GSE, devise GHS : `GSE_CI`, `GSE_FSI`, `GSE_MCAP`
  (capitalisation = statistique de place, `isGseMarketStatCode`, exclue des listes d'indices en phase 2).
- **ETF** (GLD) : fiche porteuse de cours, `profileMeta.instrumentType = ETF`, affiché au niveau des
  indices (`gseIndexLevelQuotes`).
- **FCFA indicatif** = GH₵ × 655,957 / (GH₵ par EUR) ; jamais présenté comme un cours officiel.
- **Graphes** : `chart_series` GSE reconstruites par le cron quotidien (`refreshChartSeries({ exchange: "GSE" })`).
  Lecteurs bornés aux places live (catalogue `/graphes`, recherche d'indices, `/api/charts/indices/[code]`).
- Source affichée : « GSE officiel » (`GSE_OFFICIEL`, priorité après NGX_OFFICIEL ; aucun recoupement).

## Code

| Fichier | Rôle |
|---|---|
| `lib/ingestion/gse/session-quotes.ts` | Table 39 → cotations (VWAP, sans échange, contrôles) |
| `lib/ingestion/gse/market-summary.ts` | Table 47 → niveaux GSE-CI / GSE-FSI / capitalisation |
| `lib/ingestion/gse/prepare.ts` | Lecture + préparation sans écriture (cron et dry-run) ; liquidité ; ETF |
| `lib/ingestion/liquidity-meta.ts` | Drapeaux de liquidité |
| `lib/ingestion/gse/session-sql.ts` | SQL contrôlé du premier chargement (apply / rollback / verify) |
| `lib/ingestion/run-gse-ingest.ts` | `runGseDailyIngest` (cron) : référentiel, cours, indices, taux, graphes |
| `lib/markets/fx.ts` | EUR→devise générique (`fetchEurCrossRate`, `upsertEurCrossRate`) |
| `scripts/gse/dry-run-session.ts` | `npm run gse:dry-run` |

## Dry-run et premier chargement

```bash
npm run gse:dry-run                        # dernière séance, sortie lisible, rien n'est écrit
npm run gse:dry-run -- --sessions=all      # toutes les séances complètes de la fenêtre
npm run gse:dry-run -- --out=/chemin       # + apply.sql / rollback.sql / verify.sql / summary.json
```

Sans `DATABASE_URL`, le script lit le référentiel sur gse.com.gh ; avec, il fait des SELECT seulement.
Le SQL ne crée rien si les 42 fiches de la 1.1 ne sont pas en base (jointure `companies`).

Ordre conseillé : (1) fiches 1.1 en base, (2) relire puis appliquer `apply.sql` (dernière séance),
(3) `verify.sql`, (4) poser `INGESTION_ENABLE_GSE=true` : le cron rattrape les ~5 séances de la fenêtre
et ~10 séances d'indices, idempotent (upsert).

Rollback du lot SQL : `rollback.sql` (séance(s) du lot, indices sans valeur restante, taux du lot,
`chart_series` GSE, drapeaux de liquidité). Rollback complet après activation du cron : couper
`INGESTION_ENABLE_GSE`, puis :

```sql
BEGIN;
DELETE FROM price_history ph USING companies c
WHERE ph.company_id = c.id AND c.exchange = 'GSE' AND ph.source = 'GSE_OFFICIEL';
DELETE FROM market_index_values v USING market_indices mi
WHERE v.market_index_id = mi.id AND mi.exchange = 'GSE';
DELETE FROM market_indices WHERE exchange = 'GSE';
DELETE FROM fx_rates WHERE base_currency = 'EUR' AND quote_currency = 'GHS';
DELETE FROM chart_series WHERE exchange = 'GSE';
UPDATE companies SET profile_meta = profile_meta - 'liquidity' WHERE exchange = 'GSE' AND profile_meta ? 'liquidity';
COMMIT;
```
