# GSE — référentiel des titres et veille des cotations (phase 1.1)

Plan : `/workspace/gse-plan/PLAN.md` (PR 1.1 + ajout t435u). La GSE reste
**cachée** (`live: false`, `routable: false` dans `lib/markets/registry.ts`) :
aucune page, aucun menu, aucune API ne lit les lignes `exchange = 'GSE'`.

## Source officielle (gse.com.gh)

| Donnée | Où | Format |
|---|---|---|
| Liste des titres | `/listed-companies/` : tables wpDataTables 34 (Main Market), 35 (ETF), 36 (Ghana Alternative Market). La table 37 (GFIM, obligations) est ignorée. | HTML rendu côté serveur |
| Cours du jour | `/trading-and-data/` : table 39 « Daily Shares & ETFs » | JSON DataTables (POST + jeton `wdtNonce` lu dans la page) |

robots.txt : `User-agent: * Allow: /` (Content-Signal `search=yes, ai-train=no, use=reference`).
Délai de 2 s entre requêtes (`crawlDelaySeconds` du registre, appliqué par
`lib/ingestion/http-client.ts`). Un run = 2 pages HTML + 1 requête JSON.
Attribution « Source : Ghana Stock Exchange », pas de revente (voir risques du plan).

## Code

| Fichier | Rôle |
|---|---|
| `lib/ingestion/gse/urls.ts` | URLs et numéros de tables |
| `lib/ingestion/gse/wdt.ts` | Protocole wpDataTables (jeton, formulaire, validation de réponse) |
| `lib/ingestion/gse/official-list.ts` | Parseurs page des sociétés + table 39 |
| `lib/ingestion/gse/ticker-aliases.ts` | `**ALW**` / `PBC**` → suspension ; `SCB-PREF` → `SCBPREF` |
| `lib/ingestion/gse/sectors.ts` | Classement curaté (secteur GSE → taxonomie NGX existante, domicile) |
| `lib/ingestion/gse/referential.ts` | Fusion liste + dernière séance, statut, type d'instrument |
| `lib/ingestion/gse/load.ts` | Lecture réseau |
| `lib/ingestion/gse/hooks.ts` | `MarketDataHooks` du registre (cours VWAP, pour la 1.2) |
| `lib/ingestion/gse/seed-sql.ts` | SQL contrôlé du premier chargement |
| `lib/ingestion/run-gse-referential.ts` | `upsertGseListings` (création / mise à jour) + `runGseReferentialSync` (veille + alertes) |
| `scripts/gse/seed-referential.ts` | `npm run gse:seed` (dry-run, SQL) |

## Fiche de base d'un titre GSE

`companies` : `exchange = GSE`, `currency = GHS`, `country_id` = GH (pays de
cotation), secteur = ligne `sectors` existante de la taxonomie NGX, couleur
`colorForTicker`, `listed_since` si publiée, `is_active = false` pour un titre
listé mais absent des cours (SWL, TBL au 01/12/2026).

`profile_meta` :

```json
{
  "source": "GSE_OFFICIEL",
  "legalName": "…",
  "board": "MAIN | GAX | ETF",
  "instrumentType": "EQUITY | PREFERENCE | DEPOSITARY | ETF",
  "listingStatus": "ACTIVE | SUSPENDED | NOT_QUOTED",
  "gseSector": "FINANCE | MINING | DISTRIBUTION | …",
  "domicile": "GB",          // si incorporé hors du Ghana
  "issuedShares": 118093134  // si publié
}
```

### ETF (décision : affichés au niveau des indices)

Un ETF (NewGold `GLD`) a une ligne `companies` pour porter ses cours
(`price_history.company_id`, même chemin que les actions), mais
`profileMeta.instrumentType = "ETF"`. `lib/markets/instrument-type.ts` expose
`isIndexLevelInstrument()` : les écrans de la phase 2 (screener, sociétés
cotées, scores, signaux) l'excluent et le montrent dans la page des indices.
Pas de migration : les lignes BRVM/NGX sans champ restent des actions
ordinaires (`instrumentTypeOf(null) === "EQUITY"`).

## Veille des cotations (BRVM, NGX, GSE)

Commun : `lib/ingestion/listings/` + `listingWatch` dans le registre
(`autoCreate`, `maxAutoCreatePerRun`, `delistAlertSessions`, `minCoverageRatio`).

| Événement | BRVM | NGX | GSE |
|---|---|---|---|
| Nouveau symbole | Fiche de base créée depuis le tableau officiel brvm.org (nom, pays déduit du nom, secteur provisoire « Banques » / « Autres », XOF) + cours du jour. Plafond 3 / run. | Création historique de `upsertNgxListings` (inchangée) + alerte. | `upsertGseListings` (plafond 10 / run ; au 1er chargement, SQL relu). |
| Changement de symbole | Nom identique à une société absente → alerte « ajouter un alias » (`BRVM_SYMBOL_ALIASES`), rien n'est créé. | Alerte (la fiche est créée comme avant ; alias `NGX_TICKER_ALIASES` à ajouter). | Alerte, rien n'est créé. |
| Titre absent | Alerte à la 1re séance, puis « radiation probable » après 5 séances. `is_active` n'est jamais modifié automatiquement. Ignoré si la liste lue est tronquée (< 80 % des actifs). | idem (seulement avec la liste JSON complète, pas les PDF de repli) | idem |
| Retour | Alerte « de retour » (ou société inactive de nouveau cotée). | idem | idem |

État : `profile_meta.listingWatch` (`missingSince`, `missingSessions`,
`lastChecked`, `delistAlerted`, `suspectedNewSymbol`) — aucune table.
Les alertes sont des transitions : relancer le cron le même jour ne les renvoie pas.

Où vont les alertes : `sendIngestionAlert` (logs Vercel + webhook
`INGESTION_ALERT_WEBHOOK_URL` si défini) et e-mail à `ADMIN_EMAILS` /
`ALERT_EMAIL_TO` via le transporteur existant (comme la veille de taille de base).

Interrupteurs : `INGESTION_ENABLE_LISTING_WATCH=false` (toute la veille),
`LISTING_AUTO_CREATE_{BRVM|NGX|GSE}=false` (création), `LISTING_ALERT_EMAIL=false`.

## Branchement phase 1.2

`runGseReferentialSync()` n'est appelé par aucun cron en 1.1. La 1.2 l'appellera
depuis `run-full-ingestion.ts` (cron existant `/api/cron/ingest`, pas de
nouvelle entrée `vercel.json`), derrière `INGESTION_ENABLE_GSE`, puis
persistera `gseDataHooks.fetchDailyQuotes()` avec le collier GSE.
Les lectures transverses sans place (`listing-search-index`, `chart-catalog`,
`refresh-chart-series` sans périmètre) sont bornées aux places live depuis cette PR.
