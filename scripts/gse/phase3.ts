// GSE (phase 3) — documents, dividendes, événements, actualités et fondamentaux depuis gse.com.gh.
// Prépare des fichiers à relire. N'écrit RIEN en base (aucune connexion requise).
//
//   npm run gse:phase3 -- --stage=/chemin --step=discover     # sitemaps → disclosures.json
//   npm run gse:phase3 -- --stage=/chemin --step=pages        # pages des publications utiles (2 s entre requêtes)
//   npm run gse:phase3 -- --stage=/chemin --step=notices      # PDF des avis de dividende → notices.json
//   npm run gse:phase3 -- --stage=/chemin --step=statements   # PDF des comptes annuels (≥ --from-year) → texte
//   npm run gse:phase3 -- --stage=/chemin --step=extract      # extracteur NGX sur les comptes → extracted/<T>.json (candidats)
//   npm run gse:phase3 -- --stage=/chemin --step=emit         # SQL (apply/rollback/verify) + summary.json
//
// Options : --tickers-file=gse-tickers.json (référentiel), --from-year=2019, --news-from=2025-01-01.
// Fondamentaux : seul `fundamentals.reviewed.json` (revue humaine des candidats, source et page par valeur) est
// chargé. Les N/D restent N/D, jamais 0.
//
// Politesse : robots.txt `Allow: /`, une requête à la fois, 2 s entre requêtes, User-Agent identifié.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  attributeGseTicker,
  gseDisclosureKind,
  parseGseDisclosurePage,
  parseGseSitemap,
  periodFromText,
  periodLabel,
  slugOf,
  titleFromSlug,
  type GseDisclosureKind,
} from "../../lib/ingestion/gse/phase3/disclosures";
import { dividendsByFiscalYear, parseGseAgmDate, parseGseDividendNotice, type GseDividendNotice } from "../../lib/ingestion/gse/phase3/dividend-notice";
import { buildFundamentalsRows, type ReviewedFundamentals } from "../../lib/ingestion/gse/phase3/fundamentals";
import { buildPhase3Sql, GSE_PHASE3_BATCH, type DocumentRow, type EventRow, type NewsRow } from "../../lib/ingestion/gse/phase3/sql";
import { extractStatements } from "../../lib/ngx/fundamentals/extract";
import type { NgxCompanyConfig } from "../../lib/ngx/fundamentals/types";

const ORIGIN = "https://gse.com.gh";
const UA = "OuestBourse research (OuestBourse; polite, 2s delay)";
const DELAY_MS = 2000;
const SITEMAPS = [
  ["financial-statement", "financial-statement-sitemap.xml"],
  ["financial-statement", "financial-statement-sitemap2.xml"],
  ["pressrelease", "pressrelease-sitemap.xml"],
  ["pressrelease", "pressrelease-sitemap2.xml"],
  ["pressrelease", "pressrelease-sitemap3.xml"],
  ["pressrelease", "pressrelease-sitemap4.xml"],
  ["pressrelease", "pressrelease-sitemap5.xml"],
] as const;
/** lastmod commun aux pages migrées en 2023 (pas une date de publication). */
const BULK_LASTMOD = /^2023-0(?:5-24|8-15)/;

function arg(name: string): string | undefined {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}
const STAGE = arg("stage") ?? "/workspace/gse-phase3";
const STEP = arg("step") ?? "emit";
const FROM_YEAR = Number(arg("from-year") ?? 2019);
const NEWS_FROM = arg("news-from") ?? "2025-01-01";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const keyOf = (url: string) => createHash("sha1").update(url).digest("hex").slice(0, 16);
const ensure = (dir: string) => (mkdirSync(dir, { recursive: true }), dir);

function tickers(): Set<string> {
  const file = arg("tickers-file") ?? join(STAGE, "gse-tickers.json");
  const list = JSON.parse(readFileSync(file, "utf8")) as string[];
  return new Set(list.map((t) => t.toUpperCase()));
}

/**
 * Téléchargement via curl (le pare-feu du site refuse le client HTTP de Node, pas curl), une requête à la fois,
 * suivi des redirections, 2 s de pause après chaque appel.
 */
