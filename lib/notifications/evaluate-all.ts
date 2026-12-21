// Évalue toutes les règles d'alerte contre les cours / indices CANONIQUES en base.
// Jamais de prix inventé. Best-effort : un sous-ensemble qui échoue n'arrête pas les autres.

import { isPrimaryMarket, liveMarketsWith, usesBareSymbolKeys } from "@/lib/markets/registry";
import { marketRank } from "@/lib/markets/company-lookup";
import type { SecondaryMarketCode } from "@/lib/markets/secondary-market";
import { AlertRuleKind, type Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { evaluateActivePriceAlerts } from "../alerts/evaluate-price-alerts";
import { allCompaniesWithMetrics } from "../calc/market-summary-stats";
import { loadCompaniesFullDataset } from "../api/companies-full-dataset";
import { getLatestCanonicalPrices } from "../api/latest-data";
import { getMarketSparkSeriesByTicker } from "../api/market-spark-series";
import { loadNgxScreener } from "../markets/ngx-screener";
import { HEADLINE_INDEX_CODES } from "../markets/index-catalog";
import { emitNotification, flushPendingNotificationEmails } from "./emit";
import {
  alreadyFiredToday,
  civilDateInTimeZone,
  clampDailyMovePct,
  dailyMoveHits,
  fireKey,
  fmtMoneyFor,
  fmtFcfa,
  fmtSignedPct,
  horizonLookbackDays,
  horizonReturnPct,
  isSessionCloseWindow,
  isSessionOpenWindow,
  type AlertExchange,
  alertExchangeOf,
  utcDateDaysAgo,
} from "./logic";
import { getPrefsMap } from "./prefs";
import { amountKey, dedupeKey, dedupeSymbol, sessionDateOf, SIGNAL_REPEAT_WINDOW_DAYS } from "./dedupe";
import {
  type AlertHorizonCode,
  type PrefsSnapshot,
  type SignalEntryParams,
  WATCHLIST_DIVIDEND_WINDOW_DAYS,
} from "./types";
import { priceDivisor, sessionChangePercent } from "@/lib/corporate-actions/adjust";
import { actionsForTicker } from "@/lib/corporate-actions/load";
import { operationDateFromTrade } from "@/lib/corporate-actions/positions";
import { daysUntilExDate, exDateDelayLabel } from "@/lib/watchlist/alerts";

export type AlertEvalSummary = {
  price: { checked: number; triggered: number };
  rules: { checked: number; triggered: number };
  portfolio: { checked: number; triggered: number };
  signals: { checked: number; triggered: number };
  watchlist: { checked: number; triggered: number };
  indices: { checked: number; triggered: number };
  sessions: { triggered: number };
  emailsFlushed: { sent: number; skipped: number };
};

function asRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function numParam(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? n : null;
}

const ALL_EXCHANGES: AlertExchange[] = liveMarketsWith("alerts");
/** Places dont la watchlist notifie un détachement de dividende proche. */
const WATCHLIST_DIVIDEND_EXCHANGES: readonly AlertExchange[] = ["BRVM", "GSE"];

export async function evaluateAllAlerts(options?: {
  tickers?: string[];
  now?: Date;
  skipEmailFlush?: boolean;
  /**
   * Places à évaluer. Défaut : toutes les places qui ouvrent les alertes (BRVM, NGX, GSE ; cron quotidien).
   * `["NGX"]` après l'actualisation des cours NGX : seuils, règles et signaux NGX
   * uniquement — portefeuille, indices phares BRVM, rappels de séance et digest
   * e-mail restent au cron (comportement BRVM inchangé).
   */
  exchanges?: AlertExchange[];
}): Promise<AlertEvalSummary> {
  const now = options?.now ?? new Date();
  const exchanges = options?.exchanges?.length ? [...new Set(options.exchanges)] : ALL_EXCHANGES;
  const withBrvm = exchanges.includes("BRVM");
  const today = civilDateInTimeZone(now);
  const summary: AlertEvalSummary = {
    price: { checked: 0, triggered: 0 },
    rules: { checked: 0, triggered: 0 },
    portfolio: { checked: 0, triggered: 0 },
    signals: { checked: 0, triggered: 0 },
    watchlist: { checked: 0, triggered: 0 },
    indices: { checked: 0, triggered: 0 },
    sessions: { triggered: 0 },
    emailsFlushed: { sent: 0, skipped: 0 },
  };

  try {
    const price = await evaluateActivePriceAlerts(
      options?.tickers?.length || options?.exchanges?.length
        ? {
            ...(options?.tickers?.length ? { tickers: options.tickers } : {}),
            ...(options?.exchanges?.length ? { exchanges } : {}),
          }
        : undefined
    );
    summary.price = { checked: price.checked, triggered: price.triggered };
    await notifyFiredPriceAlerts(price.fired, now);
  } catch (err) {
    console.error("[alerts] price eval:", err instanceof Error ? err.message : err);
  }

  try {
    const rulesPart = await evaluateUserRules({ tickers: options?.tickers, now, today, exchanges });
    summary.rules = rulesPart;
  } catch (err) {
    console.error("[alerts] rules eval:", err instanceof Error ? err.message : err);
  }

  if (withBrvm) {
    // Portefeuilles : lignes BRVM (FCFA), NGX (₦) et GSE (GH₵), évaluées au cron quotidien.
    try {
      const port = await evaluatePortfolioAlerts({ now, today });
      summary.portfolio = port;
    } catch (err) {
      console.error("[alerts] portfolio eval:", err instanceof Error ? err.message : err);
    }
  }

  try {
    const sig = await evaluateSignalAlerts({ now, today, exchanges });
    summary.signals = sig;
  } catch (err) {
    console.error("[alerts] signal eval:", err instanceof Error ? err.message : err);
  }

  try {
    summary.watchlist = await evaluateWatchlistAlerts({ tickers: options?.tickers, now, exchanges });
  } catch (err) {
    console.error("[alerts] watchlist eval:", err instanceof Error ? err.message : err);
  }

  if (withBrvm) {
    // Indices phares BRVM (préférence « Indices ») et rappels de séance BRVM.
    try {
      const idx = await evaluateIndexAlerts({ now, today });
      summary.indices = idx;
    } catch (err) {
      console.error("[alerts] index eval:", err instanceof Error ? err.message : err);
    }

    try {
      summary.sessions.triggered = await evaluateSessionReminders({ now, today });
    } catch (err) {
      console.error("[alerts] session eval:", err instanceof Error ? err.message : err);
    }
  }

  if (withBrvm && !options?.skipEmailFlush && isSessionCloseWindow(now)) {
    try {
      summary.emailsFlushed = await flushPendingNotificationEmails(now);
    } catch (err) {
      console.error("[alerts] email flush:", err instanceof Error ? err.message : err);
    }
  }

  return summary;
}

export async function notifyFiredPriceAlerts(
  fired: Array<{
    id: string;
    userId: string;
    ticker: string;
    direction: "ABOVE" | "BELOW";
    targetPrice: number;
    triggerPrice: number;
    exchange?: AlertExchange;
  }>,
  now = new Date()
): Promise<void> {
  if (fired.length === 0) return;
  const prefsByUser = await getPrefsMap([...new Set(fired.map((f) => f.userId))]);
  for (const item of fired) {
    const prefs = prefsByUser.get(item.userId);
    const dir = item.direction === "ABOVE" ? "≥" : "≤";
    await emitNotification({
      userId: item.userId,
      type: "PRIX",
      title: `${item.ticker} a franchi ${dir} ${fmtMoneyFor(item.exchange, item.targetPrice)}`,
      body: `Dernier cours canonique : ${fmtMoneyFor(item.exchange, item.triggerPrice)}. Ce n'est pas un ordre de bourse.`,
      ticker: item.ticker,
      exchange: item.exchange,
      preferChart: true,
      priceAlertId: item.id,
      dedupePriceAlert: true,
      prefs,
      now,
      payload: {
        direction: item.direction,
        targetPrice: item.targetPrice,
        triggerPrice: item.triggerPrice,
      },
    });
  }
}

type LatestQuote = {
  companyId: string;
  ticker: string;
  exchange: AlertExchange;
  close: number;
  date: Date;
  changePercent: number | null;
};

/**
 * Derniers cours canoniques. `exchanges` : places couvertes (défaut BRVM seule, comportement historique ;
 * les règles utilisateur passent aussi NGX). Le ticker est unique toutes places confondues.
 */
async function loadLatestQuotes(
  tickers?: string[],
  exchanges: AlertExchange[] = ["BRVM"]
): Promise<LatestQuote[]> {
  const companies = await prisma.company.findMany({
    where: {
      isActive: true,
      exchange: { in: exchanges },
      ...(tickers?.length ? { ticker: { in: tickers.map((t) => t.toUpperCase()) } } : {}),
    },
    select: { id: true, ticker: true, exchange: true },
  });
  if (companies.length === 0) return [];
  const prices = await getLatestCanonicalPrices(companies.map((c) => c.id));
  const out: LatestQuote[] = [];
  for (const c of companies) {
    const row = prices.get(c.id);
    if (!row) continue;
    const close = Number(row.closePrice);
    if (!Number.isFinite(close)) continue;
    out.push({
      companyId: c.id,
      ticker: c.ticker,
      exchange: alertExchangeOf(c.exchange),
      close,
      date: row.date,
      changePercent: row.changePercent != null ? Number(row.changePercent) : null,
    });
  }
  return out;
}

async function dailyMove(quote: LatestQuote): Promise<{ change: number | null; close: number }> {
  const actions = await actionsForTicker(quote.ticker, quote.companyId, quote.exchange);
  const date = quote.date.toISOString().slice(0, 10);
  const close = quote.close / priceDivisor(actions, date);
  const prev = await prisma.priceHistory.findFirst({
    where: { companyId: quote.companyId, isCanonical: true, date: { lt: quote.date } },
    orderBy: { date: "desc" },
    select: { closePrice: true, date: true },
  });
  const change = sessionChangePercent(
    prev
      ? { date: prev.date.toISOString().slice(0, 10), close: Number(prev.closePrice) }
      : null,
    { date, close: quote.close },
    quote.changePercent,
    actions
  );
  return { change, close };
}

async function evaluateUserRules(opts: {
  tickers?: string[];
  now: Date;
  today: string;
  exchanges: AlertExchange[];
}): Promise<{ checked: number; triggered: number }> {
  const rules = await prisma.alertRule.findMany({
    where: {
      enabled: true,
      ...(opts.tickers?.length ? { ticker: { in: opts.tickers.map((t) => t.toUpperCase()) } } : {}),
    },
  });
  const result = { checked: rules.length, triggered: 0 };
  if (rules.length === 0) return result;

  const userIds = [...new Set(rules.map((r) => r.userId))];
  const prefsByUser = await getPrefsMap(userIds);
  // Derniers cours des seuls titres suivis par une règle (pas tout le marché) :
  // une ligne par société, calculée en SQL — jamais l'historique complet.
  const ruleTickers = [...new Set(rules.map((r) => r.ticker).filter((t): t is string => Boolean(t)))];
  const quotes = ruleTickers.length ? await loadLatestQuotes(ruleTickers, opts.exchanges) : [];
  const quoteByTicker = new Map(quotes.map((q) => [q.ticker, q]));
  // Société de la règle d'abord (clé sûre depuis la 0.2), ticker pour les règles anciennes sans companyId.
  const quoteByCompany = new Map(quotes.map((q) => [q.companyId, q]));
  const quoteForRule = (rule: { companyId: string | null; ticker: string | null }) =>
    rule.companyId ? quoteByCompany.get(rule.companyId) : rule.ticker ? quoteByTicker.get(rule.ticker) : undefined;

  for (const rule of rules) {
    const prefs = prefsByUser.get(rule.userId) ?? undefined;
    const params = asRecord(rule.params);

    if (rule.kind === AlertRuleKind.DAILY_MOVE && rule.ticker) {
      const quote = quoteForRule(rule);
      if (!quote) continue;
      const threshold = clampDailyMovePct(numParam(params.percent) ?? 5);
      const move = await dailyMove(quote);
      const change = move.change;
      if (change == null || !dailyMoveHits(change, threshold)) continue;
      // Clé par SÉANCE (date du cours), pas par jour civil : le cron du
      // week-end relit la séance de vendredi et ne doit pas la renotifier.
      const session = sessionDateOf(quote.date);
      const key = fireKey(session, "DAILY", rule.ticker, threshold);
      if (alreadyFiredToday(rule.lastFireKey, key)) continue;
      const emitted = await emitNotification({
        userId: rule.userId,
        type: "PRIX",
        title: `${rule.ticker} : variation du jour ${fmtSignedPct(change)}`,
        body:
          isPrimaryMarket(quote.exchange)
            ? `Seuil ${fmtSignedPct(threshold)} (collier BRVM typique ±${7.5} %). Cours ${fmtFcfa(move.close)}.`
            : `Seuil ${fmtSignedPct(threshold)}. Cours ${fmtMoneyFor(quote.exchange, move.close)}.`,
        ticker: rule.ticker,
        exchange: quote.exchange,
        preferChart: true,
        alertRuleId: rule.id,
        prefs,
        now: opts.now,
        payload: { change, threshold, close: move.close, session },
        dedupeKey: dedupeKey("DAILY", rule.id, session),
      });
      if (emitted.created) {
        result.triggered += 1;
        await prisma.alertRule.update({
          where: { id: rule.id },
          data: { lastFiredAt: opts.now, lastFireKey: key },
        });
      }
    }

    if (rule.kind === AlertRuleKind.HORIZON_MOVE && rule.ticker) {
      const quote = quoteForRule(rule);
      if (!quote) continue;
      const horizon = params.horizon === "1M" ? "1M" : "1S";
      const threshold = clampDailyMovePct(numParam(params.percent) ?? 5);
      const lookback = utcDateDaysAgo(opts.now, horizonLookbackDays(horizon as AlertHorizonCode));
      const past = await prisma.priceHistory.findFirst({
        where: {
          companyId: quote.companyId,
          isCanonical: true,
          date: { lte: lookback },
        },
        orderBy: { date: "desc" },
        select: { closePrice: true, date: true },
      });
      if (!past) continue;
      const horizonActions = await actionsForTicker(quote.ticker, quote.companyId, quote.exchange);
      const pastDate = past.date.toISOString().slice(0, 10);
      const quoteDate = quote.date.toISOString().slice(0, 10);
      const pastClose = Number(past.closePrice) / priceDivisor(horizonActions, pastDate);
      const quoteClose = quote.close / priceDivisor(horizonActions, quoteDate);
      const change = sessionChangePercent(
        { date: pastDate, close: Number(past.closePrice) },
        { date: quoteDate, close: quote.close },
        null,
        horizonActions
      );
      if (change == null || !dailyMoveHits(change, threshold)) continue;
      const key = fireKey(quoteDate, "HORIZON", rule.ticker, horizon);
      if (alreadyFiredToday(rule.lastFireKey, key)) continue;
      const emitted = await emitNotification({
        userId: rule.userId,
        type: "PRIX",
        title: `${rule.ticker} : variation ${horizon} ${fmtSignedPct(change)}`,
        body: `Depuis le ${pastDate} (${fmtMoneyFor(quote.exchange, pastClose)}) → ${fmtMoneyFor(quote.exchange, quoteClose)}. Seuil ${fmtSignedPct(threshold)}.`,
        ticker: rule.ticker,
        exchange: quote.exchange,
        preferChart: true,
        alertRuleId: rule.id,
        prefs,
        now: opts.now,
        payload: { change, threshold, horizon, session: quoteDate },
        dedupeKey: dedupeKey("HORIZON", rule.id, horizon, quoteDate),
      });
      if (emitted.created) {
        result.triggered += 1;
        await prisma.alertRule.update({
          where: { id: rule.id },
          data: { lastFiredAt: opts.now, lastFireKey: key },
        });
      }
    }

    if (rule.kind === AlertRuleKind.INDEX_MOVE && rule.indexCode) {
      const threshold = clampDailyMovePct(numParam(params.percent) ?? 1.5);
      const firedKey = await maybeFireIndexMove({
        userId: rule.userId,
        indexCode: rule.indexCode,
        threshold,
        now: opts.now,
        prefs,
        alertRuleId: rule.id,
        lastFireKey: rule.lastFireKey,
        exchanges: opts.exchanges,
      });
      if (firedKey) {
        result.triggered += 1;
        await prisma.alertRule.update({
          where: { id: rule.id },
          data: { lastFiredAt: opts.now, lastFireKey: firedKey },
        });
      }
    }
  }

  return result;
}

async function evaluatePortfolioAlerts(opts: {
  now: Date;
  today: string;
}): Promise<{ checked: number; triggered: number }> {
  const holdings = await prisma.portfolioHolding.findMany({
    include: {
      company: { select: { ticker: true } },
      portfolio: { select: { userId: true } },
    },
  });
  const result = { checked: holdings.length, triggered: 0 };
  if (holdings.length === 0) return result;

  const userIds = [...new Set(holdings.map((h) => h.portfolio.userId))];
  const prefsByUser = await getPrefsMap(userIds);
  // BRVM (FCFA), NGX (₦), GSE (GH₵) : chaque ligne est notifiée dans la devise de sa place.
  const quotes = await loadLatestQuotes(undefined, ALL_EXCHANGES);
  const quoteByCompany = new Map(quotes.map((q) => [q.companyId, q]));

  for (const h of holdings) {
    const userId = h.portfolio.userId;
    const prefs = prefsByUser.get(userId);
    if (!prefs?.portfolioEnabled) continue;
    const quote = quoteByCompany.get(h.companyId);
    if (!quote) continue;

    const move = await dailyMove(quote);
    const change = move.change;
    const threshold = clampDailyMovePct(prefs.portfolioMovePct);
    // Une notification par titre et par SÉANCE (même si le titre est dans
    // plusieurs portefeuilles, et même si le cron repasse le week-end).
    const session = sessionDateOf(quote.date);
    if (change != null && dailyMoveHits(change, threshold)) {
      const emitted = await emitNotification({
        userId,
        type: "PORTEFEUILLE",
        title: `${h.company.ticker} (ligne) : ${fmtSignedPct(change)} aujourd'hui`,
        body: `Variation ≥ ${fmtSignedPct(threshold)} sur une position. Cours ${fmtMoneyFor(quote.exchange, move.close)}.`,
        ticker: h.company.ticker,
        href: "/portefeuille",
        prefs,
        now: opts.now,
        payload: { change, threshold, kind: "holding_move", session },
        dedupeKey: dedupeKey("PF_MOVE", dedupeSymbol(quote.exchange, h.company.ticker), session),
      });
      if (emitted.created) result.triggered += 1;
    }

    const positionActions = await actionsForTicker(h.company.ticker, h.companyId, quote.exchange);
    const positionBasis = operationDateFromTrade({
      tradedAt: (h.buyDate ?? h.createdAt).toISOString(),
      notes: h.notes,
    });
    const positionFactor = priceDivisor(positionActions, positionBasis);
    const quoteFactor = priceDivisor(positionActions, quote.date.toISOString().slice(0, 10));
    const comparableClose = quote.close / quoteFactor;
    const target = h.targetPrice != null ? Number(h.targetPrice) / positionFactor : null;
    const stop = h.stopPrice != null ? Number(h.stopPrice) / positionFactor : null;
    // Objectif / stop : une seule fois par niveau saisi (nouvelle valeur = nouvelle alerte).
    if (target != null && comparableClose >= target) {
      const emitted = await emitNotification({
        userId,
        type: "PORTEFEUILLE",
        title: `${h.company.ticker} : objectif ${fmtMoneyFor(quote.exchange, target)} atteint`,
        body: `Cours ${fmtMoneyFor(quote.exchange, comparableClose)}. Ce n'est pas un ordre de vente automatique.`,
        ticker: h.company.ticker,
        href: "/portefeuille",
        prefs,
        now: opts.now,
        payload: { kind: "target", target, close: comparableClose, session },
        dedupeKey: dedupeKey("PF_TARGET", dedupeSymbol(quote.exchange, h.company.ticker), amountKey(target)),
      });
      if (emitted.created) result.triggered += 1;
    }
    if (stop != null && comparableClose <= stop) {
      const emitted = await emitNotification({
        userId,
        type: "PORTEFEUILLE",
        title: `${h.company.ticker} : stop ${fmtMoneyFor(quote.exchange, stop)} atteint`,
        body: `Cours ${fmtMoneyFor(quote.exchange, comparableClose)}. Ce n'est pas un ordre de vente automatique.`,
        ticker: h.company.ticker,
        href: "/portefeuille",
        prefs,
        now: opts.now,
        payload: { kind: "stop", stop, close: comparableClose, session },
        dedupeKey: dedupeKey("PF_STOP", dedupeSymbol(quote.exchange, h.company.ticker), amountKey(stop)),
      });
      if (emitted.created) result.triggered += 1;
    }
  }

  return result;
}

/**
 * Titres suivis (★) : gros mouvement du jour et détachement de dividende proche.
 * Pilotées par les préférences `watchlistEnabled` / `watchlistMovePct`. Une
 * notification par titre et par séance (mouvement) ou par dividende.
 */
async function evaluateWatchlistAlerts(opts: {
  tickers?: string[];
  now: Date;
  exchanges: AlertExchange[];
}): Promise<{ checked: number; triggered: number }> {
  const items = await prisma.watchlistItem.findMany({
    where: opts.tickers?.length ? { ticker: { in: opts.tickers.map((t) => t.toUpperCase()) } } : {},
    select: { userId: true, companyId: true, ticker: true },
  });
  const result = { checked: items.length, triggered: 0 };
  if (items.length === 0) return result;

  const prefsByUser = await getPrefsMap([...new Set(items.map((i) => i.userId))]);
  const watched = [...new Set(items.map((i) => i.ticker))];
  const quotes = await loadLatestQuotes(watched, opts.exchanges);
  // Clé = société (un ETI NGX et un ETI GSE sont deux lignes de watchlist distinctes).
  const quoteByCompany = new Map(quotes.map((q) => [q.companyId, q]));

  const moveByCompany = new Map<string, { change: number | null; close: number }>();
  for (const q of quotes) moveByCompany.set(q.companyId, await dailyMove(q));

  // Dividendes canoniques dont le détachement approche : BRVM et GSE (dividendes et dates de
  // détachement en base). NGX : pas de dates de détachement fiables, comportement inchangé.
  const brvmCompanyIds = quotes.filter((q) => WATCHLIST_DIVIDEND_EXCHANGES.includes(q.exchange)).map((q) => q.companyId);
  const horizon = new Date(opts.now.getTime() + (WATCHLIST_DIVIDEND_WINDOW_DAYS + 1) * 86_400_000);
  const dividends = brvmCompanyIds.length
    ? await prisma.dividend.findMany({
        where: {
          companyId: { in: brvmCompanyIds },
          isCanonical: true,
          exDate: { gte: utcDateDaysAgo(opts.now, 1), lte: horizon },
        },
        select: { companyId: true, year: true, amount: true, exDate: true },
      })
    : [];
  const dividendsByCompany = new Map<string, typeof dividends>();
  for (const d of dividends) {
    const list = dividendsByCompany.get(d.companyId) ?? [];
    list.push(d);
    dividendsByCompany.set(d.companyId, list);
  }

  for (const item of items) {
    const prefs = prefsByUser.get(item.userId);
    if (!prefs?.watchlistEnabled) continue;
    const quote = quoteByCompany.get(item.companyId);
    if (!quote) continue;

    const move = moveByCompany.get(item.companyId);
    const threshold = clampDailyMovePct(prefs.watchlistMovePct);
    if (move?.change != null && dailyMoveHits(move.change, threshold)) {
      const session = sessionDateOf(quote.date);
      const emitted = await emitNotification({
        userId: item.userId,
        type: "PRIX",
        title: `${item.ticker} (suivi) : ${fmtSignedPct(move.change)} aujourd'hui`,
        body: `Titre de votre liste, variation ≥ ${fmtSignedPct(threshold)}. Cours ${fmtMoneyFor(quote.exchange, move.close)}.`,
        ticker: item.ticker,
        exchange: quote.exchange,
        prefs,
        now: opts.now,
        payload: { kind: "watchlist_move", change: move.change, threshold, close: move.close, session },
        dedupeKey: dedupeKey("WL_MOVE", dedupeSymbol(quote.exchange, item.ticker), session),
      });
      if (emitted.created) result.triggered += 1;
    }

    for (const d of dividendsByCompany.get(quote.companyId) ?? []) {
      const days = daysUntilExDate(d.exDate, opts.now);
      if (days == null || !d.exDate) continue;
      const amount = Number(d.amount);
      const exDay = d.exDate.toISOString().slice(0, 10);
      const emitted = await emitNotification({
        userId: item.userId,
        type: "PRIX",
        title: `${item.ticker} (suivi) : détachement du dividende ${exDateDelayLabel(days)}`,
        body: `Dividende exercice ${d.year} : ${fmtMoneyFor(quote.exchange, amount)} par action, détachement le ${exDay}.`,
        ticker: item.ticker,
        exchange: quote.exchange,
        prefs,
        now: opts.now,
        allowSameText: true,
        payload: { kind: "watchlist_dividend", year: d.year, amount, exDate: exDay },
        dedupeKey: dedupeKey("WL_DIV", dedupeSymbol(quote.exchange, item.ticker), d.year, exDay),
      });
      if (emitted.created) result.triggered += 1;
    }
  }

  return result;
}

async function evaluateSignalAlerts(opts: {
  now: Date;
  today: string;
  exchanges: AlertExchange[];
}): Promise<{ checked: number; triggered: number }> {
  const rules = await prisma.alertRule.findMany({
    where: { enabled: true, kind: AlertRuleKind.SIGNAL_ENTRY, ticker: { not: null } },
  });
  const holdings = await prisma.portfolioHolding.findMany({
    include: { company: { select: { ticker: true } }, portfolio: { select: { userId: true } } },
  });
  // Watchlist (★) : entrée en ACHAT / ACHAT FORT notifiée sans règle explicite
  // (réglage « Ma liste » activé ; signal par défaut = ACHAT FORT).
  const watchlistRows = await prisma.watchlistItem
    .findMany({ select: { userId: true, companyId: true, ticker: true } })
    .catch(() => [] as Array<{ userId: string; companyId: string | null; ticker: string }>);

  // Entrées brutes (utilisateur, ticker, société) : le ticker seul n'est pas unique entre places
  // (ETI, TOTAL existent à la NGX et à la GSE) ; la société (companyId) est la clé sûre.
  type Entry = { userId: string; ticker: string; companyId: string | null; kind: "rule" | "holding" | "watchlist"; ruleId?: string };
  const entries: Entry[] = [];
  for (const r of rules) {
    if (r.ticker) entries.push({ userId: r.userId, ticker: r.ticker, companyId: r.companyId ?? null, kind: "rule", ruleId: r.id });
  }
  for (const h of holdings) {
    entries.push({ userId: h.portfolio.userId, ticker: h.company.ticker, companyId: h.companyId ?? null, kind: "holding" });
  }
  for (const w of watchlistRows) {
    entries.push({ userId: w.userId, ticker: w.ticker, companyId: w.companyId ?? null, kind: "watchlist" });
  }

  const result = { checked: 0, triggered: 0 };
  if (entries.length === 0) return result;

  // Place de chaque titre suivi. Bornée aux places demandées : un homonyme d'une autre place
  // (ETI GSE) ne doit pas écraser la place d'un ticker suivi (ETI NGX).
  const placed = await prisma.company.findMany({
    where: { ticker: { in: [...new Set(entries.map((e) => e.ticker))] }, exchange: { in: opts.exchanges } },
    select: { id: true, ticker: true, exchange: true },
  });
  const placedById = new Map(placed.map((c) => [c.id, c] as const));
  const placedByTicker = new Map<string, typeof placed>();
  for (const c of placed) placedByTicker.set(c.ticker, [...(placedByTicker.get(c.ticker) ?? []), c]);
  /** Société d'une entrée : companyId d'abord ; sans lui (règle ancienne), la place primaire puis l'ordre du registre. */
  const resolve = (entry: Entry) => {
    if (entry.companyId) return placedById.get(entry.companyId);
    const same = placedByTicker.get(entry.ticker) ?? [];
    return [...same].sort((a, b) => marketRank(a.exchange) - marketRank(b.exchange))[0];
  };

  type Watched = { ticker: string; exchange: AlertExchange; users: Set<string> };
  const watchers = new Map<string, Watched>(); // companyId -> suivi
  const explicit = new Set<string>(); // userId|companyId suivis par règle ou ligne de portefeuille
  const watchlistUsers = new Set<string>(); // userId|companyId présents dans la watchlist
  const ruleCompany = new Map<string, string>(); // ruleId -> companyId
  for (const entry of entries) {
    const company = resolve(entry);
    if (!company) continue; // place non demandée (ex. NGX seule après l'actualisation NGX)
    const watched = watchers.get(company.id) ?? {
      ticker: company.ticker,
      exchange: alertExchangeOf(company.exchange),
      users: new Set<string>(),
    };
    watched.users.add(entry.userId);
    watchers.set(company.id, watched);
    const key = `${entry.userId}|${company.id}`;
    if (entry.kind === "watchlist") watchlistUsers.add(key);
    else explicit.add(key);
    if (entry.ruleId) ruleCompany.set(entry.ruleId, company.id);
  }
  const watchlistOnly = new Set([...watchlistUsers].filter((k) => !explicit.has(k)));

  result.checked = watchers.size;
  if (watchers.size === 0) return result;
  const watchedExchanges = new Set([...watchers.values()].map((w) => w.exchange));

  // Signal et score par (place, ticker). BRVM : jeu de données BRVM ; places secondaires
  // (NGX, GSE) : screener de la place (signal technique, comme la BRVM ; note de la place à côté).
  const bySymbol = new Map<string, { label: string; score: number; stage?: string }>();
  const symbolKey = (exchange: string, ticker: string) => `${exchange}:${ticker}`;
  if (watchedExchanges.has("BRVM")) {
    const [dataset, spark] = await Promise.all([
      loadCompaniesFullDataset(),
      getMarketSparkSeriesByTicker().catch(() => ({})),
    ]);
    for (const { co, metrics: m } of allCompaniesWithMetrics(dataset, spark)) {
      bySymbol.set(symbolKey("BRVM", co.ticker), { label: m.signal.label, score: m.score, stage: m.signalStage });
    }
  }
  for (const place of watchedExchanges) {
    if (isPrimaryMarket(place)) continue;
    const screener = await loadNgxScreener({ market: place as SecondaryMarketCode }).catch(() => null);
    for (const row of screener?.rows ?? []) {
      const signal = row.technical?.signal;
      if (signal && row.overall != null)
        bySymbol.set(symbolKey(place, row.ticker), { label: signal.label, score: row.overall, stage: row.technical?.stage });
    }
  }
  const prefsByUser = await getPrefsMap([...new Set([...watchers.values()].flatMap((w) => [...w.users]))]);

  for (const [companyId, watched] of watchers) {
    const { ticker, exchange } = watched;
    const m = bySymbol.get(symbolKey(exchange, ticker));
    if (!m) continue;
    const label = m.label;
    const score = m.score;
    const isStrong = label === "ACHAT FORT" || label === "ACHAT";
    if (!isStrong) continue;

    for (const userId of watched.users) {
      const prefs = prefsByUser.get(userId);
      if (!prefs?.signalEnabled) continue;
      if (watchlistOnly.has(`${userId}|${companyId}`) && !prefs.watchlistEnabled) continue;
      const rule = rules.find((r) => r.userId === userId && ruleCompany.get(r.id) === companyId);
      const params = rule ? (asRecord(rule.params) as SignalEntryParams) : { signal: "ACHAT FORT" as const };
      const wanted = params.signal ?? "ACHAT FORT";
      if (wanted === "ACHAT FORT" && label !== "ACHAT FORT") continue;
      if (params.minScore != null && score < params.minScore) continue;

      // Clé de règle : ticker nu pour BRVM et NGX (clés déjà en base inchangées), place préfixée sinon.
      const key = fireKey(opts.today, dedupeSymbol(exchange, ticker), label.replace(/\s+/g, "_"));
      if (rule && alreadyFiredToday(rule.lastFireKey, key)) continue;

      // « Entre en » : on ne renotifie pas un signal inchangé. Si la dernière
      // alerte signal de ce titre (fenêtre de 30 j) porte déjà ce libellé,
      // l'information n'est pas nouvelle. Les alertes d'une place à clés préfixées
      // (GSE) portent `payload.exchange` : l'homonyme d'une autre place n'est pas lu.
      const last = await prisma.notificationEvent.findFirst({
        where: {
          userId,
          type: "SIGNAUX",
          ticker,
          createdAt: { gte: new Date(opts.now.getTime() - SIGNAL_REPEAT_WINDOW_DAYS * 86_400_000) },
          ...(usesBareSymbolKeys(exchange) ? {} : { payload: { path: ["exchange"], equals: exchange } }),
        },
        orderBy: { createdAt: "desc" },
        select: { payload: true },
      });
      if (last && asRecord(last.payload ?? null).signal === label) continue;

      const emitted = await emitNotification({
        userId,
        type: "SIGNAUX",
        title: `${ticker} entre en ${label}`,
        body: `Signal technique ${label}${m.stage === "early" ? " précoce (tendance de fond pas encore confirmée)" : ""}. Score qualité ${score}/100. Une seule alerte signal par titre et par jour. Ce n'est pas un conseil personnalisé.`,
        ticker,
        exchange,
        alertRuleId: rule?.id ?? null,
        prefs,
        now: opts.now,
        payload: { signal: label, score, stage: m.stage ?? null, ...(usesBareSymbolKeys(exchange) ? {} : { exchange }) },
        dedupeKey: dedupeKey("SIGNAL", dedupeSymbol(exchange, ticker), label, opts.today),
      });
      if (emitted.created) {
        result.triggered += 1;
        if (rule) {
          await prisma.alertRule.update({
            where: { id: rule.id },
            data: { lastFiredAt: opts.now, lastFireKey: key },
          });
        }
      }
    }
  }

  return result;
}

async function latestIndexChange(
  code: string
): Promise<{ value: number; change: number; exchange: AlertExchange; session: string } | null> {
  const index = await prisma.marketIndex.findUnique({
    where: { code },
    select: { id: true, exchange: true },
  });
  if (!index) return null;
  const exchange = alertExchangeOf(index.exchange);
  const latest = await prisma.marketIndexValue.findFirst({
    where: { marketIndexId: index.id, isCanonical: true, date: { lte: new Date() } },
    orderBy: { date: "desc" },
  });
  if (!latest) return null;
  const value = Number(latest.value);
  const session = sessionDateOf(latest.date);
  if (latest.changePercent != null && Number.isFinite(Number(latest.changePercent))) {
    return { value, change: Number(latest.changePercent), exchange, session };
  }
  const prev = await prisma.marketIndexValue.findFirst({
    where: { marketIndexId: index.id, isCanonical: true, date: { lt: latest.date } },
    orderBy: { date: "desc" },
  });
  if (!prev) return null;
  const change = horizonReturnPct(Number(prev.value), value);
  return change == null ? null : { value, change, exchange, session };
}

/** Renvoie la clé de séance si une notification a été créée, sinon null. */
async function maybeFireIndexMove(input: {
  userId: string;
  indexCode: string;
  threshold: number;
  now: Date;
  prefs?: PrefsSnapshot;
  alertRuleId?: string;
  lastFireKey?: string | null;
  /** Places couvertes par ce passage (défaut : toutes). */
  exchanges?: AlertExchange[];
}): Promise<string | null> {
  const snap = await latestIndexChange(input.indexCode);
  if (!snap) return null;
  if (input.exchanges && !input.exchanges.includes(snap.exchange)) return null;
  if (!dailyMoveHits(snap.change, input.threshold)) return null;
  // Séance de l'indice (pas le jour civil) ; clé commune règle + préférence :
  // un utilisateur qui a les deux ne reçoit qu'une notification.
  const key = fireKey(snap.session, "INDEX", input.indexCode);
  if (alreadyFiredToday(input.lastFireKey, key)) return null;
  const emitted = await emitNotification({
    userId: input.userId,
    type: "INDICES",
    title: `${input.indexCode} : ${fmtSignedPct(snap.change)}`,
    body: `Variation ≥ ${fmtSignedPct(input.threshold)}. Niveau ${snap.value.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}.`,
    indexCode: input.indexCode,
    exchange: snap.exchange,
    alertRuleId: input.alertRuleId ?? null,
    prefs: input.prefs,
    now: input.now,
    payload: { change: snap.change, value: snap.value, threshold: input.threshold, session: snap.session },
    dedupeKey: dedupeKey("INDEX", input.indexCode, snap.session),
  });
  return emitted.created ? key : null;
}

async function evaluateIndexAlerts(opts: {
  now: Date;
  today: string;
}): Promise<{ checked: number; triggered: number }> {
  const prefsRows = await prisma.notificationPreference.findMany({
    where: { indexEnabled: true },
    select: { userId: true, indexMovePct: true },
  });
  const result = { checked: prefsRows.length * HEADLINE_INDEX_CODES.length, triggered: 0 };
  if (prefsRows.length === 0) return result;
  const prefsByUser = await getPrefsMap(prefsRows.map((r) => r.userId));

  for (const row of prefsRows) {
    const prefs = prefsByUser.get(row.userId);
    const threshold = clampDailyMovePct(Number(row.indexMovePct));
    for (const code of HEADLINE_INDEX_CODES) {
      const fired = await maybeFireIndexMove({
        userId: row.userId,
        indexCode: code,
        threshold,
        now: opts.now,
        prefs,
      });
      if (fired) result.triggered += 1;
    }
  }
  return result;
}

async function evaluateSessionReminders(opts: { now: Date; today: string }): Promise<number> {
  const open = isSessionOpenWindow(opts.now);
  const close = isSessionCloseWindow(opts.now);
  if (!open && !close) return 0;

  const users = await prisma.notificationPreference.findMany({
    where: { sessionReminders: true, portfolioEnabled: true },
    select: { userId: true },
  });
  if (users.length === 0) return 0;
  const prefsByUser = await getPrefsMap(users.map((u) => u.userId));
  const kind = open ? "open" : "close";
  const title = open ? "Ouverture de séance BRVM" : "Clôture de séance BRVM";
  const body = open
    ? "Rappel : la séance BRVM ouvre vers 9h00 (Abidjan). Pensez à vérifier vos lignes — ce n'est pas un conseil d'investissement."
    : "Rappel : la séance BRVM clôture vers 15h30 (Abidjan). Revue de portefeuille facultative — ce n'est pas un conseil d'investissement.";

  let triggered = 0;
  for (const u of users) {
    const emitted = await emitNotification({
      userId: u.userId,
      type: "SYSTEME",
      title,
      body,
      href: "/portefeuille",
      prefs: prefsByUser.get(u.userId),
      now: opts.now,
      payload: { kind: `session_${kind}` },
      dedupeKey: dedupeKey("SESSION", kind, opts.today),
      // Rappel quotidien volontaire : même texte chaque jour, une fois par jour.
      allowSameText: true,
    });
    if (emitted.created) triggered += 1;
  }
  return triggered;
}
