# Score valorisation (Graham calibré)

Second score affiché à côté du score historique. Le score historique reste **inchangé**
et demeure la référence des alertes et de BourseBot. Code : `lib/valuation/`.

## Calcul

| Pilier | Poids | Source |
| --- | --- | --- |
| Valorisation | 45 % | médiane des justes valeurs (Graham calibré, PER historique, PBR historique, dividende) → `50 − 50·log2(cours / consensus)`, borné 0–100 |
| Technique | 20 % | score technique existant (`technicalScore`) |
| Risque | 20 % | `100 − riskScore` |
| Qualité / dividende | 15 % | rendement (40 %), régularité 5 ans (35 %), absence de pertes 5 ans (25 %) |

Pilier absent → poids renormalisés. Valorisation absente → **pas** de Score valorisation
(« Valorisation indisponible »), plutôt qu'un score qui ne mesurerait plus la valorisation.
Libellés et couleurs : même échelle vert → rouge que le score historique (`signalFromComposite`, `SCORE_TIERS`).

### Nombre de Graham calibré

`GN = √(K × BPA × ANPA)`.

- **K (option A)** : médiane, le jour du calcul, du PER × PBR positif des sociétés du même
  groupe (banques / assurances / autres) sur la même place. Groupe de moins de 6 sociétés →
  médiane de la place. Le 22,5 de Graham (PER 15 × PBR 1,5) n'est pas utilisé : sur BRVM et NGX
  il classe presque tout le marché d'un seul côté (voir l'audit de calibration).
- **BPA** : moyenne des 3 derniers exercices consécutifs ; sinon dernier exercice
  (« TTM », fiabilité réduite). Comptes de plus de 2 ans → indisponible.
- **Nul** si BPA ≤ 0 (`negative_earnings`) ou ANPA ≤ 0 (`negative_book_value`).

### Seuils (cours / GN)

| Ratio | Contribution |
| --- | --- |
| < 0,80 | +2 (fortement sous-évalué) |
| 0,80 – 0,90 | +1 (sous-évalué) |
| 0,90 – 1,20 | 0 (proche de la juste valeur) |
| 1,20 – 1,50 | −1 (surévalué) |
| > 1,50 | −2 (fortement surévalué) |
| indisponible | 0 |

### Garde-fous défensifs

Un échec fait perdre un cran à un signal positif (+2 → +1, +1 → 0), jamais en dessous de 0.
Une donnée manquante rend le critère **dormant** (pas un échec).

- Non financières : aucune perte sur 5 exercices, fonds propres positifs, dette / fonds propres ≤ 150 %,
  liquidité générale ≥ 2 (dormant : bilan court terme non collecté).
- Banques, assurances, autres financières : aucune perte sur 5 exercices, fonds propres positifs,
  ROE minimal (dormant tant qu'aucun seuil n'est configuré), solvabilité réglementaire (dormant).

### Formule de croissance

`V = BPA × (8,5 + 2g) × 4,4 / Y`, g = croissance annuelle du BPA plafonnée à 15 % (planchée à 0).
**Indicative uniquement** : « Formule de croissance Graham : indicative, non fiable pour la décision
finale (cf. L'Investisseur Intelligent, annexe). » Elle n'entre ni dans le consensus ni dans le score
et reste masquée tant qu'aucun taux de référence Y n'est configuré pour la place (Y ≤ 0 → masquée).

### Fiabilité

- **Haute** : Graham sur BPA 3 ans, fonds propres publiés, ≥ 2 méthodes, écart max / min ≤ 3.
- **Moyenne** : repli TTM, ANPA déduit du PBR, méthode unique ou méthodes dispersées.
- **Non disponible** : aucune juste valeur, ou place désactivée (GSE pour l'instant).

## Limites méthodologiques

- K est **relatif** : il mesure la cherté par rapport aux pairs du jour, pas une valeur absolue.
  Un marché entier surévalué donne des sociétés « justes ».
- Petits groupes (assurances BRVM, ICT NGX…) : repli sur la médiane de la place, moins précis.
- BRVM : ANPA = résultat / ROE publié (ou cours / PBR à défaut), pas de bilan détaillé ;
  liquidité générale non collectée ; ratios réglementaires bancaires absents.
- NGX : BPA et ANPA ramenés au nombre de titres **actuel** (résultat net et fonds propres confirmés ÷ titres
  de l'annuaire), comme le PER / PBR par capitalisation et la valeur indicative de la fiche : les attributions
  gratuites passées sont ainsi neutralisées. Comptes en USD convertis au taux CBN enregistré. Technique =
  pilier momentum, risque = 100 − pilier risque de la note NGX. Pas encore de PER / PBR historique NGX
  (consensus = Graham + rendement sectoriel).
- GSE : fondamentaux non chargés → « Valorisation indisponible ».
- Graham a conçu ces règles pour des grandes valeurs américaines des années 1970 ; la formule de
  croissance est notoirement instable (sensibilité à g et Y).

## Paramètres en base

Les défauts vivent dans `lib/valuation/config.ts`. La table `valuation_config` peut les surcharger
(clés `weights`, `thresholds`, `growth`, `calibration`, `guards`, `disabled_exchanges`), avec
journal `valuation_config_audit`. SQL **préparé, non appliqué** : `docs/sql/valuation/apply.sql`,
`rollback.sql`, `verify.sql` (hors `prisma/migrations`, car le build Vercel lance `prisma migrate deploy`).
Table absente, ligne invalide ou base injoignable → défauts, sans erreur.

## Audit

Chaque calcul écrit une ligne JSON `valuation.audit` dans les logs serveur (entrées, K, méthode,
résultat, version de configuration). Données de marché uniquement, aucune donnée personnelle.
`VALUATION_AUDIT_LOG=off` coupe ces logs.
