// GSE (phase 3) — SQL contrôlé des documents, événements, dividendes, actualités et fondamentaux.
// Aucune DDL. Rien n'est écrit sans accord : le script produit des fichiers à relire.
//
// - `ON CONFLICT … DO NOTHING` partout : une ligne déjà en base n'est jamais réécrite.
// - Identifiants préfixés par lot (`gse_p3_…`) : le rollback ne supprime QUE ce lot.
// - Fondamentaux détaillés (BPA publié, capitaux propres, montants précis, titres en circulation, sources)
//   dans `companies.profile_meta.gseFundamentals` (même forme que `ngxFundamentals`, lue par le moteur
//   secondaire) ; posé seulement si la clé est absente, retiré par le rollback si elle porte ce lot.
// - `financial_ratios` : montants en MILLIARDS de GH₵ (convention des places secondaires), source GSE_OFFICIEL.
//   La colonne est en numeric(14,2) : la valeur précise reste dans profile_meta (netIncomeBn…), que le
//   moteur préfère (lib/ngx/fundamentals.ts).
// - `dividends.amount` est numeric(14,2) : un DPS à 3-4 décimales (GH¢0,056) y est arrondi au centime.
//   Le fichier `00-expand-dividends-scale.sql` (facultatif, préparé, non appliqué) élargit la colonne.

export interface Phase3Batch {
  name: string;
  /** Préfixe commun des identifiants (ex. `gse_p3_`). */
  prefix: string;
  sourceName: string;
}

export const GSE_PHASE3_BATCH: Phase3Batch = { name: "gse-phase3", prefix: "gse_p3_", sourceName: "GSE officiel" };

export interface DocumentRow {
  ticker: string;
  title: string;
  filename: string | null;
  url: string;
  docType: string;
  periodLabel: string | null;
  publishedAt: string | null;
  externalId: string | null;
}
export interface EventRow {
  ticker: string;
  title: string;
  eventDate: string;
  endDate: string | null;
  comment: string | null;
  url: string | null;
}
export interface DividendRow {
  ticker: string;
  year: number;
  amount: number;
  exDate: string | null;
  paymentDate: string | null;
}
export interface NewsRow {
  ticker: string | null;
  title: string;
  slug: string;
  url: string;
  publishedAt: string;
  summary: string | null;
}
export interface RatioRow {
  ticker: string;
  year: number;
  revenueBn: number | null;
  operatingIncomeBn: number | null;
  netIncomeBn: number | null;
  netMarginPercent: number | null;
  roePercent: number | null;
}
export interface MetaRow {
  ticker: string;
  gseFundamentals: Record<string, unknown>;
}

export interface Phase3Data {
  documents: DocumentRow[];
  events: EventRow[];
  dividends: DividendRow[];
  news: NewsRow[];
  ratios: RatioRow[];
  meta: MetaRow[];
}

export interface Phase3SqlPart {
  file: string;
  label: string;
  rows: number;
  sql: string;
}

function q(value: string | null | undefined): string {
  return value == null ? "NULL" : `'${value.replace(/'/g, "''")}'`;
}
function num(n: number | null | undefined, digits = 6): string {
  if (n == null || !Number.isFinite(n)) return "NULL";
  return String(Math.round(n * 10 ** digits) / 10 ** digits);
}
function date(d: string | null | undefined): string {
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `'${d}'` : "NULL";
}

const TX = (label: string, body: string) => `-- ${label}\nBEGIN;\n\n${body}\n\nCOMMIT;\n`;

