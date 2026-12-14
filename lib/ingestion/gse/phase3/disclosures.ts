// GSE (phase 3.1) — publications officielles de gse.com.gh : états financiers et communiqués.
//
// Source : sitemaps WordPress `financial-statement-sitemap*.xml` et `pressrelease-sitemap*.xml`
// (robots.txt : `Allow: /`, délai de politesse 2 s). Chaque entrée est une page qui porte la
// date de publication (`datePublished` JSON-LD), la catégorie société (`category-<code>`) et
// le(s) PDF joint(s) (visionneuse pdf.js `viewer.php?file=…`). On stocke des LIENS, jamais les PDF.
//
// Attribution d'une publication à un titre : catégorie de la page d'abord, puis le slug
// (« pr-144-gcb-bank-plc-final-dividend… »). Un slug ambigu (deux sociétés) reste non attribué.

export interface GseSitemapEntry {
  url: string;
  lastmod: string | null;
}

/** Entrées `<url><loc><![CDATA[…]]></loc><lastmod>…</lastmod></url>` d'un sitemap All in One SEO. */
export function parseGseSitemap(xml: string): GseSitemapEntry[] {
  const out: GseSitemapEntry[] = [];
  for (const block of xml.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
    const loc = /<loc>\s*(?:<!\[CDATA\[)?\s*([^\]<\s]+)\s*(?:\]\]>)?\s*<\/loc>/.exec(block)?.[1];
    if (!loc) continue;
    const lastmod = /<lastmod>\s*(?:<!\[CDATA\[)?\s*([^\]<\s]+)/.exec(block)?.[1] ?? null;
    out.push({ url: loc, lastmod });
  }
  return out;
}

export function slugOf(url: string): string {
  const parts = url.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/");
  return (parts[parts.length - 1] ?? "").toLowerCase();
}

/** Slug sans préfixe de numéro de communiqué (« pr-144- », « pr-no-103-2026- », « pr-240-2013- »). */
export function strippedSlug(slug: string): string {
  return slug.replace(/^pr-(?:no-)?\d+-(?:\d{4}-)?/, "").replace(/^\d{4}(?=[a-z])/, "");
}

export type GseDisclosureKind =
  | "ANNUAL_FS"
  | "INTERIM_FS"
  | "DIVIDEND"
  | "AGM"
  | "CLOSURE"
  | "CORPORATE_ACTION"
  | "OTHER";

const INTERIM_RE =
  /un-?audited|interim|quarter|half-?year|first-half|nine-months?|six-months?|three-months?|q[1-4]\b|-q[1-4]-|month-period|months-ended|period-ended|trading-update|first-quarter|third-quarter|second-quarter/;
const NOT_STATEMENT_RE = /extension|delay|postpon|late-|non-submission|suspension|notice-of-|closure-of-register|dividend/;

/** Nature d'une publication d'après son slug (et la famille de sitemap). */
export function gseDisclosureKind(slug: string, family: "financial-statement" | "pressrelease"): GseDisclosureKind {
  const s = strippedSlug(slug);
  if (/dividend/.test(s) && !/policy/.test(s)) return "DIVIDEND";
  if (/closure-of-register/.test(s)) return "CLOSURE";
  if (/annual-general-meeting|\bagm\b|-agm-|notice-of-agm/.test(s)) return "AGM";
  if (/bonus|share-split|stock-split|consolidation-of-shares|rights-issue|renounceable|capitali[sz]ation-issue/.test(s)) return "CORPORATE_ACTION";
  const isStatement =
    /financial-statements?|annual-report|results?|accounts|financials/.test(s) && !NOT_STATEMENT_RE.test(s);
  if (isStatement || family === "financial-statement") {
    if (NOT_STATEMENT_RE.test(s)) return "OTHER";
    // « Summary financial statements prepared from the audited… », « annual report » : comptes annuels.
    const annual =
      /annual-report|year-ended|year-ending|full-year|for-the-year|audited-(?:financial|results|condensed)|financial-statements-(?:for-)?20\d\d$|20\d\d-annual|reports?-and-(?:consolidated-)?(?:separate-)?financial-statements|(?:31-december|december-31)-20\d\d$/.test(s) &&
      !INTERIM_RE.test(s.replace(/audited-financial/, "audited-fs"));
    if (annual) return "ANNUAL_FS";
    if (INTERIM_RE.test(s)) return "INTERIM_FS";
    return family === "financial-statement" ? "INTERIM_FS" : "OTHER";
  }
  return "OTHER";
}

/**
 * Motifs de slug par titre GSE (catégorie de page absente ou générique). Les noms anciens
 * (HFC → Republic Bank, Scancom → MTN Ghana, Ayrton → Dannex Ayrton Starwin) sont inclus.
 */
