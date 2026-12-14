// GSE (phase 3.2) — lecture déterministe des communiqués « Dividend / Closure of Register / AGM »
// publiés par la Ghana Stock Exchange (PDF texte, gabarit « PRESS RELEASE PR. No.xxx/AAAA »).
//
// Exemple réel (PR 144/2026, GCB) : « GCB announces the payment of a final dividend of GHS1.00 per
// share in respect of the 2025 financial year. … the ex-dividend date has been set as Tuesday,
// April 28, 2026 … will be paid on Tuesday, June 30, 2026. »
//
// Règles : un montant n'est retenu que s'il est écrit « dividend … <montant> per share ». Montants en
// GH¢ / GHS / GHC, ou en pesewas (GHp, « pesewas »). Un montant en dollars (AGA, TLW) est rendu avec
// currency « USD » et n'est pas chargé en GH₵. Rien n'est inféré : une date absente reste null.
import { parseDate } from "@/lib/ngx/fundamentals/notices";

export type GseDividendType = "final" | "interim" | "special" | "unspecified";

export interface GseDividendNotice {
  type: GseDividendType;
  /** Dividende par action, dans `currency` (GHS : cedis, jamais pesewas). */
  dps: number;
  currency: "GHS" | "USD" | "OTHER";
  /** Exercice auquel le dividende se rapporte, s'il est écrit. */
  fiscalYear: number | null;
  qualifyingDate: string | null;
  exDate: string | null;
  closureFrom: string | null;
  closureTo: string | null;
  paymentDate: string | null;
  agmDate: string | null;
  snippet: string;
}

// Fin d'un montant « dividend per share of GHS0.62 for the financial year ended 31st December 2025 ».
const NUM_YEAR = String.raw`\s*(?:for|in\s+respect\s+of)\s+(?:the\s+)?(?:\d{4}\s+)?(?:financial|fiscal)?\s*year`;
const NUM = String.raw`(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d*\.\d+|\d+)`;

function flatten(text: string): string {
  return text
    .normalize("NFKC") // ligatures PDF « ﬁ » → « fi »
    .replace(/\u00a0/g, " ")
    .replace(/[‐-―]/g, "-")
    .replace(/GH\s*[¢₵]/g, "GH¢")
    .replace(/GH\s*C\b/g, "GHC")
    .replace(/(GH[¢CSPp]?|US\$)\s*[oO](?=\.\d)/g, "$1 0") // OCR : « GHS o.29 » → « GHS 0.29 »
    .replace(/\s+/g, " ")
    .trim();
}

interface Amount {
  dps: number;
  currency: GseDividendNotice["currency"];
}

function readAmount(cur: string | undefined, num: string, unit: string | undefined): Amount | null {
  const v = Number(num.replace(/,/g, ""));
  if (!Number.isFinite(v) || v <= 0) return null;
  const c = (cur ?? "").toUpperCase();
  const u = (unit ?? "").toLowerCase();
  // « South African cents » (AGA) : ni GH₵ ni USD.
  if (/SOUTH\s+AFRICAN|ZAR|RAND/.test(c) || /south\s+african/.test(u)) return { dps: /CENTS?/.test(c) || /cents?/.test(u) ? v / 100 : v, currency: "OTHER" };
  if (/US|\$|USD|CENT/.test(c) || /cents?/.test(u)) return { dps: /cents?/.test(u) || /CENT/.test(c) ? v / 100 : v, currency: "USD" };
  if (/GHP/.test(c) || /pesewa|ghp/.test(u)) return { dps: v / 100, currency: "GHS" };
  if (/GH|CEDI/.test(c) || /cedi/.test(u)) return { dps: v, currency: "GHS" };
  if (/ZAR|RAND|SOUTH\s+AFRICAN|\bR\b|NGN|₦|N\b/.test(c)) return { dps: /CENTS?/.test(c) ? v / 100 : v, currency: "OTHER" };
  return null;
}