function chunk<T>(rows: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

function documentsSql(b: Phase3Batch, rows: readonly DocumentRow[]): string {
  const values = rows
    .map((r) => `  (${q(r.ticker)},${q(r.title)},${q(r.filename)},${q(r.url)},${q(r.docType)},${q(r.periodLabel)},${date(r.publishedAt)},${q(r.externalId)})`)
    .join(",\n");
  return `INSERT INTO company_documents (id, company_id, title, filename, url, doc_type, period_label, published_at, source_name, external_id, created_at, updated_at)
SELECT ${q(`${b.prefix}doc_`)} || md5(c.id || ':' || v.url), c.id, v.title, v.filename, v.url, v.doc_type, v.period_label, v.published_at::date,
       ${q(b.sourceName)}, v.external_id, now(), now()
FROM (VALUES
${values}
) AS v(ticker, title, filename, url, doc_type, period_label, published_at, external_id)
JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker
ON CONFLICT (company_id, url) DO NOTHING;`;
}

function eventsSql(b: Phase3Batch, rows: readonly EventRow[]): string {
  const values = rows
    .map((r) => `  (${q(r.ticker)},${q(r.title)},${date(r.eventDate)},${date(r.endDate)},${q(r.comment)},${q(r.url)})`)
    .join(",\n");
  return `INSERT INTO company_events (id, company_id, title, event_type, event_date, end_date, comment, url, source_name, created_at, updated_at)
SELECT ${q(`${b.prefix}ev_`)} || md5(c.id || ':' || v.event_date || ':' || v.title), c.id, v.title, NULL, v.event_date::date, v.end_date::date,
       v.comment, v.url, ${q(b.sourceName)}, now(), now()
FROM (VALUES
${values}
) AS v(ticker, title, event_date, end_date, comment, url)
JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker
ON CONFLICT (company_id, event_date, title) DO NOTHING;`;
}

function dividendsSql(b: Phase3Batch, rows: readonly DividendRow[]): string {
  const values = rows.map((r) => `  (${q(r.ticker)},${r.year},${num(r.amount, 4)},${date(r.exDate)},${date(r.paymentDate)})`).join(",\n");
  return `INSERT INTO dividends (id, company_id, year, amount, ex_date, payment_date, source, is_canonical, created_at)
SELECT ${q(`${b.prefix}div_`)} || md5(c.id || ':' || v.year || ':GSE_OFFICIEL'), c.id, v.year, v.amount, v.ex_date::date, v.payment_date::date,
       'GSE_OFFICIEL'::data_source, true, now()
FROM (VALUES
${values}
) AS v(ticker, year, amount, ex_date, payment_date)
JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker
ON CONFLICT (company_id, year, source) DO NOTHING;`;
}

function newsSql(b: Phase3Batch, rows: readonly NewsRow[]): string {
  const values = rows
    .map((r) => `  (${q(r.ticker)},${q(r.title)},${q(r.slug)},${q(r.url)},${date(r.publishedAt)},${q(r.summary)})`)
    .join(",\n");
  return `INSERT INTO news_articles (id, title, slug, summary, content, url, source_name, company_id, image_url, published_at, created_at)
SELECT ${q(`${b.prefix}news_`)} || md5(v.slug), v.title, v.slug, v.summary, NULL, v.url, 'GSE · Communiqué', c.id, NULL,
       (v.published_at || 'T12:00:00Z')::timestamptz, now()
FROM (VALUES
${values}
) AS v(ticker, title, slug, url, published_at, summary)
LEFT JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker
ON CONFLICT (slug) DO NOTHING;`;
}

function ratiosSql(b: Phase3Batch, rows: readonly RatioRow[]): string {
  const values = rows
    .map((r) => `  (${q(r.ticker)},${r.year},${num(r.revenueBn, 2)},${num(r.operatingIncomeBn, 2)},${num(r.netIncomeBn, 2)},${num(r.netMarginPercent, 2)},${num(r.roePercent, 2)})`)
    .join(",\n");
  return `INSERT INTO financial_ratios (id, company_id, year, revenue, operating_income, net_income, net_margin, roe, source, is_canonical, created_at)
SELECT ${q(`${b.prefix}fr_`)} || md5(c.id || ':' || v.year || ':GSE_OFFICIEL'), c.id, v.year, v.revenue, v.operating_income, v.net_income,
       v.net_margin, v.roe, 'GSE_OFFICIEL'::data_source, true, now()
FROM (VALUES
${values}
) AS v(ticker, year, revenue, operating_income, net_income, net_margin, roe)
JOIN companies c ON c.exchange = 'GSE' AND c.ticker = v.ticker
ON CONFLICT (company_id, year, source) DO NOTHING;`;
}

function metaSql(b: Phase3Batch, rows: readonly MetaRow[]): string {
  return rows
    .map((r) => {
      const json = JSON.stringify({ ...r.gseFundamentals, batch: b.name });
      return `UPDATE companies SET profile_meta = COALESCE(profile_meta, '{}'::jsonb) || jsonb_build_object('gseFundamentals', ${q(json)}::jsonb), updated_at = now()
WHERE exchange = 'GSE' AND ticker = ${q(r.ticker)} AND NOT (COALESCE(profile_meta, '{}'::jsonb) ? 'gseFundamentals');`;
    })
    .join("\n");
}

/** Taille max d'une partie (octets) : `execute_sql` accepte ~340 Ko. */
export const PART_MAX_BYTES = 320_000;

function splitByBytes<T>(rows: readonly T[], render: (rows: readonly T[]) => string): T[][] {
  if (rows.length === 0) return [];
  const full = render(rows);
  if (Buffer.byteLength(full) <= PART_MAX_BYTES) return [rows.slice()];
  const n = Math.ceil(Buffer.byteLength(full) / PART_MAX_BYTES) + 1;
  const size = Math.ceil(rows.length / n);
  return chunk(rows, size).flatMap((c) => splitByBytes(c, render));
}

export function buildPhase3Sql(data: Phase3Data, b: Phase3Batch = GSE_PHASE3_BATCH): {
  parts: Phase3SqlPart[];
  apply: string;
  rollback: string;
  verify: string;
} {
  const parts: Phase3SqlPart[] = [];
  const add = <T>(key: string, label: string, rows: readonly T[], render: (rows: readonly T[]) => string) => {
    const groups = splitByBytes(rows, render);
    groups.forEach((g, i) => {
      const suffix = groups.length > 1 ? `-${i + 1}` : "";
      parts.push({ file: `${key}${suffix}.sql`, label: `${label}${suffix ? ` (${i + 1}/${groups.length})` : ""}`, rows: g.length, sql: TX(`${b.name} — ${label}`, render(g)) });
    });
  };
  // Ordre : fondamentaux et dividendes d'abord (valorisation), puis événements, documents, actualités.
  add("ratios", "comptes annuels (financial_ratios)", data.ratios, (r) => ratiosSql(b, r));
  add("meta", "fondamentaux détaillés (profile_meta.gseFundamentals)", data.meta, (r) => metaSql(b, r));
  add("dividends", "dividendes", data.dividends, (r) => dividendsSql(b, r));
  add("events", "événements (company_events)", data.events, (r) => eventsSql(b, r));
  add("documents", "documents (company_documents)", data.documents, (r) => documentsSql(b, r));
  add("news", "actualités (news_articles)", data.news, (r) => newsSql(b, r));
  parts.forEach((p, i) => {
    p.file = `apply.part${String(i + 1).padStart(2, "0")}-${p.file}`;
  });
  const apply = parts.map((p) => p.sql).join("\n");
  const like = (table: string, key: string) => `DELETE FROM ${table} WHERE id LIKE ${q(`${b.prefix.replace(/_/g, "\\_")}${key}\\_%`)};`;
  const rollback = TX(
    `${b.name} — rollback (ne supprime que les lignes de ce lot)`,
    [
      like("news_articles", "news"),
      like("company_documents", "doc"),
      like("company_events", "ev"),
      like("dividends", "div"),
      like("financial_ratios", "fr"),
      `UPDATE companies SET profile_meta = profile_meta - 'gseFundamentals', updated_at = now()
WHERE exchange = 'GSE' AND profile_meta -> 'gseFundamentals' ->> 'batch' = ${q(b.name)};`,
    ].join("\n"),
  );
  const p = b.prefix.replace(/_/g, "\\_");
  const verify = `-- ${b.name} — contrôles (lecture seule)
SELECT 'documents' AS t, count(*) AS n FROM company_documents WHERE id LIKE '${p}doc\\_%'
UNION ALL SELECT 'events', count(*) FROM company_events WHERE id LIKE '${p}ev\\_%'
UNION ALL SELECT 'dividends', count(*) FROM dividends WHERE id LIKE '${p}div\\_%'
UNION ALL SELECT 'ratios', count(*) FROM financial_ratios WHERE id LIKE '${p}fr\\_%'
UNION ALL SELECT 'news', count(*) FROM news_articles WHERE id LIKE '${p}news\\_%'
UNION ALL SELECT 'meta', count(*) FROM companies WHERE exchange = 'GSE' AND profile_meta ? 'gseFundamentals';

-- Couverture par société (GSE)
SELECT c.ticker,
  (SELECT count(*) FROM financial_ratios r WHERE r.company_id = c.id AND r.source = 'GSE_OFFICIEL') AS exercices,
  (SELECT count(*) FROM dividends d WHERE d.company_id = c.id AND d.source = 'GSE_OFFICIEL') AS dividendes,
  (SELECT count(*) FROM company_events e WHERE e.company_id = c.id) AS evenements,
  (SELECT count(*) FROM company_documents d WHERE d.company_id = c.id) AS documents,
  jsonb_array_length(COALESCE(jsonb_path_query_array(c.profile_meta, '$.gseFundamentals.years.keyvalue()'), '[]'::jsonb)) AS annees_meta
FROM companies c WHERE c.exchange = 'GSE' ORDER BY c.ticker;

-- Aucune ligne GSE_OFFICIEL rattachée à une autre place
SELECT count(*) AS hors_gse FROM (
  SELECT company_id FROM dividends WHERE source = 'GSE_OFFICIEL'
  UNION ALL SELECT company_id FROM financial_ratios WHERE source = 'GSE_OFFICIEL'
) x JOIN companies c ON c.id = x.company_id WHERE c.exchange <> 'GSE';

-- Dividendes : montants plausibles (GH₵ par action)
SELECT c.ticker, d.year, d.amount FROM dividends d JOIN companies c ON c.id = d.company_id
WHERE c.exchange = 'GSE' AND (d.amount <= 0 OR d.amount > 50) ORDER BY 1, 2;
`;
  return { parts, apply, rollback, verify };
}