export const GSE_DISCLOSURE_PATTERNS: Readonly<Record<string, readonly RegExp[]>> = {
  AADS: [/^aads\b/, /anglogold-ashanti-deposit[ao]ry/, /deposit[ao]ry-shares/],
  ACCESS: [/^access\b/, /access-bank/],
  ADB: [/^adb\b/, /agricultural-development-bank/],
  AGA: [/^aga\b/, /^agadealing/, /anglogol[dg]/],
  ALLGH: [/^allgh\b/, /atlantic-lithium/],
  ALW: [/^alw\b/, /aluworks/],
  ASG: [/^asg\b/, /asante-gold/],
  BOPP: [/^bopp\b/, /benso/],
  CAL: [/^cal\b/, /calbank/],
  CLYD: [/^clyd\b/, /clyd?e?d?stone/],
  CMLT: [/^cmlt\b/, /camelot/],
  CPC: [/^cpc\b/, /cocoa-processing/],
  DASPHARMA: [/^daspharma\b/, /dannex/, /^ayrtn\b/, /ayrton/],
  DIGICUT: [/digicut/],
  EGH: [/^egh\b/, /^ebg\b/, /ecobank-ghana/],
  EGL: [/^egl\b/, /enterprise-group/],
  ETI: [/^eti\b/, /ecobank-transnational/],
  FAB: [/^fab\b/, /^fabl\b/, /first-atlantic-bank/, /^afb\b/],
  FML: [/^fml\b/, /fan-?milk/],
  GCB: [/^gcb\b/, /ghana-commercial-bank/],
  GGBL: [/^ggbl?\b/, /guinness-ghana/],
  GLD: [/^gld\b/, /newgold/],
  GOIL: [/^goil\b/, /ghana-oil-company/],
  HORDS: [/^hords\b/],
  IIL: [/^iil\b/, /^ill\b/, /intravenous-infusions/],
  KASA: [/^kasa\b/, /kasapreko/],
  MAC: [/^mac\b/, /mega-african-capital/],
  MMH: [/^mmh\b/, /meridian-marshalls/],
  MTNGH: [/^mtngh\b/, /^mtn\b/, /^scancom\b/, /mtn-ghana/],
  PBC: [/^pbc\b/, /produce-buying/],
  RBGH: [/^rbgh?\b/, /^rbgl\b/, /^hfc\b/, /republic-bank/],
  SAMBA: [/^samba\b/],
  SCBPREF: [/(?:scb|standard-chartered)[a-z0-9-]*preference-share/],
  SCB: [/^scb\b/, /standard-chartered-bank/],
  SIC: [/^sic\b/],
  SOGEGH: [/^sogegh\b/, /societe-generale?-ghana/, /^sg-ghana\b/],
  SWL: [/^swl\b/, /sam-?wood/],
  TBL: [/^tbl\b/, /^tblthe\b/, /trust-bank-limited-the-gambia/, /trust-bank-plc/],
  TLW: [/^tlw\b/, /tullow/],
  TOTAL: [/^total\b/, /^totalenergies\b/, /totalenergies-marketing-ghana/],
  UNIL: [/^unil\b/, /unilever/],
  ZEN: [/^zen\b/, /zen-petroleum/],
};

/** Catégories WordPress (≠ ticker) → ticker interne. */
export const GSE_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  "access-bank-ghana": "ACCESS",
  "kasapreko-plc": "KASA",
  "first-atlantic-bank-plc": "FAB",
  "atlantic-lithium-limited": "ALLGH",
  "scb-pref": "SCBPREF",
};

/**
 * Ticker GSE d'une publication. `category` = classe `category-<x>` de la page (prioritaire si connue).
 * Retourne null si aucune société (ou plusieurs) ne correspond.
 */
export function attributeGseTicker(slug: string, known: ReadonlySet<string>, category?: string | null): string | null {
  if (category) {
    const c = category.toLowerCase();
    const viaAlias = GSE_CATEGORY_ALIASES[c];
    if (viaAlias && known.has(viaAlias)) return viaAlias;
    const asTicker = c.replace(/-/g, "").toUpperCase();
    if (known.has(asTicker)) return asTicker;
  }
  const s = strippedSlug(slug);
  // 1) motifs ancrés en tête du slug (« gcb-bank-plc-… ») : la société émettrice.
  const lead: string[] = [];
  const anywhere: string[] = [];
  for (const [ticker, patterns] of Object.entries(GSE_DISCLOSURE_PATTERNS)) {
    if (!known.has(ticker)) continue;
    for (const p of patterns) {
      const m = p.exec(s);
      if (!m) continue;
      if (m.index === 0) lead.push(ticker);
      else anywhere.push(ticker);
      break;
    }
  }
  const uniq = (xs: string[]) => [...new Set(xs)];
  const fix = (xs: string[]) => (xs.includes("SCBPREF") ? xs.filter((t) => t !== "SCB") : xs);
  // « scb-…-preference-shares » : la préférentielle l'emporte sur l'ordinaire, même citée plus loin.
  if (anywhere.includes("SCBPREF") && lead.every((t) => t === "SCB")) return "SCBPREF";
  const l = fix(uniq(lead));
  if (l.length === 1) return l[0];
  if (l.length > 1) return null;
  const a = fix(uniq(anywhere));
  return a.length === 1 ? a[0] : null;
}

