// Éducation — Bourse du Ghana (GSE) : thème, fiches FR et traductions EN.
// Règles issues des Trading Rules GSE (±10 %, volumes minimaux, T+3) et de la table
// officielle « Daily Shares & ETFs » (clôture = VWAP).

import type { EducationTerm, EducationTheme } from "./catalog";

export const GSE_THEME: EducationTheme = {
  slug: "bourse-du-ghana",
  title: "Bourse du Ghana (GSE)",
  blurb: "Ghana Stock Exchange : séance, cours de clôture VWAP, limite de variation ±10 %, règlement T+3, indices GSE-CI et GSE-FSI, cedi (GH₵).",
  categorySlug: "bases",
};

export const GSE_TERMS: EducationTerm[] = [
  {
    slug: "bourse-du-ghana-gse",
    title: "Bourse du Ghana (GSE)",
    level: "debutant",
    themeSlug: GSE_THEME.slug,
    definition:
      "La Ghana Stock Exchange (GSE), à Accra, est la bourse nationale du Ghana. Les titres y sont cotés en cedis ghanéens (GH₵). La séance se tient du lundi au vendredi (pré-ouverture 09 h 30, séance 10 h 00 – 15 h 00, heure d'Accra = UTC).",
    details: [
      "Sur OuestBourse, la GSE a les mêmes écrans que la BRVM et la NGX : vue d'ensemble, indices, screener, sociétés cotées, dividendes, fiche société, graphes, portefeuille, alertes et BourseBot (menu Marchés → GSE).",
      "Quelques sociétés étrangères ou cotées sur plusieurs places (ETI, TOTAL…) existent aussi à la NGX : une société se repère toujours par sa place ET son symbole.",
    ].join("\n\n"),
    example: "Ouvrez /marches/gse : la vue d'ensemble affiche l'indice GSE-CI, les plus fortes hausses et baisses de la séance, en GH₵.",
    synonyms: ["GSE", "Ghana Stock Exchange", "Bourse d'Accra"],
    resourceUrl: "https://gse.com.gh",
    tip: "Comparez les places en %, en ratios ou en scores, jamais en additionnant des montants de devises différentes.",
    source: "plateforme",
    sortOrder: 1,
    ctaHref: "/marches/gse",
    ctaLabel: "Ouvrir le marché GSE",
    relatedSlugs: ["cours-de-cloture-vwap-gse", "limite-de-variation-gse", "reglement-t3-gse"],
  },
  {
    slug: "cedi-ghaneen-ghs",
    title: "Cedi ghanéen (GH₵) et équivalent FCFA",
    level: "debutant",
    themeSlug: GSE_THEME.slug,
    definition:
      "Les cours de la GSE sont en cedis ghanéens (GHS, symbole GH₵), avec deux décimales. OuestBourse n'additionne jamais des GH₵ avec des FCFA ou des nairas : chaque place garde sa devise.",
    details: [
      "Un équivalent FCFA est affiché à titre purement indicatif : montant en GH₵ × 655,957 ÷ (GH₵ pour 1 euro), avec un taux de change indicatif (open.er-api) mis à jour quotidiennement. Ce n'est pas un taux d'exécution.",
      "Le cedi peut varier fortement face à l'euro : un titre stable en GH₵ peut varier en FCFA. Gardez la devise de cotation en tête pour lire la performance.",
    ].join("\n\n"),
    example: "Dans Portefeuille, les titres GSE apparaissent dans une section « Bourse du Ghana » en GH₵, avec un équivalent FCFA indicatif, séparée de la section BRVM.",
    synonyms: ["GHS", "GH₵", "Cedi"],
    resourceUrl: null,
    tip: "Le risque de change s'ajoute au risque de l'action pour un investisseur dont la monnaie n'est pas le cedi.",
    source: "plateforme",
    sortOrder: 2,
    relatedSlugs: ["bourse-du-ghana-gse"],
  },
  {
    slug: "cours-de-cloture-vwap-gse",
    title: "Cours de clôture VWAP (GSE)",
    level: "intermediaire",
    themeSlug: GSE_THEME.slug,
    definition:
      "À la GSE, le cours de clôture publié est un VWAP : le prix moyen de la séance pondéré par les volumes échangés, et non le dernier prix traité.",
    details: [
      "Conséquence : la clôture d'un titre peu liquide peut être très différente du dernier échange, et d'une séance à l'autre elle bouge peu quand les volumes sont faibles.",
      "Les variations, indicateurs techniques (RSI, moyennes mobiles…) et le score de OuestBourse utilisent ce cours de clôture VWAP. Lisez-les avec les volumes.",
    ].join("\n\n"),
    example: "Si 100 titres s'échangent à 2,00 GH₵ puis 300 titres à 2,20 GH₵, le VWAP est (100×2,00 + 300×2,20) ÷ 400 = 2,15 GH₵ (exemple chiffré fictif).",
    synonyms: ["VWAP", "Volume Weighted Average Price", "Cours moyen pondéré"],
    resourceUrl: null,
    tip: "Un titre sans échange sur la séance reprend en général la clôture précédente : vérifiez le volume avant d'interpréter une variation nulle.",
    source: "plateforme",
    sortOrder: 3,
    relatedSlugs: ["limite-de-variation-gse"],
  },
  {
    slug: "limite-de-variation-gse",
    title: "Limite de variation journalière (GSE)",
    level: "intermediaire",
    themeSlug: GSE_THEME.slug,
    definition:
      "À la GSE, le cours d'un titre ne peut pas varier de plus de ±10 % dans la séance lorsqu'il vaut au moins 0,10 GH₵ ; en dessous de 0,10 GH₵, la variation maximale est de ±0,01 GH₵.",
    details: [
      "Des volumes minimaux sont requis pour faire évoluer le cours : 500 titres (cours ≥ 10 GH₵), 1 000 titres (1 à 10 GH₵) et 2 000 titres (< 1 GH₵). Les transactions négociées de gré à gré sont exemptées.",
      "OuestBourse contrôle les cours ingérés avec cette limite : une variation au-delà est signalée comme anomalie plutôt que publiée telle quelle.",
    ].join("\n\n"),
    example: "Un titre clôturant à 5,00 GH₵ ne peut pas dépasser 5,50 GH₵ ni descendre sous 4,50 GH₵ à la séance suivante (exemple chiffré).",
    synonyms: ["Collar", "Fourchette de cours", "Limite ±10 %"],
    resourceUrl: null,
    tip: "À la BRVM la limite est de ±7,5 % et à la NGX de ±10 % : ne transposez pas une place à l'autre.",
    source: "plateforme",
    sortOrder: 4,
    relatedSlugs: ["cours-de-cloture-vwap-gse"],
  },
  {
    slug: "reglement-t3-gse",
    title: "Règlement-livraison T+3 (GSE)",
    level: "debutant",
    themeSlug: GSE_THEME.slug,
    definition:
      "Une opération sur la GSE se dénoue trois jours ouvrés après la négociation (T+3) : livraison des titres contre paiement (DVP) via le dépositaire central (CSD Ghana).",
    details: "Vous ne pouvez pas disposer du produit d'une vente avant la date de règlement. La NGX se dénoue en T+2 et la BRVM en T+3.",
    example: "Un achat négocié le lundi est réglé le jeudi (hors jours fériés).",
    synonyms: ["T+3", "Règlement-livraison", "DVP", "CSD Ghana"],
    resourceUrl: null,
    tip: "Tenez compte des jours fériés ghanéens, qui allongent le délai.",
    source: "plateforme",
    sortOrder: 5,
    relatedSlugs: ["bourse-du-ghana-gse"],
  },
  {
    slug: "indices-gse-ci-fsi",
    title: "Indices GSE-CI et GSE-FSI",
    level: "debutant",
    themeSlug: GSE_THEME.slug,
    definition:
      "Le GSE Composite Index (GSE-CI) mesure l'ensemble des actions ordinaires cotées ; le GSE Financial Stock Index (GSE-FSI) suit le secteur financier. OuestBourse affiche aussi la capitalisation boursière totale en GH₵.",
    details: "Le GSE-CI est l'indice de référence de la vue d'ensemble GSE. Comme tout indice, il mélange des titres de poids et de liquidité très différents : quelques grandes capitalisations peuvent dominer son évolution.",
    example: "Sur /marches/gse/indices, comparez la courbe du GSE-CI à celle du GSE-FSI pour voir si les banques tirent le marché.",
    synonyms: ["GSE-CI", "GSE-FSI", "GSE Composite Index", "GSE Financial Stock Index"],
    resourceUrl: null,
    tip: "Un indice est un repère de marché, pas un objectif de performance pour votre portefeuille.",
    source: "plateforme",
    sortOrder: 6,
    ctaHref: "/marches/gse/indices",
    ctaLabel: "Voir les indices GSE",
    relatedSlugs: ["bourse-du-ghana-gse"],
  },
];

