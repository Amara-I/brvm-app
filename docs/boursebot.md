# BourseBot — assistant conversationnel

Widget flottant (bas à droite, au-dessus de la barre mobile) monté dans `app/layout.tsx`, servi par `POST /api/chat`.

## Fonctionnement
- **Modèle** : Vercel AI Gateway via AI SDK (`streamText`), modèle par défaut `google/gemini-2.5-flash` (rapide, peu coûteux, appel d'outils fiable, ouvert aux crédits gratuits AI Gateway), réflexion minimale. Température 0,2, 1 200 jetons max par étape, 6 étapes max (la dernière sans appel d'outil : le modèle rédige).
- **Outils** (`lib/boursebot/tools.ts`), en lecture seule, branchés sur les chargeurs existants (`lib/boursebot/data.ts`). Chaque résultat porte source et date ; une donnée absente revient « N/D ».
  - `screenStocks` : screener BRVM / NGX / les deux (secteur, pays, rendement, capitalisation, perf. 1 an, variation du jour ; membres : score, signal, PER, PBR, ROE, type de portefeuille), liste classée. Mêmes calculs que `/screener` (`allCompaniesWithMetrics`) et `/marches/ngx/screener` (`loadNgxScreener`).
  - `marketRankings` : top / flop scores, signaux ACHAT / VENDRE, répartition des signaux (membres) ; hausses / baisses du jour, perf. 1 an, rendements, capitalisations (tous).
  - `compareCompanies` : 2 à 5 sociétés côte à côte (BRVM et NGX).
  - `companyValuation` (membres) : fourchette de valeurs indicatives, méthodes, projection 2026–2028 (`lib/fundamental/forward-valuation.ts`), dividendes, croissance, adéquation aux types de portefeuille — même calcul que l'onglet Analyse fondamentale.
  - `companySnapshot`, `searchCompanies`, `marketOverview`, `latestNews`, `dividendCalendar`, `lexicon`.
  - Univers calculé une fois par requête et par place (`lib/boursebot/screen.ts` : filtrage, tri, présentation).
- **Lecture par type de portefeuille** : NGX = note du type calculée par le Screener NGX ; BRVM = Croissance → score horizon long, Trading → horizon court + signaux ACHAT, Croissance Max → score global, Rente → rendement ≥ 3 % (VENDRE exclu).
- **Droits** : un visiteur ne reçoit ni score, ni signal, ni ratio (PER, PBR, ROE), ni perf. 5 ans, ni valorisation, ni projection, ni lecture par type de portefeuille (`presentScreenRow`, `presentValuation`). Un critère ou un tri de membre demandé par un visiteur ne renvoie aucun classement (`membersOnly` + invitation à créer un compte) : trier sur un score caché le trahirait. Calendrier des dividendes filtré par `presentDividendCalendar` / `presentNgxDividends`.
- **Indicateur d'analyse** : pendant les appels d'outils, le flux envoie un marqueur de contrôle (`BOURSEBOT_TOOL_MARK`) ; le widget affiche « Analyse des données OuestBourse… » puis le retire.
- **Recommandations** : pas d'ordre ni de conseil personnalisé, mais jamais de refus sec : short-list chiffrée tirée du screener, avec un avertissement d'une ligne.
- **Aucun chiffre figé** dans les instructions : séance, indices, capitalisation et comptages viennent des outils.
- **Garde-fous** : 8 requêtes/min et 60/h par compte ou IP (mémoire, par instance), 600 caractères par question, 12 derniers messages, refus des appels d'un autre site, aucune conversation stockée.

## Variables d'environnement
| Nom | Rôle |
| --- | --- |
| `AI_GATEWAY_API_KEY` | Clé AI Gateway. Facultative si l'OIDC Vercel est actif (en-tête `x-vercel-oidc-token` / `VERCEL_OIDC_TOKEN`). |
| `BOURSEBOT_MODEL` | Facultatif : autre modèle `fournisseur/modele` listé par `https://ai-gateway.vercel.sh/v1/models`. |
| `BOURSEBOT_ENABLED` | Facultatif : `false` coupe l'assistant. |

Sans authentification AI Gateway, `/api/chat` répond 503 et le widget affiche « BourseBot indisponible pour le moment ».
