// GSE (phase 1.2) — DRY-RUN de la séance du jour : lit gse.com.gh et affiche ce
// que le cron écrirait (cours, séances sans échange, indices, ETF, taux EUR→GHS,
// collier). N'écrit RIEN en base.
//
//   npm run gse:dry-run                         # dernière séance, sortie lisible
//   npm run gse:dry-run -- --sessions=all       # toutes les séances complètes de la fenêtre (~5)
//   npm run gse:dry-run -- --out=/chemin        # + apply.sql / rollback.sql / verify.sql / summary.json
//   npm run gse:dry-run -- --json               # résumé JSON seul
//
// Requêtes : page « Trading and Data » + tables 39 et 47 (+ page des sociétés
// sans base), robots.txt et délai de 2 s respectés ; open.er-api.com pour le taux.
// Avec DATABASE_URL : lectures SELECT seulement (sociétés GSE, dernières clôtures).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchEurCrossRate, indicativeFcfaFromEurCross } from "../../lib/markets/fx";
import { loadGseReferential } from "../../lib/ingestion/gse/load";
import { gseIndexLevelQuotes, planGseLiquidityUpdates, prepareGseSession } from "../../lib/ingestion/gse/prepare";
import { isGseMarketStatCode } from "../../lib/ingestion/gse/market-summary";
import { buildGseSessionSql } from "../../lib/ingestion/gse/session-sql";
import { collarConfigForExchange, filterCanonicalByCollar } from "../../lib/ingestion/price-collar";
import { reconcilePriceBatch } from "../../lib/ingestion/reconciliation";
import { planGseCompany } from "../../lib/ingestion/run-gse-referential";

