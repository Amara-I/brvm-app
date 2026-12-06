// GSE (phase 1.3) — historique des cours (table 39) et des indices (table 47)
// de gse.com.gh, préparé en fichiers à relire. N'écrit RIEN en base.
//
//   npm run gse:history -- --out=/chemin                  # 5 ans avant la dernière séance publiée
//   npm run gse:history -- --out=/chemin --years=20       # historique complet (plus tard)
//   npm run gse:history -- --out=/chemin --from=2021-12-03 --to=2026-12-03
//   npm run gse:history -- --out=/chemin --tickers-file=tickers.json   # référentiel sans base
//   npm run gse:history -- --out=/chemin --replay          # rejoue raw/ sans relire le site
//
// Sorties : raw/ (pages brutes), prices.csv, indices.csv, apply.sql,
// apply.partN-*.sql (une par année + indices), rollback.sql, verify.sql, summary.json.
// Avec DATABASE_URL : SELECT seulement (tickers du référentiel GSE).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseGseMarketSummaryRows } from "../../lib/ingestion/gse/market-summary";
import { parseGseDailyRows } from "../../lib/ingestion/gse/official-list";
import {
  buildGseHistory,
  buildGseIndexHistory,
  gseHistoryFrom,
  GSE_HISTORY_DEFAULT_YEARS,
  INDEX_VALUE_BYTES_PER_ROW,
  PRICE_HISTORY_BYTES_PER_ROW,
} from "../../lib/ingestion/gse/history";
import { loadGseHistory } from "../../lib/ingestion/gse/history-load";
import { buildGseHistorySql, GSE_HISTORY_5Y_BATCH, type GseHistoryBatch } from "../../lib/ingestion/gse/history-sql";

const SOURCE = "Ghana Stock Exchange (gse.com.gh) — tables 39 « Daily Shares & ETFs » et 47 « Daily Market Summary »";