type Copy = { title: string; definition: string; details?: string; example: string; tip: string | null; synonyms?: string[] };

export const GSE_THEME_EN = {
  title: "Ghana Stock Exchange (GSE)",
  blurb: "Ghana Stock Exchange: trading session, VWAP closing price, ±10% daily limit, T+3 settlement, GSE-CI and GSE-FSI indices, cedi (GH₵).",
};

export const GSE_TERMS_EN: Record<string, Copy> = {
  "bourse-du-ghana-gse": {
    title: "Ghana Stock Exchange (GSE)",
    definition:
      "The Ghana Stock Exchange (GSE), in Accra, is Ghana's national stock exchange. Securities are quoted in Ghanaian cedis (GH₵). Trading runs Monday to Friday (pre-open 09:30, session 10:00–15:00, Accra time = UTC).",
    details: [
      "On OuestBourse the GSE has the same screens as the BRVM and the NGX: overview, indices, screener, listed companies, dividends, company profile, charts, portfolio, alerts and BourseBot (Markets → GSE menu).",
      "Some companies listed on several exchanges (ETI, TOTAL…) also exist on the NGX: a company is always identified by its exchange AND its symbol.",
    ].join("\n\n"),
    example: "Open /marches/gse: the overview shows the GSE-CI index and the session's top gainers and losers, in GH₵.",
    tip: "Compare exchanges in %, ratios or scores — never by adding amounts in different currencies.",
    synonyms: ["GSE", "Ghana Stock Exchange", "Accra exchange"],
  },
  "cedi-ghaneen-ghs": {
    title: "Ghanaian cedi (GH₵) and FCFA equivalent",
    definition:
      "GSE prices are in Ghanaian cedis (GHS, symbol GH₵), with two decimals. OuestBourse never adds GH₵ to FCFA or naira: each exchange keeps its own currency.",
    details: [
      "An FCFA equivalent is shown for information only: amount in GH₵ × 655.957 ÷ (GH₵ per 1 euro), using an indicative exchange rate (open.er-api) refreshed daily. It is not an execution rate.",
      "The cedi can move sharply against the euro: a share flat in GH₵ can move in FCFA. Keep the quotation currency in mind when reading performance.",
    ].join("\n\n"),
    example: "In Portfolio, GSE holdings appear in a “Ghana Stock Exchange” section in GH₵, with an indicative FCFA equivalent, separate from the BRVM section.",
    tip: "Currency risk adds to share risk for an investor whose home currency is not the cedi.",
    synonyms: ["GHS", "GH₵", "Cedi"],
  },
  "cours-de-cloture-vwap-gse": {
    title: "VWAP closing price (GSE)",
    definition:
      "On the GSE the published closing price is a VWAP: the session's average price weighted by traded volume, not the last traded price.",
    details: [
      "As a result, the close of an illiquid stock can differ a lot from its last trade, and barely moves from one session to the next when volumes are thin.",
      "Changes, technical indicators (RSI, moving averages…) and the OuestBourse score use this VWAP close. Read them alongside volumes.",
    ].join("\n\n"),
    example: "If 100 shares trade at 2.00 GH₵ then 300 at 2.20 GH₵, the VWAP is (100×2.00 + 300×2.20) ÷ 400 = 2.15 GH₵ (made-up figures).",
    tip: "A stock with no trade in the session usually carries its previous close: check volume before reading a zero change.",
    synonyms: ["VWAP", "Volume Weighted Average Price"],
  },
  "limite-de-variation-gse": {
    title: "Daily price limit (GSE)",
    definition:
      "On the GSE a share cannot move more than ±10% in a session when it is priced at 0.10 GH₵ or more; below 0.10 GH₵ the maximum move is ±0.01 GH₵.",
    details: [
      "Minimum volumes are required to move the price: 500 shares (price ≥ 10 GH₵), 1,000 shares (1 to 10 GH₵) and 2,000 shares (< 1 GH₵). Negotiated (over-the-counter) deals are exempt.",
      "OuestBourse checks ingested prices against this limit: a larger move is flagged as an anomaly rather than published as is.",
    ].join("\n\n"),
    example: "A share closing at 5.00 GH₵ cannot exceed 5.50 GH₵ or fall below 4.50 GH₵ in the next session (worked example).",
    tip: "The BRVM limit is ±7.5% and the NGX limit ±10%: do not carry one exchange's rule over to another.",
    synonyms: ["Collar", "Price band", "±10% limit"],
  },
  "reglement-t3-gse": {
    title: "T+3 settlement (GSE)",
    definition:
      "A trade on the GSE settles three business days after execution (T+3): delivery of securities against payment (DVP) through the central depository (CSD Ghana).",
    details: "You cannot use the proceeds of a sale before the settlement date. The NGX settles in T+2 and the BRVM in T+3.",
    example: "A trade executed on Monday settles on Thursday (excluding public holidays).",
    tip: "Ghanaian public holidays lengthen the delay.",
    synonyms: ["T+3", "Settlement", "DVP", "CSD Ghana"],
  },
  "indices-gse-ci-fsi": {
    title: "GSE-CI and GSE-FSI indices",
    definition:
      "The GSE Composite Index (GSE-CI) measures all listed ordinary shares; the GSE Financial Stock Index (GSE-FSI) tracks the financial sector. OuestBourse also shows total market capitalisation in GH₵.",
    details: "The GSE-CI is the benchmark index of the GSE overview. Like any index, it blends securities of very different weights and liquidity: a few large caps can dominate its moves.",
    example: "On /marches/gse/indices, compare the GSE-CI curve with the GSE-FSI to see whether banks are driving the market.",
    tip: "An index is a market benchmark, not a performance target for your portfolio.",
    synonyms: ["GSE-CI", "GSE-FSI", "GSE Composite Index", "GSE Financial Stock Index"],
  },
};
