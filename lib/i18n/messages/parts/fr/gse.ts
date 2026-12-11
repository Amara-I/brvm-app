// Textes propres à la GSE (Ghana Stock Exchange). Mêmes chemins que `ngx.*` :
// une clé présente ici remplace la clé NGX sur les pages GSE (lib/markets/secondary-market.ts).
// Une clé absente garde le texte commun (sans mention d'une place).

export const gse = {
  market: {
    metaTitle: "GSE — Ghana Stock Exchange — OuestBourse",
    metaDescription:
      "Cours GSE en cédis, conversion FCFA indicative, indices et liste des actions. Données officielles Ghana Stock Exchange.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "GSE",
    lead: "Cours officiels en cédis (GH₵). La conversion en FCFA est indicative : le franc CFA est arrimé à 655,957 pour 1 euro, et le taux euro/cédi vient d'open.er-api.com. Marché étroit : beaucoup de titres n'échangent pas à chaque séance (pastille « Sans échange »).",
    kpiAsi: "GSE Composite",
    emptyTitle: "Aucune action GSE en base",
    emptyBody: "La liste s'affichera après l'ingestion officielle (cours quotidiens de la GSE). Aucun cours n'est inventé.",
    searchAria: "Filtrer les actions GSE",
    boardSubtitle:
      "Données clés et éléments d'analyse — cliquez une ligne pour déplier le détail. L'aperçu suit le cours (ajusté des opérations sur titres) sur la période choisie ; les périodes courtes affichent N/D si l'historique journalier est insuffisant. Cours et capitalisation en cédis (GH₵) ; le cours FCFA est indicatif.",
    currencyLabel: "GHS (cédi GH₵)",
    attribution:
      "Taux EUR→GHS : open.er-api.com. FCFA indicatif = cours GH₵ × 655,957 / taux. Ce n'est pas un cours de change officiel.",
    detail: {
      pillarsTitle: "Note GSE par pilier",
      perfSinceTitle: "Historique GSE en base depuis {year} : moins de 10 ans, la perf. 10 ans est N/D.",
    },
  },
  listed: {
    metaTitle: "Sociétés cotées GSE — OuestBourse",
    metaDescription:
      "Annuaire des sociétés cotées à la Ghana Stock Exchange, regroupées par catégorie : logo, ticker, dernier cours en cédis (GH₵), variation du jour et capitalisation. Les nouvelles introductions apparaissent automatiquement.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "Sociétés cotées GSE",
    lead: "Toutes les sociétés cotées à la GSE (marché principal et marché alternatif GAX), regroupées par catégorie sectorielle. Une nouvelle introduction apparaît ici automatiquement. Cours et capitalisation en cédis (GH₵). Les ETF sont affichés avec les indices.",
    back: "Marché GSE",
    emptyTitle: "Aucune société GSE en base",
    emptyBody: "La liste s'affichera dès que des sociétés GSE seront en base. Aucun émetteur n'est inventé.",
    note: "Cours officiels en cédis (GH₵), séance du {date}. La capitalisation = cours × titres émis, en milliards de GH₵, lorsqu'ils sont connus ; sinon N/D. Les nouvelles sociétés apparaissent dès qu'elles sont en base.",
    categoriesBlurb: {
      banking: "Banques commerciales et holdings bancaires cotées à la GSE.",
      "construction-real-estate": "Construction, promotion immobilière et fonds immobiliers.",
    },
  },
  screener: {
    metaTitle: "Screener GSE — OuestBourse",
    metaDescription:
      "Notes sur 100 des sociétés de la Ghana Stock Exchange, par politique d'investissement : croissance, rente, trading, croissance max.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "Screener GSE",
    lead: "Notes sur 100 des sociétés cotées à la GSE, calculées sur les comptes publiés et le cours. {fund} sociétés sur {total} ont des fondamentaux exploitables ; les autres n'ont qu'une note de graphique (ou pas de note), clairement indiquée.",
    back: "Marché GSE",
    link: "Screener GSE",
    emptyTitle: "Aucune action GSE à noter",
    emptyBody: "Le screener s'affichera dès que des sociétés GSE seront en base. Aucune note n'est inventée.",
  },
  dividends: {
    metaTitle: "Dividendes GSE — OuestBourse",
    metaDescription:
      "Dividendes par action des sociétés de la Ghana Stock Exchange, en cédis (GH₵) : montant par exercice, rendement sur le dernier cours, dates quand elles sont publiées.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "Dividendes GSE",
    lead: "Dividendes par action des sociétés cotées à la GSE, en cédis (GH₵), par exercice. Le rendement rapporte le dividende au dernier cours officiel ; une date de détachement ou de paiement non publiée s'affiche N/D.",
    back: "Marché GSE",
    link: "Dividendes GSE",
    linkHint: "Montant par action en GH₵, rendement et dates",
    emptyTitle: "Aucun dividende GSE en base",
    emptyBody: "La liste s'affichera dès que des dividendes GSE seront en base. Aucun montant n'est inventé.",
    note: "Montants par action en cédis (GH₵), tels que publiés par les émetteurs de la GSE et ajustés des fractionnements. Rendement = dividende ÷ dernier cours officiel ({date}) : pour un exercice ancien, il décrit le rendement d'aujourd'hui sur ce dividende, pas celui de l'époque. Les dates ne sont affichées que lorsqu'elles sont publiées.",
  },
  company: {
    metaTitle: "{name} ({ticker}) — GSE — OuestBourse",
    metaDescription:
      "Cours, variation et historique de {name} sur la Ghana Stock Exchange. Prix en cédis, FCFA indicatif.",
    back: "Toutes les actions GSE",
    indicativeMissing: "Taux euro/cédi indisponible — FCFA indicatif N/D.",
  },
  indices: {
    metaTitle: "Indices GSE — OuestBourse",
    metaDescription: "GSE Composite (GSE-CI) et indice des valeurs financières (GSE-FSI). Niveaux officiels, sans chiffre inventé.",
    kicker: "GSE · Ghana",
    title: "Indices GSE",
    lead: "Niveaux officiels publiés par la GSE (GSE Composite, valeurs financières). Les ETF cotés sont présentés au niveau des indices.",
    emptyTitle: "Aucun indice GSE en base",
    back: "Marché GSE",
    detailBack: "Tous les indices GSE",
  },
  sheet: {
    usdAccounts: {
      lead: "Cette société publie ses comptes en dollars US : les montants ci-dessous sont en Md US$, tels que publiés. Le PER, le PBR, le BPA et les capitaux propres utilisés pour les multiples sont convertis en cédis au taux de référence de la Banque du Ghana de {rate} GH₵ / US$ ({date}).",
      leadNoRate:
        "Cette société publie ses comptes en dollars US : les montants ci-dessous sont en Md US$, tels que publiés. Aucun taux de la Banque du Ghana n’est enregistré : les multiples rapportés au cours (PER, PBR) restent N/D.",
      fxSource: "Taux Banque du Ghana",
      tabNote:
        "Comptes publiés en US$ : dans cet onglet, chaque exercice est converti en cédis au taux de référence de sa clôture ; le PER et le PBR utilisent le taux du jour, {rate} GH₵ / US$ ({date}), pour rester comparables au cours.",
    },
    unitBn: "Md GH₵",
    unitMn: "M GH₵",
    unitPerShare: "GH₵ / action",
    performance: {
      lead: "Chiffre d'affaires, résultat d'exploitation et résultat net, en milliards de cédis (GH₵), sur les exercices publiés.",
      eps: "BPA (GH₵)",
      chartAlt:
        "Histogramme du chiffre d'affaires, du résultat d'exploitation et du résultat net par exercice, en milliards de cédis.",
    },
    dividends: {
      lead: "Dividende par action (DPS) en cédis, par exercice.",
      dps: "DPS (GH₵)",
    },
    chartAnalysis: {
      lead: "Lecture technique du cours en cédis, calculée sur les clôtures GSE avec les mêmes fonctions que la fiche BRVM (indicateurs, score et signal). Un indicateur sans assez de séances reste N/D, jamais 0 ; l'historique GSE en base est encore court pour certains titres.",
      pillarsTitle: "Piliers graphiques de la note GSE",
    },
    score: {
      title: "Note GSE sur 100",
      lead: "Même échelle que la note BRVM, calculée pour la GSE à partir des sections ci-dessus : croissance, rentabilité, valorisation, dividendes et lecture du graphique. Un critère sans donnée fiable est écarté, jamais compté comme zéro : la couverture et la confiance de la note baissent alors. Seuils de liquidité provisoires (marché étroit).",
    },
  },
};
