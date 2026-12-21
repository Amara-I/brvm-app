# Registre des places (`lib/markets/registry.ts`)

Phase 0.1 du plan GSE. Une seule définition par place ; le reste du code lit le
registre au lieu d'énumérer `"BRVM" | "NGX"`. Aucun changement visible : mêmes
URLs, mêmes contrats d'API, même rendu.

## Contenu d'une place

| Champ | Rôle | BRVM | NGX | GSE (live depuis la 2.1) |
|---|---|---|---|---|
| `code`, `label`, `name` | Identité | BRVM | NGX | GSE |
| `countries`, `region` | Pays ISO des sociétés domestiques | 8 pays UEMOA | NG | GH |
| `currency` | Code ISO, libellé, symbole, décimales, conversion FCFA | XOF · FCFA · 0 déc. · identité | NGN · ₦ · 2 déc. · via EUR | GHS · GH₵ · 2 déc. · via EUR (indicatif) |
| `timezone` | Fuseau IANA | Africa/Abidjan | Africa/Lagos | Africa/Accra |
| `session` | Séance continue en minutes UTC | 09:00–15:30 | 08:30–13:30 | pré-ouv. 09:30, 10:00–15:00 |
| `settlement` | Règlement-livraison (informatif) | T+3 | T+2 | T+3 |
| `priceCollar` | Collier de séance + variable d'env. | 7,5 % `BRVM_PRICE_COLLAR_PERCENT` | 10 % `NGX_PRICE_COLLAR_PERCENT` | 10 %, ±0,01 GH₵ sous 0,10 GH₵ `GSE_PRICE_COLLAR_PERCENT` |
| `routes` | Vue d'ensemble, indices, screener, sociétés, dividendes, fiches | URLs plates (`/marche`, `/actions/…`) | `/marches/ngx/…` | `/marches/gse/…` (non servies) |
| `indices` | Indice phare | BRVM_COMPOSITE | NGX_ASI | GSE_CI |
| `features` | 21 drapeaux (screener, scores, signaux, portefeuille, alertes, BourseBot, intraday, événements, simulation…) | tout | tout sauf composition d'indice, événements, simulation | tout à `false` |
| `dataSources` | Source officielle, hôtes de documents fiables, délai de politesse | BRVM_OFFICIEL · brvm.org · 10 s | NGX_OFFICIEL · doclib.ngxgroup.com · 3 s | GSE_OFFICIEL · gse.com.gh · 2 s |
| `listingWatch` | Veille de la liste officielle (phase 1.1) : création auto, plafond par run, séances avant « radiation probable », couverture minimale | auto · 3 · 5 · 80 % | auto (historique) · 400 · 5 · 80 % | auto · 10 · 5 · 80 % |
| `live` / `routable` / `primary` | Branchée en base / pages servies / place historique | oui / oui / oui | oui / oui / non | non / non / non |

`MarketDataHooks` décrit (interfaces seulement) les connecteurs à fournir en
phase 1.x : `fetchDailyQuotes`, `fetchIntradayQuotes`, `fetchHistory`,
`fetchIndexLevels`, `fetchDocuments`.

## Règles

- `LiveMarketCode` est **dérivé** du drapeau `live`. Un contrôle de type
  vérifie qu'il reste inclus dans l'enum Prisma `ExchangeCode` : passer la GSE
  en `live: true` avant la migration 0.2 ne compile pas.
- `LIVE_MARKET_CODES` (tuple pour `z.enum`) est vérifié dans les deux sens contre
  `LiveMarketCode`.
- `ListingExchange`, `QuoteMarket`, `PortfolioCurrency`, `AlertExchange`,
  `ChartMarket`, `FreshnessExchange`, `LogoMarket`, `FundamentalMarket` et
  l'`Exchange` de BourseBot sont désormais des alias de `LiveMarketCode` (ou de
  sa devise).
- Tables par place (`Record<LiveMarketCode, …>`) pour ce qui dépend d'un module
  propre à la place (chargeurs BourseBot, logos, étiquettes de cache) : ajouter
  une place live au registre fait échouer `tsc` tant que la table n'est pas
  complétée.

## Helpers

| Helper | Usage |
|---|---|
| `isMarketCode`, `isLiveMarketCode` | Garde de type, casse stricte |
| `findMarket(raw)`, `parseLiveMarket(raw)` | Valeur brute → place (casse et espaces ignorés) |
| `coerceLiveMarket(raw, fallback?)` | Remplace `raw === "NGX" ? "NGX" : "BRVM"` |
| `isPrimaryMarket(code)` | Place historique (URLs plates) |
| `liveMarkets()`, `secondaryLiveMarketCodes()`, `liveMarketsWith(feature)` | Listes de places |
| `marketSupports(code, feature)` | Drapeau d'une place live |
| `marketCurrencyCode`, `marketCurrencyLabel`, `liveMarketForCurrency` | Devises |
| `marketRoutes`, `marketSheetHref`, `marketHeadlineIndex` | Routes et indice phare |
| `onLiveExchanges()` (`listing-scope.ts`) | Fragment Prisma `{ in: [...] }` |

