import type { DeepStringTree } from "../../../translate";
import type { gse as frGse } from "../fr/gse";

// GSE-specific copy (Ghana Stock Exchange). Same paths as `ngx.*`.

export const gse = {
  market: {
    metaTitle: "GSE market — Ghana Stock Exchange — OuestBourse",
    metaDescription:
      "GSE prices in cedis, an indicative CFA franc conversion, indices and the full share list. Official Ghana Stock Exchange data.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "GSE",
    lead: "Official prices in cedis (GH₵). The CFA franc figure is indicative: the CFA franc is pegged at 655.957 per euro, and the euro/cedi rate comes from open.er-api.com. A thin market: many shares do not trade every session (\"No trade\" tag).",
    kpiAsi: "GSE Composite",
    emptyTitle: "No GSE share in the database",
    emptyBody: "The list appears after the official ingest (GSE daily prices). No price is invented.",
    searchAria: "Filter GSE shares",
    boardSubtitle:
      "Key data and analysis — click a row to expand the detail. The preview follows the price (adjusted for corporate actions) over the chosen period; short periods show N/A when daily history is insufficient. Price and market cap in cedis (GH₵); the FCFA price is indicative.",
    currencyLabel: "GHS (cedi GH₵)",
    attribution:
      "EUR→GHS rate: open.er-api.com. Indicative CFA = GH₵ price × 655.957 / rate. This is not an official FX fixing.",
    detail: {
      pillarsTitle: "GSE score by pillar",
      perfSinceTitle: "GSE history in the database starts in {year}: under 10 years, so the 10-year perf. is N/A.",
    },
  },
  listed: {
    metaTitle: "GSE listed companies — OuestBourse",
    metaDescription:
      "Directory of companies listed on the Ghana Stock Exchange, grouped by category: logo, ticker, latest price in cedis (GH₵), day change and market cap. New listings appear automatically.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "GSE listed companies",
    lead: "Every company listed on the GSE (Main Market and the GAX alternative market), grouped by sector category. A new listing appears here automatically. Prices and market cap in cedis (GH₵). ETFs are shown with the indices.",
    back: "GSE market",
    emptyTitle: "No GSE company in the database",
    emptyBody: "The list will appear as soon as GSE companies are in the database. No issuer is made up.",
    note: "Official prices in cedis (GH₵), session of {date}. Market cap = price × issued shares, in billions of GH₵, when known; otherwise N/D. New companies appear as soon as they are in the database.",
    categoriesBlurb: {
      banking: "Commercial banks and bank holding companies listed on the GSE.",
      "construction-real-estate": "Construction, property development and real-estate funds.",
    },
  },
  screener: {
    metaTitle: "GSE screener — OuestBourse",
    metaDescription:
      "Scores out of 100 for Ghana Stock Exchange companies, by investment policy: growth, income, trading, max growth.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "GSE screener",
    lead: "Scores out of 100 for GSE-listed companies, computed from published accounts and the share price. {fund} of {total} companies have usable fundamentals; the others only get a chart score (or none), clearly flagged.",
    back: "GSE market",
    link: "GSE screener",
    emptyTitle: "No GSE stock to score",
    emptyBody: "The screener will appear as soon as GSE companies are in the database. No score is made up.",
  },
  dividends: {
    metaTitle: "GSE dividends — OuestBourse",
    metaDescription:
      "Per-share dividends of Ghana Stock Exchange companies, in cedis (GH₵): amount per fiscal year, yield on the latest price, dates when published.",
    kicker: "Ghana · Ghana Stock Exchange",
    title: "GSE dividends",
    lead: "Per-share dividends of GSE-listed companies, in cedis (GH₵), by fiscal year. Yield divides the dividend by the latest official price; an unpublished ex-dividend or payment date shows N/D.",
    back: "GSE market",
    link: "GSE dividends",
    linkHint: "Per-share amount in GH₵, yield and dates",
    emptyTitle: "No GSE dividend in the database",
    emptyBody: "The list will appear as soon as GSE dividends are in the database. No amount is made up.",
    note: "Per-share amounts in cedis (GH₵), as published by GSE issuers and adjusted for share splits. Yield = dividend ÷ latest official price ({date}): for an older fiscal year it shows today's yield on that dividend, not the yield at the time. Dates only appear when they are published.",
  },
  company: {
    metaTitle: "{name} ({ticker}) — GSE share — OuestBourse",
    metaDescription: "Price, change and history for {name} on the Ghana Stock Exchange. Prices in cedis, indicative CFA franc.",
    back: "All GSE shares",
    indicativeMissing: "Euro/cedi rate unavailable — indicative CFA shows as N/D.",
  },
  indices: {
    metaTitle: "GSE indices — OuestBourse",
    metaDescription: "GSE Composite (GSE-CI) and the financial stocks index (GSE-FSI). Official levels, no invented figures.",
    kicker: "GSE · Ghana",
    title: "GSE indices",
    lead: "Official levels published by the GSE (Composite, financial stocks). Listed ETFs are shown at index level.",
    emptyTitle: "No GSE index in the database",
    back: "GSE market",
    detailBack: "All GSE indices",
  },
  sheet: {
    usdAccounts: {
      lead: "This company reports in US dollars: amounts below are in US$ bn, as published. P/E, P/B, EPS and the equity used for multiples are converted to cedis at the Bank of Ghana reference rate of GH₵{rate} / US$ ({date}).",
      leadNoRate:
        "This company reports in US dollars: amounts below are in US$ bn, as published. No Bank of Ghana rate is stored, so price multiples (P/E, P/B) stay N/A.",
      fxSource: "Bank of Ghana rate",
      tabNote:
        "Accounts reported in US$: in this tab, each fiscal year is converted to cedis at the reference rate at that year’s close; PER and PBR use the current rate of GH₵{rate} / US$ ({date}) so they compare with the share price.",
    },
    unitBn: "GH₵ bn",
    unitMn: "GH₵ m",
    unitPerShare: "GH₵ / share",
    performance: {
      lead: "Revenue, operating income and net income, in billions of cedis (GH₵), for the published financial years.",
      eps: "EPS (GH₵)",
      chartAlt: "Bar chart of revenue, operating income and net income per financial year, in billions of cedis.",
    },
    dividends: {
      lead: "Dividend per share (DPS) in cedis, per financial year.",
      dps: "DPS (GH₵)",
    },
    chartAnalysis: {
      lead: "Technical reading of the cedi price, computed on GSE closes with the same functions as the BRVM sheet (indicators, score and signal). An indicator without enough sessions stays N/A, never 0; GSE history in the database is still short for some shares.",
      pillarsTitle: "Chart pillars of the GSE score",
    },
    score: {
      title: "GSE score out of 100",
      lead: "Same scale as the BRVM score, built for the GSE from the sections above: growth, profitability, valuation, dividends and a reading of the chart. A criterion without reliable data is dropped, never counted as zero: the score's coverage and confidence then go down. Liquidity thresholds are provisional (thin market).",
    },
  },
} as const satisfies DeepStringTree<typeof frGse>;