// « dividend of GHS1.00 per share », « dividend of GH¢0.060 per share », « dividend of 8 pesewas per share »,
// « dividend of GHp 25 per share », « dividend of US$0.11 per share », « dividend of 3.5 US cents per share ».
const AMOUNT_RE = new RegExp(
  String.raw`(final|interim|special|first\s+interim|second\s+interim|1st\s+interim|2nd\s+interim)?\s*dividends?\s+(per\s+share\s+)?(?:payment\s+)?(?:of|amounting\s+to|rate\s+to|at|is|:)\s+(?:an?\s+(?:amount|sum)\s+of\s+)?(?:an?\s+)?(GH¢|GHS|GHC|GHp|GH|Ghana\s+cedis?|US\s*\$|USD|US\s+cents?|South\s+African\s+cents?|ZAR|R|\$)?\s?(?:GHS|GHC|GH¢)?\s?${NUM}\s?(pesewas?|ghp|cedis?|south\s+african\s+cents?|us\s+cents?|cents?)?\s*(?:\([^)]{0,40}\)\s*)?(?:gross\s+)?(?:per\s+(?:ordinary\s+|preference\s+)?share|(?=${NUM_YEAR}))`,
  "gi",
);
// Tableau « Dividend per share: GH¢0.25 » / « Final Dividend Per Share GHS 0.30 ».
const TABLE_RE = new RegExp(
  String.raw`(final|interim|special)?\s*dividends?\s+per\s+share\s*(?:\(([^)]{1,12})\))?\s*[:\-]?\s*(GH¢|GHS|GHC|GHp|US\s*\$|USD)?\s?${NUM}\s?(pesewas?|cedis?|cents?)?`,
  "gi",
);

function typeOf(raw: string | undefined, context: string): GseDividendType {
  const t = (raw ?? "").toLowerCase();
  if (/interim/.test(t)) return "interim";
  if (/final/.test(t)) return "final";
  if (/special/.test(t)) return "special";
  if (/\binterim dividend\b/i.test(context) && !/\bfinal dividend\b/i.test(context)) return "interim";
  if (/\bfinal dividend\b/i.test(context) && !/\binterim dividend\b/i.test(context)) return "final";
  return "unspecified";
}