## Ce qui a été branché sur le registre (0.1)

Types et listes : `listing-scope`, `quotes/types`, `market-hours`, `price-collar`,
`portfolio/currency`, `market/freshness`, `african-exchanges` (drapeau `live`),
`nav-structure`, `search/routes`, `search/pages`, schémas Zod
(`api/query-schemas`, `companies/[ticker]/documents`, `market/coverage`,
`ingestion/additive/plan`), toutes les clauses Prisma `exchange: { in: [...] }`
(watchlist, alertes, règles d'alerte, portefeuille, import SGI, export Excel,
rapports, couverture, agent finance), BourseBot (`tools`, `screen`, `data`,
`valuation`), notifications (`logic`, `evaluate-all`), graphes (`chart-market`,
`chart-catalog-core`, `chart-selection`, `ChartWorkbench`, `/graphes`, API
indices), accueil (`landing-markets`, `MarketOverviewCards`, `LandingPage`),
`/actualites`, cache (`revalidate-quotes`), cron (`ingest`, `daily-follow-up`,
`additive/gates`), agent finance (`document` : hôtes et délai), fiches
(`FundamentalAnalysisPanel`, `FundamentalCharts`, `CompanyMark`), indices
(`index-catalog`, `index-sheet`, `IndexDetailClient`), portefeuille
(`portfolio-analysis/*`).

## Moteur « place secondaire » (0.3)

