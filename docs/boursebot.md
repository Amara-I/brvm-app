# BourseBot — assistant conversationnel

Widget flottant (bas à droite, au-dessus de la barre mobile) monté dans `app/layout.tsx`, servi par `POST /api/chat`.

## Fonctionnement
- **Modèle** : Vercel AI Gateway via AI SDK (`streamText`), modèle par défaut `google/gemini-2.5-flash` (rapide, peu coûteux, appel d'outils fiable, ouvert aux crédits gratuits AI Gateway), réflexion minimale. Température 0,2, 700 jetons max, 5 étapes max.
- **Outils** (`lib/boursebot/tools.ts`), branchés sur les chargeurs existants (`lib/boursebot/data.ts`) : `searchCompanies`, `companySnapshot`, `marketOverview`, `latestNews`, `dividendCalendar`, `lexicon`. Chaque résultat porte source et date ; une donnée absente revient « N/D ».
- **Droits** : un visiteur ne reçoit ni score, ni signal, ni ratio, ni projection (champs non lus côté serveur) ; calendrier des dividendes filtré par `presentDividendCalendar` / `presentNgxDividends`.
- **Aucun chiffre figé** dans les instructions : séance, indices, capitalisation et comptages viennent des outils.
- **Garde-fous** : 8 requêtes/min et 60/h par compte ou IP (mémoire, par instance), 600 caractères par question, 12 derniers messages, refus des appels d'un autre site, aucune conversation stockée.

## Variables d'environnement
| Nom | Rôle |
| --- | --- |
| `AI_GATEWAY_API_KEY` | Clé AI Gateway. Facultative si l'OIDC Vercel est actif (en-tête `x-vercel-oidc-token` / `VERCEL_OIDC_TOKEN`). |
| `BOURSEBOT_MODEL` | Facultatif : autre modèle `fournisseur/modele` listé par `https://ai-gateway.vercel.sh/v1/models`. |
| `BOURSEBOT_ENABLED` | Facultatif : `false` coupe l'assistant. |

Sans authentification AI Gateway, `/api/chat` répond 503 et le widget affiche « BourseBot indisponible pour le moment ».