async function fetchTo(url: string, file: string): Promise<boolean> {
  if (existsSync(file)) return true;
  try {
    const code = execFileSync("curl", ["-sSL", "--max-time", "120", "-A", UA, "-o", `${file}.part`, "-w", "%{http_code}", url], { encoding: "utf8" }).trim();
    if (code !== "200") {
      console.warn(`  ${code} ${url}`);
      if (existsSync(`${file}.part`)) unlinkSync(`${file}.part`);
      return false;
    }
    renameSync(`${file}.part`, file);
    return true;
  } catch (err) {
    console.warn(`  échec ${url} : ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
    return false;
  } finally {
    await sleep(DELAY_MS);
  }
}

interface Disclosure {
  url: string;
  slug: string;
  family: "financial-statement" | "pressrelease";
  lastmod: string | null;
  kind: GseDisclosureKind;
  ticker: string | null;
  period: { year: number; month: number | null } | null;
}

function disclosures(): Disclosure[] {
  return JSON.parse(readFileSync(join(STAGE, "disclosures.json"), "utf8")) as Disclosure[];
}

async function stepDiscover() {
  const raw = ensure(join(STAGE, "raw"));
  const known = tickers();
  const out: Disclosure[] = [];
  for (const [family, file] of SITEMAPS) {
    await fetchTo(`${ORIGIN}/${file}`, join(raw, file));
    for (const e of parseGseSitemap(readFileSync(join(raw, file), "utf8"))) {
      const slug = slugOf(e.url);
      out.push({
        url: e.url,
        slug,
        family,
        lastmod: e.lastmod,
        kind: gseDisclosureKind(slug, family),
        ticker: attributeGseTicker(slug, known),
        period: periodFromText(slug),
      });
    }
  }
  writeFileSync(join(STAGE, "disclosures.json"), JSON.stringify(out, null, 1));
  const byKind = new Map<string, number>();
  for (const d of out) byKind.set(`${d.kind}${d.ticker ? "" : " (non attribué)"}`, (byKind.get(`${d.kind}${d.ticker ? "" : " (non attribué)"}`) ?? 0) + 1);
  console.log(`${out.length} publications`, Object.fromEntries([...byKind].sort()));
}

/**
 * Publications dont on relit la page (titre, date de publication, PDF) : comptes annuels (≥ FROM_YEAR - 1), avis de
 * dividende / clôture / opérations sur titres (tout l'historique), AG récentes, et comptes intermédiaires migrés en
 * 2023 (leur lastmod n'est pas une date de publication). Les autres utilisent le lastmod du sitemap.
 */
function wanted(d: Disclosure): boolean {
  if (!d.ticker) return false;
  const year = d.period?.year ?? 0;
  if (d.kind === "ANNUAL_FS") return year >= FROM_YEAR - 1;
  if (d.kind === "INTERIM_FS") return year >= FROM_YEAR - 1 && (!d.lastmod || BULK_LASTMOD.test(d.lastmod));
  if (d.kind === "DIVIDEND" || d.kind === "CLOSURE" || d.kind === "CORPORATE_ACTION") return true;
  if (d.kind === "AGM") return year >= FROM_YEAR;
  return false;
}

async function stepPages() {
  const dir = ensure(join(STAGE, "pages"));
  // Priorité : avis de dividende (valorisation), puis comptes annuels, AG, comptes intermédiaires.
  const rank: Record<string, number> = { DIVIDEND: 0, CLOSURE: 1, CORPORATE_ACTION: 2, ANNUAL_FS: 3, AGM: 4, INTERIM_FS: 5 };
  const list = disclosures()
    .filter(wanted)
    .sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
  let n = 0;
  for (const d of list) {
    const file = join(dir, `${keyOf(d.url)}.html`);
    if (existsSync(file)) continue;
    await fetchTo(d.url, file);
    if (++n % 50 === 0) console.log(`  ${n} pages`);
  }
  console.log(`pages : ${list.length} voulues, ${n} téléchargées ce run`);
}

interface PageInfo {
  title: string | null;
  publishedAt: string | null;
  category: string | null;
  pdfUrls: string[];
}

function pageOf(d: Disclosure): PageInfo | null {
  const file = join(STAGE, "pages", `${keyOf(d.url)}.html`);
  if (!existsSync(file)) return null;
  return parseGseDisclosurePage(readFileSync(file, "utf8"));
}

/**
 * Ticker final : le slug de l'URL nomme l'émetteur (« pr-114-2014-gcb-final-dividend… ») et prime ;
 * la catégorie WordPress de la page (parfois erronée : avis GCB/GOIL/UNIL classés « eti », HFC classé « tbl »/« sic »)
 * ne sert que si le slug n'identifie aucune société.
 */
function finalTicker(d: Disclosure, page: PageInfo | null, known: Set<string>): string | null {
  return attributeGseTicker(d.slug, known, null) ?? attributeGseTicker(d.slug, known, page?.category ?? null) ?? d.ticker;
}

function pdfText(pdf: string): string {
  const txt = pdf.replace(/\.pdf$/i, ".txt");
  if (!existsSync(txt)) {
    try {
      execFileSync("pdftotext", ["-layout", pdf, txt], { stdio: "ignore" });
    } catch {
      writeFileSync(txt, "");
    }
  }
  return readFileSync(txt, "utf8");
}

interface NoticeRecord extends GseDividendNotice {
  ticker: string;
  url: string;
  pdf: string;
  publishedAt: string | null;
  title: string | null;
}

async function stepNotices() {
  const dir = ensure(join(STAGE, "notices"));
  const known = tickers();
  const records: NoticeRecord[] = [];
  const unread: Array<{ url: string; ticker: string; reason: string }> = [];
  const agms: Array<{ ticker: string; url: string; agmDate: string; publishedAt: string | null }> = [];
  const scans: string[] = [];
  for (const d of disclosures()) {
    if (d.kind !== "DIVIDEND" && d.kind !== "CLOSURE" && d.kind !== "AGM") continue;
    const page = pageOf(d);
    const ticker = finalTicker(d, page, known);
    if (!ticker || !page) continue;
    // Sources de texte : PDF joints (texte, puis OCR si scan), puis le corps HTML de la page (anciens avis sans PDF).
    const texts: Array<{ src: string; text: string }> = [];
    for (const [i, pdfUrl] of page.pdfUrls.entries()) {
      const pdf = join(dir, `${keyOf(d.url)}-${i + 1}.pdf`);
      if (!(await fetchTo(pdfUrl, pdf))) continue;
      let text = pdfText(pdf);
      if (text.replace(/\s/g, "").length < 200) {
        const ocr = pdf.replace(/\.pdf$/i, ".ocr.txt");
        if (existsSync(ocr)) text = readFileSync(ocr, "utf8");
        else scans.push(pdf);
      }
      texts.push({ src: pdfUrl, text });
    }
    if (page.bodyText) texts.push({ src: d.url, text: page.bodyText });
    let found = false;
    if (d.kind === "AGM") {
      for (const t of texts) {
        const agmDate = parseGseAgmDate(t.text);
        // Garde-fou : une AG se tient dans l'année qui suit l'avis.
        if (agmDate && page.publishedAt && agmDate >= page.publishedAt && agmDate.slice(0, 4) <= String(Number(page.publishedAt.slice(0, 4)) + 1)) {
          agms.push({ ticker, url: d.url, agmDate, publishedAt: page.publishedAt });
          found = true;
          break;
        }
      }
      continue;
    }
    for (const t of texts) {
      const notices = parseGseDividendNotice(t.text);
      for (const n of notices) records.push({ ...n, ticker, url: d.url, pdf: t.src, publishedAt: page.publishedAt, title: page.title });
      if (notices.length) {
        found = true;
        break; // le premier support lisible suffit (le communiqué est répété dans la pièce jointe)
      }
    }
    if (!found) unread.push({ url: d.url, ticker, reason: page.pdfUrls.length === 0 ? "montant illisible (page HTML sans montant)" : "montant illisible (scan ou gabarit)" });
  }
  writeFileSync(join(STAGE, "notices.json"), JSON.stringify({ records, unread, agms }, null, 1));
  writeFileSync(join(STAGE, "notices-scans.txt"), scans.join("\n") + (scans.length ? "\n" : ""));
  console.log(`avis lus : ${records.length}, non lus : ${unread.length}, AG datées : ${agms.length}, PDF scannés à OCRiser : ${scans.length}`);
}

async function stepStatements() {
  const known = tickers();
  let n = 0;
  for (const d of disclosures()) {
    if (d.kind !== "ANNUAL_FS" || (d.period?.year ?? 0) < FROM_YEAR) continue;
    const page = pageOf(d);
    const ticker = finalTicker(d, page, known);
    if (!ticker || !page) continue;
    const dir = ensure(join(STAGE, "fs", ticker));
    for (const [i, pdfUrl] of page.pdfUrls.entries()) {
      const pdf = join(dir, `${keyOf(d.url)}-${i + 1}.pdf`);
      if (!existsSync(pdf)) n++;
      if (await fetchTo(pdfUrl, pdf)) pdfText(pdf);
    }
  }
  console.log(`comptes : ${n} PDF téléchargés ce run`);
}

/** Banques et assureurs de la cote (forme des états). */
const KIND: Record<string, NgxCompanyConfig["kind"]> = {
  ACCESS: "bank", ADB: "bank", CAL: "bank", EGH: "bank", FAB: "bank", GCB: "bank", RBGH: "bank", SCB: "bank", SOGEGH: "bank", ETI: "bank", TBL: "bank",
  EGL: "insurance", SIC: "insurance",
};

function stepExtract() {
  const known = tickers();
  const outDir = ensure(join(STAGE, "extracted"));
  const byTicker = new Map<string, unknown[]>();
  for (const d of disclosures()) {
    if (d.kind !== "ANNUAL_FS" || (d.period?.year ?? 0) < FROM_YEAR) continue;
    const page = pageOf(d);
    const ticker = finalTicker(d, page, known);
    if (!ticker || !page) continue;
    const config: NgxCompanyConfig = { ticker, name: ticker, kind: KIND[ticker] ?? "corporate", symbols: [ticker], currency: "NGN", fyEndMonth: 12 };
    page.pdfUrls.forEach((pdfUrl, i) => {
      const txt = join(STAGE, "fs", ticker, `${keyOf(d.url)}-${i + 1}.txt`);
      if (!existsSync(txt)) return;
      const text = readFileSync(txt, "utf8");
      if (text.trim().length < 2000) return; // couverture de communiqué ou scan sans texte
      const extraction = extractStatements(text, config);
      const list = byTicker.get(ticker) ?? [];
      list.push({ page: d.url, pdf: pdfUrl, txt, period: d.period, extraction });
      byTicker.set(ticker, list);
    });
  }
  for (const [ticker, docs] of byTicker) writeFileSync(join(outDir, `${ticker}.json`), JSON.stringify({ ticker, docs }, null, 1));
  console.log(`candidats extraits pour ${byTicker.size} sociétés (à relire → fundamentals.reviewed.json)`);
}

const RESULT_TITLE: Record<string, string> = {
  T1: "Résultat 1er trimestre",
  S1: "Résultat 1er semestre",
  T3: "Résultat 3ème trimestre",
};

function fr(n: number): string {
  return n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function stepEmit() {
  const known = tickers();
  const documents: DocumentRow[] = [];
  const events: EventRow[] = [];
  const news: NewsRow[] = [];
  const docKeys = new Set<string>();
  const resultEvents = new Map<string, EventRow>();
  const coverage: Record<string, Record<string, number>> = {};
  const cov = (t: string, k: string) => {
    coverage[t] = coverage[t] ?? {};
    coverage[t][k] = (coverage[t][k] ?? 0) + 1;
  };
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);

  for (const d of disclosures()) {
    const page = pageOf(d);
    const isFsKind = d.kind === "ANNUAL_FS" || d.kind === "INTERIM_FS";
    const raw = finalTicker(d, page, known);
    // Les comptes de Standard Chartered classés « scb-pref » sur le site sont ceux de la banque (ligne SCB).
    const ticker = raw === "SCBPREF" && isFsKind ? "SCB" : raw;
    const publishedAt = page?.publishedAt ?? (d.lastmod && !BULK_LASTMOD.test(d.lastmod) ? d.lastmod.slice(0, 10) : null);
    const title = page?.title ?? titleFromSlug(d.slug);
    const isFs = d.kind === "ANNUAL_FS" || d.kind === "INTERIM_FS";
    if (isFs && ticker) {
      if (!publishedAt) {
        skip("document sans date de publication (page non relue)");
        continue;
      }
      const key = `${ticker}|${d.url}`;
      if (docKeys.has(key)) continue;
      docKeys.add(key);
      const pdf = page?.pdfUrls[page.pdfUrls.length - 1] ?? null;
      documents.push({
        ticker,
        title,
        filename: pdf ? decodeURIComponent(pdf.split("/").pop() ?? "") : null,
        url: d.url,
        // Mêmes types que la NGX : comptes annuels audités / communiqués (intermédiaires).
        docType: d.kind === "ANNUAL_FS" ? "AUDITED_FS" : "COMMUNIQUE",
        periodLabel: periodLabel(d.kind, `${title} ${d.slug}`),
        publishedAt,
        externalId: null,
      });
      cov(ticker, "documents");
      // Événement « Résultat … » à la date de publication (même libellés que la BRVM).
      const label = periodLabel(d.kind, `${title} ${d.slug}`) ?? "";
      const evTitle = d.kind === "ANNUAL_FS" ? "Résultat annuel" : RESULT_TITLE[label.split(" ")[0]] ?? null;
      if (evTitle) {
        // Même rapport publié deux fois (ex. « PR-084 » puis « PR No.084/2026 ») : on garde la première date.
        const k = `${ticker}|${evTitle}|${label}`;
        const prev = resultEvents.get(k);
        if (!prev || publishedAt < prev.eventDate) {
          resultEvents.set(k, { ticker, title: evTitle, eventDate: publishedAt, endDate: null, comment: title.slice(0, 180), url: d.url });
        }
      }
      continue;
    }
    // Avis (dividende, AG, clôture du registre, opérations sur titres) : documents « COMMUNIQUE » datés.
    if (ticker && publishedAt && page && (d.kind === "DIVIDEND" || d.kind === "AGM" || d.kind === "CLOSURE" || d.kind === "CORPORATE_ACTION")) {
      const key = `${ticker}|${d.url}`;
      if (!docKeys.has(key)) {
        docKeys.add(key);
        const pdf = page.pdfUrls[page.pdfUrls.length - 1] ?? null;
        documents.push({
          ticker,
          title,
          filename: pdf ? decodeURIComponent(pdf.split("/").pop() ?? "") : null,
          url: d.url,
          docType: "COMMUNIQUE",
          periodLabel: null,
          publishedAt,
          externalId: null,
        });
        cov(ticker, "documents");
      }
    }
    if (d.family === "pressrelease" && publishedAt && publishedAt >= NEWS_FROM) {
      news.push({ ticker, title, slug: `gse-${d.slug}`.slice(0, 190), url: d.url, publishedAt, summary: null });
      if (ticker) cov(ticker, "news");
    }
  }

  for (const e of resultEvents.values()) {
    events.push(e);
    cov(e.ticker, "events");
  }

  // Dividendes et événements de dividende (avis lus).
  const noticesFile = join(STAGE, "notices.json");
  type NoticesFile = { records: NoticeRecord[]; unread: unknown[]; agms?: Array<{ ticker: string; url: string; agmDate: string }> };
  const notices: NoticesFile = existsSync(noticesFile) ? (JSON.parse(readFileSync(noticesFile, "utf8")) as NoticesFile) : { records: [], unread: [] };
  for (const a of notices.agms ?? []) {
    events.push({ ticker: a.ticker, title: "Assemblée Générale ordinaire", eventDate: a.agmDate, endDate: null, comment: null, url: a.url });
    cov(a.ticker, "events");
  }
  const byTicker = new Map<string, NoticeRecord[]>();
  const withdrawn: string[] = [];
  // Ordre chronologique : un rectificatif (même type, autre montant) remplace l'avis précédent.
  const ordered = [...notices.records].sort((a, b) => (a.publishedAt ?? "").localeCompare(b.publishedAt ?? ""));
  for (const raw of ordered) {
    // Retrait / annulation d'un dividende (ex. RBGH 2022 : paiement 2021 refusé par la Banque du Ghana).
    if (/withdraw|retract|cancel/i.test(raw.url)) {
      withdrawn.push(`${raw.ticker} ${raw.publishedAt ?? "?"} ${raw.dps}`);
      continue;
    }
    let r = raw;
    // Coquille de la source : « final dividend … for the 2016 financial year » publié en mars 2016 = exercice 2015.
    if (r.type !== "interim" && r.fiscalYear != null && r.publishedAt && r.fiscalYear === Number(r.publishedAt.slice(0, 4)) && Number(r.publishedAt.slice(5, 7)) <= 6) {
      r = { ...r, fiscalYear: r.fiscalYear - 1 };
    }
    byTicker.set(r.ticker, [...(byTicker.get(r.ticker) ?? []), r]);
  }
  const dividends: Array<{ ticker: string; year: number; amount: number; exDate: string | null; paymentDate: string | null }> = [];
  const inferredYears: string[] = [];
  const usdNotices: string[] = [];
  for (const [ticker, recs] of byTicker) {
    if (ticker === "GLD" || ticker === "SCBPREF") continue; // ETF (niveau indice) ; préférentielle : coupon, pas un dividende ordinaire
    for (const r of recs) {
      if (r.currency !== "GHS") usdNotices.push(`${ticker} ${r.publishedAt ?? ""} ${r.currency} ${r.dps}`);
      if (r.fiscalYear == null) inferredYears.push(`${ticker} ${r.publishedAt ?? "?"} ${r.type} ${r.dps}`);
    }
    for (const y of dividendsByFiscalYear(recs)) {
      if (y.year < 2005 || y.year > 2026) continue;
      dividends.push({ ticker, year: y.year, amount: y.amount, exDate: y.exDate, paymentDate: y.paymentDate });
      cov(ticker, "dividends");
      for (const p of y.parts) {
        if (!p.exDate) continue;
        const kind = p.type === "interim" ? "intérimaire" : p.type === "final" ? "final" : p.type === "special" ? "spécial" : "";
        events.push({
          ticker,
          title: "Détachement du dividende",
          eventDate: p.exDate,
          endDate: p.paymentDate,
          comment: `Montant : ${fr(p.dps)} GH₵${kind ? ` (dividende ${kind} ${y.year})` : ` (exercice ${y.year})`}`,
          url: p.url,
        });
        cov(ticker, "events");
      }
    }
    for (const r of recs) {
      if (!r.agmDate) continue;
      events.push({ ticker, title: "Assemblée Générale ordinaire", eventDate: r.agmDate, endDate: null, comment: null, url: r.url });
      cov(ticker, "events");
    }
  }
  // Doublons (company, date, titre) : garder le premier.
  const evKeys = new Set<string>();
  const uniqEvents = events.filter((e) => {
    const k = `${e.ticker}|${e.eventDate}|${e.title}`;
    if (evKeys.has(k)) return false;
    evKeys.add(k);
    return true;
  });
  const newsKeys = new Set<string>();
  const uniqNews = news.filter((n) => (newsKeys.has(n.slug) ? false : (newsKeys.add(n.slug), true)));

  // Fondamentaux revus.
  const reviewedFile = join(STAGE, "fundamentals.reviewed.json");
  const reviewed = existsSync(reviewedFile) ? (JSON.parse(readFileSync(reviewedFile, "utf8")) as ReviewedFundamentals) : { companies: {} };
  const { ratios, meta, report } = buildFundamentalsRows(reviewed, known);
  for (const r of ratios) cov(r.ticker, "exercices");

  const sql = buildPhase3Sql({ documents, events: uniqEvents, dividends, news: uniqNews, ratios, meta });
  for (const old of readdirSync(STAGE).filter((f) => /^apply\.part\d+/.test(f))) writeFileSync(join(STAGE, old), "-- obsolète\n");
  for (const p of sql.parts) writeFileSync(join(STAGE, p.file), p.sql);
  writeFileSync(join(STAGE, "apply.sql"), sql.apply);
  writeFileSync(join(STAGE, "rollback.sql"), sql.rollback);
  writeFileSync(join(STAGE, "verify.sql"), sql.verify);
  const summary = {
    generatedAt: new Date().toISOString(),
    batch: GSE_PHASE3_BATCH,
    source: "Ghana Stock Exchange — gse.com.gh (sitemaps financial-statement / pressrelease, pages et PDF officiels)",
    counts: { documents: documents.length, events: uniqEvents.length, dividends: dividends.length, news: uniqNews.length, ratios: ratios.length, meta: meta.length },
    parts: sql.parts.map((p) => ({ file: p.file, label: p.label, rows: p.rows, bytes: Buffer.byteLength(p.sql) })),
    coverage,
    fundamentals: report,
    notices: { read: notices.records.length, unread: notices.unread, fiscalYearInferred: inferredYears, nonGhs: usdNotices, withdrawn },
    skipped,
  };
  writeFileSync(join(STAGE, "summary.json"), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary.counts), summary.parts.length, "parties");
}

async function main() {
  ensure(STAGE);
  if (STEP === "discover") await stepDiscover();
  else if (STEP === "pages") await stepPages();
  else if (STEP === "notices") await stepNotices();
  else if (STEP === "statements") await stepStatements();
  else if (STEP === "extract") stepExtract();
  else if (STEP === "emit") stepEmit();
  else throw new Error(`étape inconnue : ${STEP}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