Les pages `/marches/{slug}/…` sont servies par **une seule** arborescence
dynamique `app/marches/[code]/…` (vue d'ensemble, indices + fiche d'indice,
screener, sociétés cotées, dividendes, fiche société à 5 onglets). Le segment est
résolu par `lib/markets/secondary-route.ts` : place live, `routable`, avec la
fonctionnalité demandée ; sinon page « bientôt » (vue d'ensemble, indices) ou 404.

- Corps des pages : `components/ngx/pages/Secondary*Page.tsx`, paramétrés par
  `market: SecondaryMarketCode` (`lib/markets/secondary-market.ts`).
- Données : chargeurs `lib/markets/ngx-*` avec `market` (défaut NGX), cache par place
  (`marketCachedLoader`, étiquette `ngx-market` pour NGX, `{code}-market` sinon).
- Textes : clés `ngx.*` ; une place peut les surcharger dans son espace (`gse.*`,
  mêmes chemins), lu en premier par `useMarketI18n` / `getMarketI18n`.
- ETF (`isIndexLevelInstrument`) : hors listes de sociétés, bandeau au niveau des
  indices, fiche réduite (cours, FCFA indicatif, graphe ; ni note ni signal).
- Indices auxiliaires (`indices.auxiliaryCodes`, ex. `GSE_MCAP`) : jamais listés.
- Drapeaux de liquidité publiés par la place (`profileMeta.liquidity`,
  `listingStatus`) : pastilles « Suspendu » / « Sans échange » à côté du cours.

## Occurrences restantes

Cliquet : `lib/markets/hardcoded-markets.test.ts` (plafond **25 lignes** depuis la bascule GSE 2.1, motif étendu à
`=== "GSE"` ; 36 après la 0.3, 49 après la 0.2, 50 après la 0.1 dans
`app`, `components`, `lib`, contre 221 lignes dans 76 fichiers avant 0.1). Une PR
qui en retire doit baisser le plafond. Pour lister :

```bash
rg -n --glob '!*.test.ts' --glob '!*.test.tsx' --glob '!lib/markets/registry.ts' \
  -e '"BRVM" \| "NGX"' -e '\["BRVM", ?"NGX"\]' -e '[!=]== "NGX"' -e '[!=]== "BRVM"' -e '[!=]== "GSE"' -e '"XOF" \| "NGN"' \
  app components lib middleware.ts scripts
```

Toutes les occurrences restantes sont des aiguillages vers un **moteur propre à
une place** (modules `lib/ngx/*`, `components/ngx/*`, clés i18n `ngx.*`,
sources BRVM Sika/Richbourse). Les remplacer demande les composants génériques
de la phase 0.3 ou le moteur « place secondaire » de la phase 2.1 ; les toucher
ici aurait changé du rendu.

### Traité en 2.1 (bascule GSE)

- Panneaux de fiche (comparaison, projection, analyse fondamentale) : clés par
  devise (`…Ngn`, `…Ghs`) et par place (`company.fundamental.{ngx,gse}.*`) lues via
  `liveMarketCurrencyKeySuffix` / `liveMarketCopyNamespace` (lib/markets/secondary-market.ts).
- `components/marche/market-copy.ts` : tables de clés `market.exchange.*` (plus d'aiguillage).
- `lib/notifications/logic.ts` : `fmtMoneyFor` lit la devise du registre (₦, GH₵, FCFA).
- Textes GSE : espace `gse.*` (mêmes chemins que `ngx.*`), test
  `lib/i18n/messages/gse-copy.test.ts` (aucune mention du Nigeria sur une page GSE).

### Restant

- `components/indices/IndexDetailClient.tsx` — composition officielle (BRVM)
- `app/api/export/excel/route.ts` — feuille « Données NGX » (export fermé à la GSE, phase 5)
- `lib/quotes/market-hours.ts`, `app/api/cron/refresh-quotes/route.ts` — la GSE n'a pas de cours intraday (ingestion de fin de séance)

### À traiter en 2.1 (moteur « place secondaire » paramétré)

- `lib/boursebot/data.ts:135,191,236` — chargeurs NGX (fiche, capitalisation, dividendes)
- `lib/api/market-indices.ts:119` — composition des indices (BRVM)
- `lib/notifications/evaluate-all.ts:317,537` — cotations NGX vs jeu BRVM
- `lib/portfolio-analysis/analyze.ts:369,491` — conversion FCFA indicative NGN (à généraliser avec `fx.ts`, EUR→GHS)
- `lib/charts/refresh-chart-series.ts:605` — contrôle de profondeur hors BRVM
- `lib/portfolio-analysis/load.ts:128` — SQL brut `c.exchange IN ('BRVM', 'NGX')` (hors motif du cliquet ; passer par `Prisma.join(LIVE_MARKET_CODES)`)

### À traiter en 1.x (ingestion GSE)

- `lib/ingestion/additive/plan.ts:27,37`, `lib/ingestion/additive/run.ts:25,31,50,56,86` — sources additives (Sika vs NGX)
- `lib/finance-agent/run.ts:34,46,47` — collecteurs de publications par place
- `app/api/charts/[ticker]/route.ts:136` — densification live Sika (BRVM seulement)

### Scripts (hors cliquet)

- `scripts/signals/backtest-signal-timing.ts:43,48,60,252,268`
- `scripts/chart-history-repair/apply.ts:272`

Hors motif aussi : `components/landing/LandingPage.tsx:58`
(`LANDING_EXCHANGE_CODES = ["BRVM", "NGX", "GSE", "NSE"]`, puces de l'accueil ; la GSE
y passe live avec le registre).

## Écarts relevés (non corrigés, pour ne rien changer)

- `lib/charts/chart-market.ts` garde ses propres horaires de séance pour le
  workbench (BRVM 09:30–14:30, NGX 09:00–13:30 UTC), différents du registre
  (BRVM 09:00–15:30, NGX 08:30–13:30). Seules la devise et les décimales y
  viennent du registre. À aligner dans une PR dédiée.

## Phase 0.2 : GSE en base, clé (place, ticker)

- Enum `ExchangeCode` += `GSE`, `DataSource` += `GSE_OFFICIEL`, pays `GH`
  (`country_gh`). La GSE reste `live: false` / `routable: false`.
- `companies.ticker` n'est plus unique seul (ETI et TOTAL existent à la NGX et
  à la GSE) : la clé est `uniq_company_exchange_ticker (exchange, ticker)`.
  `chart_series` : `uniq_chart_series_exchange_kind_symbol_range`.
- Types : `LiveMarketCode` (exposable) ⊂ `DbMarketCode` (= enum Prisma, contrôlé
  dans les deux sens) ; `HiddenDbMarketCode` = places en base pas encore live.
- Recherche par ticker : `lib/markets/company-lookup.ts` (`companyUniqueWhere`,
  `liveTickerWhere` + `LIVE_FIRST_ORDER`, `parseOptionalLiveExchange`,
  `chartSeriesUniqueWhere`). Les API watchlist, alertes, règles d'alerte et
  portefeuille acceptent un champ `exchange` optionnel (places live) ; sans lui,
  comportement historique (BRVM puis NGX).
- Clés « symbole seul » héritées (analyses de graphes, anti-doublon des
  notifications) : nues pour BRVM et NGX (`LEGACY_BARE_SYMBOL_MARKETS`), préfixées
  pour toute autre place.
- Migrations manuelles en deux temps (expand puis contract) : voir
  `docs/gse-schema-0.2.md`.

## Phase 2.1 : GSE live

- `MARKET_REGISTRY.GSE` : `live` et `routable` vrais ; pages vue d'ensemble, indices,
  screener, sociétés cotées (+ menu par catégorie), dividendes, fiche 5 onglets,
  graphes, actualités, rapports, liste de suivi. Fermés (API gardées, phase 5) :
  portefeuille, alertes, BourseBot, export Excel, simulation, intraday.
- ETF (GLD) : présentés au niveau des indices (`NgxEtfStrip`) et fiche réduite.
- `GSE_MCAP` : série auxiliaire, jamais listée comme indice ; sert la
  capitalisation officielle de la carte GSE de l'accueil (`indices.marketCapCode`).
- Seuils de liquidité GSE : calibrés en 4.1 (`lib/markets/liquidity-calibration.ts`, voir `docs/gse-analyse.md`).