export interface GseDisclosurePage {
  title: string | null;
  publishedAt: string | null;
  category: string | null;
  pdfUrls: string[];
  /** Texte du corps de la page (anciens avis publiés en HTML, sans PDF) ; null si absent. */
  bodyText: string | null;
}

const NAMED: Record<string, string> = { cent: "¢", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };

function decodeAll(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m);
}

/** Texte du bloc `content-inner` de la page (paragraphes séparés par des sauts de ligne). */
export function gseDisclosureBodyText(html: string): string | null {
  const start = /<div[^>]*class="[^"]*\bcontent-inner\b[^"]*"[^>]*>/i.exec(html);
  if (!start) return null;
  const rest = html.slice(start.index + start[0].length);
  const end = rest.search(/<\/div><!--\/post-content-->|<\/article>/i);
  const inner = end >= 0 ? rest.slice(0, end) : rest;
  const text = decodeAll(
    inner
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  return text.length > 0 ? text : null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#0?38;|&amp;/g, "&")
    .replace(/&#8211;|&ndash;/g, "–")
    .replace(/&#8217;|&rsquo;/g, "’")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'");
}

/** Lit une page de publication gse.com.gh (titre, date, catégorie, PDF). */
export function parseGseDisclosurePage(html: string): GseDisclosurePage {
  const rawTitle =
    /<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([^<]*)</i.exec(html)?.[1] ?? /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? null;
  const title = rawTitle ? decodeEntities(rawTitle).replace(/\s*[-–]\s*Ghana Stock Exchange\s*$/i, "").trim() || null : null;
  const published =
    /"datePublished"\s*:\s*"([^"]+)"/.exec(html)?.[1] ??
    /property="article:published_time"\s+content="([^"]+)"/.exec(html)?.[1] ??
    null;
  const publishedAt = published && /^\d{4}-\d{2}-\d{2}/.test(published) ? published.slice(0, 10) : null;
  const article = /class="[^"]*\bpost-\d+\s+(?:financial-statement|pressrelease)\b[^"]*"/.exec(html)?.[0] ?? "";
  const category = /\bcategory-([a-z0-9-]+)/.exec(article)?.[1] ?? null;
  const pdfUrls: string[] = [];
  const seen = new Set<string>();
  const re = /(?:file=|href=")(https:\/\/(?:www\.)?gse\.com\.gh\/wp-content\/uploads\/[^"&#\s]+?\.pdf)/gi;
  for (const m of html.matchAll(re)) {
    const u = m[1];
    if (!seen.has(u)) {
      seen.add(u);
      pdfUrls.push(u);
    }
  }
  return { title, publishedAt, category, pdfUrls, bodyText: gseDisclosureBodyText(html) };
}

/** Titre lisible depuis le slug (repli quand la page n'a pas été relue). */
export function titleFromSlug(slug: string): string {
  return slug
    .replace(/_/g, "")
    .split("-")
    .filter(Boolean)
    .join(" ")
    .toUpperCase();
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/**
 * Exercice / période d'une publication : « …year-ended-31-december-2025 » → { year: 2025, month: 12 }.
 * Retourne la DERNIÈRE année citée (« three and nine months ended september 30 2026 and october 31 2025 » → 2026 en premier).
 */
export function periodFromText(text: string): { year: number; month: number | null } | null {
  const s = text.toLowerCase().replace(/[_-]+/g, " ");
  const ended = /(?:ended|ending|end)\s+(?:the\s+)?(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([a-z]+)?\s*(?:(\d{1,2})(?:st|nd|rd|th)?\s*)?,?\s*(20\d\d|19\d\d)/.exec(s);
  if (ended) {
    const month = ended[2] ? MONTHS.findIndex((m) => m.startsWith(ended[2].slice(0, 3))) + 1 : 0;
    return { year: Number(ended[4]), month: month > 0 ? month : null };
  }
  const years = [...s.matchAll(/\b(20\d\d|19\d\d)\b/g)].map((m) => Number(m[1]));
  if (years.length === 0) return null;
  return { year: Math.max(...years), month: null };
}

/** Libellé de période court pour `company_documents.period_label`. */
export function periodLabel(kind: GseDisclosureKind, text: string): string | null {
  const p = periodFromText(text);
  if (!p) return null;
  if (kind === "ANNUAL_FS") return String(p.year);
  const s = text.toLowerCase();
  if (/first[\s-]quarter|three[\s-]months|\bq1\b|march/.test(s)) return `T1 ${p.year}`;
  if (/half[\s-]?year|six[\s-]months|first[\s-]half|\bq2\b|june/.test(s)) return `S1 ${p.year}`;
  if (/third[\s-]quarter|nine[\s-]months|\bq3\b|september/.test(s)) return `T3 ${p.year}`;
  return String(p.year);
}
