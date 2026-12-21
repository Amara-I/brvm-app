# GSE — phase 4.1 : analyse (notes, signaux, valorisation)

La GSE réutilise le moteur de la NGX (`lib/ngx/*`, `lib/technical-analysis/*`, `lib/valuation/*`), déjà paramétré par place
depuis la 0.3. Cette PR ne copie rien : elle ajoute le **calibrage « marché peu liquide »** (décision n° 5 du plan) et corrige
les endroits où les seuils étaient en nairas.

## Ce qui était faux à la GSE avant cette PR

| Constat (données du 15/12/2026, 39 titres) | Effet |
|---|---|
| Courbe de liquidité de la note en ₦ (1 M₦ → 5 pts … 2 Md₦ → 100) appliquée à des cédis | Tous les titres GSE, même MTN Ghana (11 M GH₵ par séance), plafonnaient à 2–7 points de liquidité |
| Seuils de la conclusion « Trading » en ₦ (100 M₦) | 13 titres sur 39 « défavorables » par construction |
| Cours reporté les jours sans échange (57 % des lignes `volume = 0`) | Volatilité et repli sous-estimés : un titre jamais échangé (AGA, ALW, PBC, CMLT : 0 séance sur 60) obtenait un pilier risque de 59/100 et une note « bonne » (AGA 45, ALW 53, CMLT 74 « élevée ») |
| Le cache compact des séries (`chart_series`) n'écrit pas les volumes à 0 | Écran de tri et détail de ligne ne voyaient plus les séances sans échange : liquidité différente de la fiche |

## Règles ajoutées (`lib/markets/liquidity-calibration.ts`, une seule source)

Part de séances avec échange = séances à volume > 0 sur les 60 dernières (au moins 20 volumes connus, sinon **inconnue**, jamais déduite).

| | NGX (inchangée) | GSE |
|---|---|---|
| Courbe de liquidité de la note (valeur moyenne échangée par séance → points) | 1 M₦ → 5 … 2 Md₦ → 100 | 1 000 GH₵ → 5, 10 000 → 25, 50 000 → 50, 200 000 → 70, 1 M → 88, 5 M → 100 |
| Seuils « liquide » / « peu liquide » (conclusion Trading, analyse fondamentale) | 100 M₦ / 10 M₦ | 100 000 GH₵ / 10 000 GH₵ |
| Part de séances « active » | 80 % | 80 % |
| **< 50 % de séances avec échange** (≈ 10 titres sur 39) | rien | **Signal technique neutralisé** (Conserver, confiance faible, déclencheur effacé). **Note** : tendance écartée, pilier risque réduit à la liquidité (drawdown et volatilité d'un cours reporté ne mesurent rien), confiance faible. Sans comptes : N/D, jamais 0 |
| **50–80 %** (≈ 5 titres) | rien | Confiance du signal et de la note plafonnée à « moyenne », pas de signal fort |
| Conclusion « Trading » | inchangée | Jamais « favorable » si la liquidité est négative |

Autres corrections : volume absent du cache compact lu comme « sans échange » à la GSE (`restoreNoTradeVolumes`), dans la fiche,
l'écran de tri, le détail de ligne et l'onglet graphique ; `LIQUIDITY_BANDS.GSE` (analyse fondamentale) lit le même calibrage ;
cache d'analyse technique indexé aussi sur le garde-fou.

Parité déjà en place (vérifiée, non modifiée) : score /100 à 6 piliers et 4 politiques, signal (sans règle « trop tard »),
indicateurs techniques et niveaux, scénarios, projection, comparaison, valorisation de Graham avec repli « indisponible » par
société (18 titres sur 39 sans comptes ou sans BPA exploitable), échelle vert → rouge commune note / signal / confiance.

## Distribution sur données réelles (avant publication)

Audit hors ligne `npm run gse:analysis-audit -- <export.json>` : rejoue le moteur sur 39 titres (séance du 15/12/2026,
base de production lue en lecture seule, aucune écriture).

| | Avant | Après |
|---|---|---|
| Signal technique | Conserver 31 · Alléger 7 · Acheter 1 | Conserver 31 · Alléger 7 · Acheter 1 |
| Confiance du signal | Faible 17 · Moyenne 6 · Élevée 16 | Faible 17 · Moyenne 7 · Élevée 15 |
| Tranche de la note | N/D 2 · Faible 5 · Mitigée 10 · Bonne 17 · Élevée 5 | N/D 7 · Faible 6 · Mitigée 8 · Bonne 11 · Élevée 7 |
| Confiance de la note | Faible 11 · Moyenne 9 · Élevée 19 | Faible 16 · Moyenne 7 · Élevée 16 |
| Conclusion Trading | Favorable 3 · Mitigée 23 · Défavorable 13 | Favorable 8 · Mitigée 29 · Défavorable 2 |
| Valorisation Graham | indisponible 18 · moyenne 9 · élevée 12 | idem (non modifiée) |

Le signal ne bouge presque pas : le détecteur d'illiquidité existant (séances sans écart) écartait déjà la plupart des titres
inactifs ; le garde-fou rend la règle explicite, mesurable (« x % des 60 dernières séances ») et indépendante du hasard des écarts.
Les notes des 10 titres quasi inactifs deviennent N/D (graphique seul), ou reposent sur les seuls fondamentaux avec confiance faible.
Les notes des titres liquides montent de 1 à 12 points (la liquidité n'est plus plafonnée par une échelle en nairas).

## Ce qui reste (hors périmètre 4.1)

- Portefeuille, alertes, BourseBot, export Excel : phase 5.
- Seuils à revoir avec le recul (3 à 6 mois de signaux publiés) ; la part de séances est lue sur 60 séances.
- Listes d'opportunités de la page d'accueil (BRVM seulement aujourd'hui).