function arg(name: string): string | undefined {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

type CompanyLite = { id: string; ticker: string; profileMeta: unknown; isActive?: boolean };

async function loadCompanies(daily: Parameters<typeof loadGseReferential>[0]): Promise<{
  companies: CompanyLite[];
  previous: Map<string, { date: string; closePrice: number }>;
  origin: string;
}> {
  if (process.env.DATABASE_URL) {
    // Lecture seule.
    const { PrismaClient } = await import("@prisma/client");
    const db = new PrismaClient();
    try {
      const companies = await db.company.findMany({
        where: { exchange: "GSE" },
        select: { id: true, ticker: true, profileMeta: true, isActive: true },
      });
      const rows = await db.$queryRaw<Array<{ ticker: string; date: string; close: number }>>`
        SELECT DISTINCT ON (c.ticker) c.ticker, ph.date::text AS date, ph.close_price::float8 AS close
        FROM price_history ph JOIN companies c ON c.id = ph.company_id
        WHERE c.exchange = 'GSE' AND ph.is_canonical = true
        ORDER BY c.ticker, ph.date DESC`;
      return {
        companies,
        previous: new Map(rows.map((r) => [r.ticker, { date: r.date.slice(0, 10), closePrice: Number(r.close) }])),
        origin: "base (SELECT)",
      };
    } finally {
      await db.$disconnect();
    }
  }
  const ref = await loadGseReferential(daily);
  return {
    companies: ref.securities.map((s) => {
      const plan = planGseCompany(s);
      return { id: `dry:${plan.ticker}`, ticker: plan.ticker, profileMeta: plan.profileMeta, isActive: plan.isActive };
    }),
    previous: new Map(),
    origin: "référentiel gse.com.gh (sans base)",
  };
}

async function main() {
  const out = arg("out");
  const json = process.argv.includes("--json");
  const allSessions = arg("sessions") === "all";
  const now = new Date();

  const { data, built, prints } = await prepareGseSession({ mode: "daily", now });
  const warnings = [...data.warnings, ...built.warnings];
  const sessions = allSessions ? built.sessions.map((s) => s.date) : built.latestSession ? [built.latestSession] : [];
  const quotes = built.quotes.filter((q) => sessions.includes(q.date));
  const keptPrints = allSessions ? prints : prints.filter((p) => p.date === prints.map((x) => x.date).sort().pop());

  const { companies, previous, origin } = await loadCompanies({ daily: data.daily });
  const known = new Set(companies.map((c) => c.ticker));
  const unknown = [...new Set(quotes.filter((q) => !known.has(q.ticker)).map((q) => q.ticker))];
  const persistable = quotes.filter((q) => known.has(q.ticker));

  // Collier GSE : contre la dernière clôture en base, sinon contre la séance précédente de la fenêtre.
  const window = built.quotes.filter((q) => known.has(q.ticker));
  const { reconciled } = reconcilePriceBatch(window);
  const collar = filterCanonicalByCollar(reconciled, {
    previousByTicker: previous,
    rawQuotes: window,
    config: collarConfigForExchange("GSE"),
  });
  const collarRejected = collar.rejected.filter((r) => sessions.includes(r.date));

  const fx = await fetchEurCrossRate("GHS", now);
  const liquidity = planGseLiquidityUpdates(companies, quotes);
  const etfs = gseIndexLevelQuotes(companies, quotes);

  const perSession = built.sessions
    .filter((s) => sessions.includes(s.date))
    .map((s) => ({
      ...s,
      noTradeTickers: quotes.filter((q) => q.date === s.date && q.noTrade).map((q) => q.ticker),
      suspendedTickers: quotes.filter((q) => q.date === s.date && q.suspended).map((q) => q.ticker),
    }));
  const summary = {
    generatedAt: now.toISOString(),
    source: "Ghana Stock Exchange (gse.com.gh) — tables 39 et 47",
    companiesFrom: origin,
    table39: { requested: data.dailyRequested, received: data.dailyReceived, recordsTotal: data.dailyTotal },
    windowSessions: built.sessions.map((s) => `${s.date} (${s.rows})`),
    droppedSessions: built.droppedSessions,
    latestSession: built.latestSession,
    sessions: perSession,
    wouldWrite: {
      priceRows: persistable.length,
      noTradeRows: persistable.filter((q) => q.noTrade).length,
      tradedRows: persistable.filter((q) => !q.noTrade).length,
      indexValues: keptPrints.length,
      fxRate: fx ? 1 : 0,
      liquidityFlags: liquidity.length,
    },
    unknownTickers: unknown,
    collarRejected,
    indices: keptPrints.map((p) => ({ ...p, stat: isGseMarketStatCode(p.code) })),
    indexLevelInstruments: etfs.map((q) => ({
      ticker: q.ticker,
      date: q.date,
      close: q.closePrice,
      volume: q.volume,
      noTrade: q.noTrade,
      fcfaIndicative: fx ? indicativeFcfaFromEurCross(q.closePrice, fx.perEur) : null,
    })),
    fx: fx ? { ...fx, fcfaPerGhs: Math.round((655.957 / fx.perEur) * 100) / 100 } : null,
    topMoves: persistable
      .filter((q) => !q.noTrade && q.changePercent != null && q.changePercent !== 0)
      .sort((a, b) => Math.abs(b.changePercent!) - Math.abs(a.changePercent!))
      .slice(0, 8)
      .map((q) => ({ ticker: q.ticker, date: q.date, close: q.closePrice, changePercent: q.changePercent, volume: q.volume })),
    warnings,
  };

  if (json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`GSE dry-run — ${summary.source}`);
    console.log(`Fenêtre lue : ${summary.windowSessions.join(", ")} · écartées : ${built.droppedSessions.map((d) => `${d.date} (${d.reason})`).join(", ") || "aucune"}`);
    for (const s of perSession) {
      console.log(`\nSéance ${s.date} : ${s.rows} lignes, ${s.quotes} cours, ${s.noTrade} sans échange, ${s.suspended} suspendu(s)`);
      console.log(`  Sans échange : ${s.noTradeTickers.join(", ") || "-"}`);
      if (s.unpriced.length) console.log(`  Sans cours (écartés) : ${s.unpriced.join(", ")}`);
    }
    console.log("\nIndices :");
    for (const p of summary.indices) console.log(`  ${p.date} ${p.code.padEnd(9)} ${p.value}${p.changePercent != null ? ` (${p.changePercent > 0 ? "+" : ""}${p.changePercent} %)` : ""}${p.volume != null ? ` · volume ${p.volume}` : ""}`);
    console.log(`ETF (niveau indice) : ${summary.indexLevelInstruments.map((e) => `${e.ticker} ${e.close} GH₵ (~${e.fcfaIndicative ?? "N/D"} FCFA)`).join(", ") || "-"}`);
    console.log(`Taux : ${fx ? `1 EUR = ${fx.perEur} GH₵ (${fx.source}, ${fx.date}) → 1 GH₵ ≈ ${summary.fx!.fcfaPerGhs} FCFA indicatif` : "indisponible"}`);
    console.log(`Écriture prévue : ${JSON.stringify(summary.wouldWrite)}`);
    if (unknown.length) console.log(`Tickers inconnus (ignorés) : ${unknown.join(", ")}`);
    if (collarRejected.length) console.log(`Hors collier : ${collarRejected.map((r) => `${r.ticker} ${r.previousClose}→${r.closePrice}`).join(", ")}`);
    for (const w of warnings) console.warn(`⚠ ${w}`);
  }

  if (out) {
    mkdirSync(out, { recursive: true });
    const sql = buildGseSessionSql({
      quotes: persistable,
      prints: keptPrints,
      fx,
      liquidity: liquidity.map((l) => ({ ticker: l.ticker, liquidity: l.liquidity })),
      generatedAt: now.toISOString(),
    });
    writeFileSync(join(out, "apply.sql"), sql.apply);
    writeFileSync(join(out, "rollback.sql"), sql.rollback);
    writeFileSync(join(out, "verify.sql"), sql.verify);
    writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2));
    console.log(`\nSQL écrit dans ${out} (apply.sql, rollback.sql, verify.sql, summary.json) — rien n'a été appliqué.`);
  }
}

main().catch((err) => {
  console.error("❌", err);
  process.exitCode = 1;
});