function arg(name: string): string | undefined {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function knownTickers(): Promise<{ tickers: Set<string> | undefined; origin: string }> {
  const file = arg("tickers-file");
  if (file) {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    const list = Array.isArray(parsed) ? parsed.map(String) : [];
    return { tickers: new Set(list.map((t) => t.toUpperCase())), origin: `fichier ${file}` };
  }
  if (process.env.DATABASE_URL) {
    const { PrismaClient } = await import("@prisma/client");
    const db = new PrismaClient();
    try {
      const rows = await db.company.findMany({ where: { exchange: "GSE" as never }, select: { ticker: true } });
      return { tickers: new Set(rows.map((r) => r.ticker)), origin: "base (lecture seule)" };
    } finally {
      await db.$disconnect();
    }
  }
  return { tickers: undefined, origin: "aucun (tous les tickers gardés)" };
}

function csv(rows: Array<Array<string | number | boolean | null>>): string {
  return rows.map((r) => r.map((v) => (v == null ? "" : String(v).includes(",") ? `"${v}"` : String(v))).join(",")).join("\n") + "\n";
}

async function main() {
  const out = arg("out");
  if (!out) throw new Error("--out=/chemin requis");
  const rawDir = join(out, "raw");
  mkdirSync(rawDir, { recursive: true });
  const years = Number(arg("years") ?? GSE_HISTORY_DEFAULT_YEARS);
  const batch: GseHistoryBatch =
    arg("batch") === "full" ? { name: "gse-histo-complet", pricePrefix: "gse_hf_", indexPrefix: "gse_hfiv_" } : GSE_HISTORY_5Y_BATCH;

  let dailyRaw: string[][];
  let summaryRaw: string[][];
  let recordsTotal = 0;
  let pages = 0;
  const warnings: string[] = [];
  const replay = flag("replay") && existsSync(join(rawDir, "table39.json"));
  if (replay) {
    const saved = JSON.parse(readFileSync(join(rawDir, "table39.json"), "utf8")) as { recordsTotal: number; pages: number; rows: string[][] };
    dailyRaw = saved.rows;
    recordsTotal = saved.recordsTotal;
    pages = saved.pages;
    summaryRaw = JSON.parse(readFileSync(join(rawDir, "table47.json"), "utf8")) as string[][];
  } else {
    // `from` provisoire : 5 ans avant aujourd'hui (resserré ensuite sur la dernière séance publiée).
    const today = new Date().toISOString().slice(0, 10);
    const fetchFrom = arg("from") ?? gseHistoryFrom(today, years);
    const loaded = await loadGseHistory({
      from: fetchFrom,
      onPage: (page, oldest) => console.error(`table 39 : start=${page.start} → ${page.rows.length} lignes, séance la plus ancienne ${oldest}`),
    });
    dailyRaw = loaded.pages.flatMap((p) => p.rows);
    summaryRaw = loaded.summaryRaw;
    recordsTotal = loaded.recordsTotal;
    pages = loaded.pages.length;
    warnings.push(...loaded.warnings);
    writeFileSync(join(rawDir, "table39.json"), JSON.stringify({ fetchedAt: new Date().toISOString(), recordsTotal, pages, rows: dailyRaw }));
    writeFileSync(join(rawDir, "table47.json"), JSON.stringify(summaryRaw));
  }

  const daily = parseGseDailyRows(dailyRaw);
  const summaryRows = parseGseMarketSummaryRows(summaryRaw);
  const latest = daily.reduce((m, r) => (r.date > m ? r.date : m), "");
  const from = arg("from") ?? gseHistoryFrom(latest, years);
  const to = arg("to") ?? latest;
  const { tickers, origin } = await knownTickers();
  const generatedAt = new Date().toISOString();

  const exclusionsFile = arg("exclusions") ?? join(__dirname, "history-exclusions.json");
  const excludeSessions = flag("no-exclusions")
    ? []
    : ((JSON.parse(readFileSync(exclusionsFile, "utf8")) as { sessions: Array<{ date: string; reason: string }> }).sessions ?? []);
  const history = buildGseHistory(daily, { from, to, knownTickers: tickers, fetchedAt: generatedAt, excludeSessions });
  const prints = buildGseIndexHistory(summaryRows, { from, to });
  const sql = buildGseHistorySql({ quotes: history.quotes, prints, batch, from, to, generatedAt, source: SOURCE });

  for (const part of sql.parts) writeFileSync(join(out, part.file), part.sql);
  writeFileSync(join(out, "apply.sql"), sql.apply);
  writeFileSync(join(out, "rollback.sql"), sql.rollback);
  writeFileSync(join(out, "verify.sql"), sql.verify);
  writeFileSync(
    join(out, "prices.csv"),
    csv([
      ["date", "ticker", "close_price", "change_percent", "volume", "no_trade", "suspended", "last_trade", "open", "bid", "offer", "value_traded"],
      ...history.quotes.map((q) => [q.date, q.ticker, q.closePrice, q.changePercent ?? null, q.volume, q.noTrade, q.suspended, q.lastTradePrice, q.openPrice, q.bid, q.offer, q.valueTraded]),
    ]),
  );
  writeFileSync(join(out, "indices.csv"), csv([["date", "code", "value", "change_percent", "volume"], ...prints.map((p) => [p.date, p.code, p.value, p.changePercent, p.volume])]));

  const indexByCode = new Map<string, { rows: number; first: string; last: string }>();
  for (const p of prints) {
    const cur = indexByCode.get(p.code) ?? { rows: 0, first: p.date, last: p.date };
    cur.rows++;
    if (p.date < cur.first) cur.first = p.date;
    if (p.date > cur.last) cur.last = p.date;
    indexByCode.set(p.code, cur);
  }
  const summaryDates = summaryRows.map((r) => r.date).sort();
  const priceBytes = history.quotes.length * PRICE_HISTORY_BYTES_PER_ROW;
  const indexBytes = prints.length * INDEX_VALUE_BYTES_PER_ROW;
  const sessionsByYear: Record<string, number> = {};
  for (const s of history.sessions) sessionsByYear[s.date.slice(0, 4)] = (sessionsByYear[s.date.slice(0, 4)] ?? 0) + 1;

  const summary = {
    generatedAt,
    batch: batch.name,
    source: SOURCE,
    mode: replay ? "rejeu de raw/" : "lecture gse.com.gh",
    referential: origin,
    window: { from, to, years },
    table39: { recordsTotal, pagesRead: pages, rawRows: dailyRaw.length, rowsWithoutDateOrCode: dailyRaw.length - daily.length },
    table47: { rows: summaryRows.length, first: summaryDates[0] ?? null, last: summaryDates[summaryDates.length - 1] ?? null },
    prices: {
      rows: history.quotes.length,
      unpricedRows: history.sessions.reduce((n, s) => n + s.unpriced.length, 0),
      noTradeRows: history.quotes.filter((q) => q.noTrade).length,
      suspendedRows: history.quotes.filter((q) => q.suspended).length,
      tickers: history.coverage.length,
      sessions: history.sessions.length,
      first: history.sessions[0]?.date ?? null,
      last: history.sessions[history.sessions.length - 1]?.date ?? null,
      sessionsByYear,
    },
    indices: { rows: prints.length, byCode: Object.fromEntries(indexByCode) },
    sizeEstimate: {
      priceHistoryMb: Math.round((priceBytes / 1_048_576) * 10) / 10,
      indexValuesMb: Math.round((indexBytes / 1_048_576) * 10) / 10,
      totalMb: Math.round(((priceBytes + indexBytes) / 1_048_576) * 10) / 10,
      basis: `${PRICE_HISTORY_BYTES_PER_ROW} o/ligne price_history (mesuré, index compris), ${INDEX_VALUE_BYTES_PER_ROW} o/ligne market_index_values`,
    },
    sqlParts: sql.parts.map((p) => ({ file: p.file, rows: p.rows, bytes: Buffer.byteLength(p.sql) })),
    gaps: {
      missingWeekdays: history.missingWeekdays.length,
      missingWeekdaysList: history.missingWeekdays,
      droppedSessions: history.droppedSessions,
      tickersWithMissingSessions: history.coverage.filter((c) => c.missingSessions > 0).map((c) => ({ ticker: c.ticker, missing: c.missingSessions, sample: c.missingSample })),
    },
    coverage: history.coverage,
    unknownTickers: history.unknownTickers,
    referentialWithoutHistory: tickers ? [...tickers].filter((t) => !history.coverage.some((c) => c.ticker === t)).sort() : [],
    copiedSessions: {
      count: history.copiedSessions.length,
      note: "séances entières recopiées à une autre date (mêmes titres, cours et volumes échangés) : copie écartée, origine gardée",
      rows: history.copiedSessions,
    },
    ambiguousCopies: history.ambiguousCopies,
    excludedAfterReview: excludeSessions,
    duplicates: {
      count: history.duplicates.length,
      changedVsFirstRead: history.duplicates.filter((d) => d.kept !== d.candidates[0]).length,
      note: "même titre et même séance publiés plusieurs fois (ressaisies mal datées) : candidat le plus proche des cours voisins gardé",
      bySession: Object.entries(
        history.duplicates.reduce<Record<string, number>>((acc, d) => ((acc[d.date] = (acc[d.date] ?? 0) + 1), acc), {}),
      ).map(([date, n]) => ({ date, n })),
      rows: history.duplicates,
    },
    orphans: { count: history.orphans.length, note: "cotation isolée à plus de 20 séances de toute autre cotation du titre : NON écrite", rows: history.orphans },
    spikes: { count: history.spikes.length, note: "pics isolés > 25 % entre deux voisins concordants (lignes mal datées) : NON écrits, à relire", rows: history.spikes },
    collarOutliers: { count: history.collarOutliers.length, note: "journalisés, lignes conservées canoniques (même règle que persistPriceQuotes)", rows: history.collarOutliers },
    warnings: [...warnings, ...history.warnings],
  };
  writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ...summary, coverage: undefined, gaps: { ...summary.gaps, missingWeekdaysList: undefined }, collarOutliers: summary.collarOutliers.count, copiedSessions: summary.copiedSessions.rows, duplicates: { count: summary.duplicates.count, changedVsFirstRead: summary.duplicates.changedVsFirstRead }, spikes: summary.spikes.rows, orphans: summary.orphans.rows }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