/** Exercice écrit : « in respect of the 2025 financial year », « for the year ended 31 December 2025 », « 2025 final dividend ». */
export function noticeFiscalYear(flat: string): number | null {
  const pats = [
    /in\s+respect\s+of\s+(?:the\s+)?(?:financial\s+year\s+(?:ended\s+)?(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:[a-z]+\s+)?)?(20\d\d)/i,
    /(?:financial|fiscal)\s+year\s+(?:ended|ending)?\s*(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:[a-z]+\s+)?(?:\d{1,2},?\s+)?(20\d\d)/i,
    /(?:year|period)\s+ended\s+(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:[a-z]+\s+)?(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?(20\d\d)/i,
    /(20\d\d)\s+(?:final|interim)\s+dividend/i,
    // « for the 2011 financial year » avant « The final dividend for 2010 was … » (rappel de l'exercice précédent).
    /for\s+the\s+(20\d\d)\s+(?:financial|fiscal)\s+year/i,
    /(?:final|interim)\s+dividend\s+for\s+(?:the\s+year\s+)?(20\d\d)(?!\s+was)/i,
    /\bFY\s?(20\d\d)\b/i,
    // « 2023 financial year » en dernier : « 2023 Annual General Meeting » ne doit pas primer sur « year ended … 2022 ».
    /(20\d\d)\s+(?:financial|fiscal)\s+year/i,
  ];
  for (const re of pats) {
    const m = re.exec(flat);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Date qui suit un libellé (« ex-dividend date … Tuesday, April 28, 2026 »). */
function dateAfter(flat: string, label: RegExp, window = 160): string | null {
  for (const m of flat.matchAll(new RegExp(label.source, "gi"))) {
    const tail = flat.slice(m.index! + m[0].length, m.index! + m[0].length + window);
    const d = parseDate(tail);
    if (d) return d;
  }
  return null;
}

function closure(flat: string): { from: string | null; to: string | null } {
  const m = /register\s+of\s+(?:members|shareholders)?\s*(?:will|shall)\s+(?:be\s+)?clos(?:e|ed)\s+(?:from|on)?\s*([^.]{0,140})/i.exec(flat) ??
    /closure\s+of\s+register[^.]{0,20}?(?:from|on|:)\s*([^.]{0,140})/i.exec(flat);
  if (!m) return { from: null, to: null };
  const seg = m[1];
  const from = parseDate(seg);
  const toIdx = seg.search(/\bto\b|\band\b|–|-\s/i);
  const to = toIdx >= 0 ? parseDate(seg.slice(toIdx + 2)) : null;
  return { from, to: to ?? from };
}

/** Date de l'assemblée générale annuelle (« Annual General Meeting … will be held … on Thursday, May 28, 2026 »). */
export function parseGseAgmDate(text: string): string | null {
  const flat = flatten(text);
  if (!/annual\s+general\s+meeting|\bAGM\b/i.test(flat)) return null;
  return dateAfter(flat, /(?:annual\s+general\s+meeting|\bAGM\b)[^.]{0,120}?(?:held|hold|on|scheduled\s+for)/, 120);
}

/**
 * Avis de dividende(s) d'un communiqué GSE. Plusieurs montants (interim + final, ou ordinaire +
 * préférentiel) donnent plusieurs avis ; les dates s'appliquent à tous.
 */
export function parseGseDividendNotice(text: string): GseDividendNotice[] {
  const flat = flatten(text);
  const fiscalYear = noticeFiscalYear(flat);
  const qualifyingDate =
    dateAfter(flat, /qualifying\s+date[^.]{0,40}?(?:is|will\s+be|of|:)?/) ??
    dateAfter(flat, /registered\s+in\s+the\s+(?:books|register)[^.]{0,80}?close\s+of\s+business\s+on/);
  const exDate = dateAfter(flat, /ex[\s-]*dividend\s+date[^.]{0,60}?(?:is|as|be|on|:)/) ?? dateAfter(flat, /ex[\s-]*dividend\s+date/);
  const paymentDate =
    dateAfter(flat, /(?:will|shall)\s+be\s+paid\s+(?:to\s+[^.]{0,60}?\s+)?on/) ??
    dateAfter(flat, /payment\s+date[^.]{0,40}?(?:is|be|on|:)/) ??
    dateAfter(flat, /paid\s+on/);
  const agmDate = parseGseAgmDate(text);
  const cl = closure(flat);

  const out: GseDividendNotice[] = [];
  const seen = new Set<string>();
  const push = (type: GseDividendType, amount: Amount, snippet: string) => {
    const key = `${type}|${amount.currency}|${amount.dps}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      type,
      dps: Math.round(amount.dps * 1e6) / 1e6,
      currency: amount.currency,
      fiscalYear,
      qualifyingDate,
      exDate,
      closureFrom: cl.from,
      closureTo: cl.to,
      paymentDate,
      agmDate,
      snippet: snippet.slice(0, 220),
    });
  };
  for (const m of flat.matchAll(AMOUNT_RE)) {
    const amount = readAmount(m[3], m[4], m[5]);
    if (!amount) continue;
    // Phrase rappelant l'exercice précédent (« (2024: GH¢0.056 per share) ») : ignorée par construction.
    const ctx = flat.slice(Math.max(0, m.index! - 80), m.index! + m[0].length + 40);
    push(typeOf(m[1] ?? (m[2] ? (/\bfinal\b/i.test(flat.slice(Math.max(0, m.index! - 30), m.index!)) ? "final" : /\binterim\b/i.test(flat.slice(Math.max(0, m.index! - 30), m.index!)) ? "interim" : undefined) : undefined), ctx), amount, flat.slice(Math.max(0, m.index! - 40), m.index! + m[0].length + 20));
  }
  if (out.length === 0) {
    for (const m of flat.matchAll(TABLE_RE)) {
      const amount = readAmount(m[3] ?? m[2], m[4], m[5]);
      if (!amount) continue;
      push(typeOf(m[1], flat), amount, flat.slice(Math.max(0, m.index! - 40), m.index! + m[0].length + 20));
    }
  }
  return out;
}

export interface GseDividendYear {
  year: number;
  /** Somme des dividendes de l'exercice (interim + final + spécial), GH₵. */
  amount: number;
  exDate: string | null;
  paymentDate: string | null;
  parts: Array<{ type: GseDividendType; dps: number; exDate: string | null; paymentDate: string | null; url: string | null }>;
}

/**
 * Regroupe des avis (en GH₵ uniquement) par exercice : interim + final (+ spécial). Un même avis publié deux
 * fois (rectificatif, rappel) ne compte qu'une fois : clé (type, montant). Les dates retenues sont celles
 * du dernier versement de l'exercice.
 */
export function dividendsByFiscalYear(
  notices: ReadonlyArray<GseDividendNotice & { url?: string | null; publishedAt?: string | null }>,
): GseDividendYear[] {
  const byYear = new Map<number, GseDividendYear>();
  for (const n of notices) {
    if (n.currency !== "GHS") continue;
    const year = n.fiscalYear ?? (n.publishedAt ? Number(n.publishedAt.slice(0, 4)) - (n.type === "interim" ? 0 : 1) : null);
    if (year == null || !Number.isInteger(year)) continue;
    const cur = byYear.get(year) ?? { year, amount: 0, exDate: null, paymentDate: null, parts: [] };
    const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;
    type Part = GseDividendYear["parts"][number];
    const merge = (into: Part) => {
      into.exDate = into.exDate ?? n.exDate;
      into.paymentDate = into.paymentDate ?? n.paymentDate;
    };
    const dup = cur.parts.find((p) => p.type === n.type && close(p.dps, n.dps));
    // Même montant déjà lu comme « final »/« interim » puis répété sans qualificatif (« will qualify for the dividend of … ») :
    // ce n'est pas un second versement.
    const dupUnspec = n.type === "unspecified" ? cur.parts.find((p) => p.type !== "unspecified" && close(p.dps, n.dps)) : undefined;
    const unspecIdx = n.type !== "unspecified" ? cur.parts.findIndex((p) => p.type === "unspecified" && close(p.dps, n.dps)) : -1;
    if (dup) merge(dup);
    else if (dupUnspec) merge(dupUnspec);
    else if (unspecIdx >= 0) {
      const prev = cur.parts[unspecIdx];
      cur.parts[unspecIdx] = { type: n.type, dps: n.dps, exDate: n.exDate ?? prev.exDate, paymentDate: n.paymentDate ?? prev.paymentDate, url: n.url ?? prev.url };
    } else {
      // Deux « final » de montants différents pour un même exercice = rectificatif : on garde le dernier publié.
      const sameType = cur.parts.findIndex((p) => p.type === n.type && n.type !== "interim" && n.type !== "special");
      const part: Part = { type: n.type, dps: n.dps, exDate: n.exDate, paymentDate: n.paymentDate, url: n.url ?? null };
      if (sameType >= 0) cur.parts[sameType] = part;
      else cur.parts.push(part);
    }
    byYear.set(year, cur);
  }
  const out: GseDividendYear[] = [];
  for (const y of byYear.values()) {
    y.amount = Math.round(y.parts.reduce((s, p) => s + p.dps, 0) * 1e6) / 1e6;
    const last = [...y.parts].sort((a, b) => (a.paymentDate ?? a.exDate ?? "").localeCompare(b.paymentDate ?? b.exDate ?? ""));
    const tail = last[last.length - 1];
    y.exDate = tail?.exDate ?? null;
    y.paymentDate = tail?.paymentDate ?? null;
    out.push(y);
  }
  return out.sort((a, b) => a.year - b.year);
}
