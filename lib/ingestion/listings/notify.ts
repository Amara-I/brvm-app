// Alertes « liste officielle » au propriétaire (ajout t435u).
//
// Deux canaux existants, rien de nouveau à configurer :
// 1. `sendIngestionAlert` : logs Vercel + webhook `INGESTION_ALERT_WEBHOOK_URL`
//    (Slack / Discord / Teams) s'il est défini ;
// 2. e-mail aux administrateurs (`ADMIN_EMAILS`, et `ALERT_EMAIL_TO`) via le
//    transporteur déjà en place (SMTP_* / EMAIL_FROM), comme la veille de taille
//    de base. Désactivable : `LISTING_ALERT_EMAIL=false`.
// Les événements sont des transitions (une absence, un seuil, une création) :
// relancer le cron le même jour ne renvoie pas les mêmes alertes.

import { parseAdminEmails } from "@/lib/auth/admin-emails";
import { BRAND_NAME } from "@/lib/theme/brand";
import { MARKET_REGISTRY, type MarketCode } from "@/lib/markets/registry";
import { sendIngestionAlert, type AlertSeverity } from "../alerts";
import type { ListingEvent, ListingEventKind } from "./listing-watch";

type EnvMap = Record<string, string | undefined>;

const KIND_LABEL: Record<ListingEventKind, string> = {
  created: "Nouvelle cotation — fiche de base créée",
  added_not_created: "Nouveau symbole — fiche NON créée",
  renamed: "Changement de symbole probable",
  missing: "Absent de la liste officielle",
  delist_probable: "Radiation / suspension probable",
  reappeared: "De retour dans la liste officielle",
};

const KIND_ORDER: ListingEventKind[] = ["created", "added_not_created", "renamed", "delist_probable", "missing", "reappeared"];

export function listingAlertSeverity(events: readonly ListingEvent[]): AlertSeverity {
  if (events.some((e) => e.kind === "added_not_created" || e.kind === "renamed" || e.kind === "delist_probable")) {
    return "warning";
  }
  return "info";
}

export function formatListingEvents(market: MarketCode, events: readonly ListingEvent[]): { title: string; lines: string[] } {
  const lines: string[] = [];
  for (const kind of KIND_ORDER) {
    const rows = events.filter((e) => e.kind === kind);
    if (rows.length === 0) continue;
    lines.push(`${KIND_LABEL[kind]} (${rows.length})`);
    for (const e of rows) {
      lines.push(`- ${e.ticker}${e.name ? ` — ${e.name}` : ""}${e.detail ? ` : ${e.detail}` : ""}`);
    }
  }
  const label = MARKET_REGISTRY[market].label;
  return { title: `${label} — liste officielle : ${events.length} changement(s)`, lines };
}

export function listingAlertRecipients(env: EnvMap = process.env): string[] {
  return [...new Set([...parseAdminEmails(env.ADMIN_EMAILS), ...parseAdminEmails(env.ALERT_EMAIL_TO)])];
}

export interface NotifyListingOptions {
  env?: EnvMap;
  /** Injection pour les tests (évite l'import du transporteur mail). */
  sendEmail?: (input: { to: string; subject: string; html: string; text: string }) => Promise<{ ok: boolean }>;
  emailConfigured?: (env: EnvMap) => boolean;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Envoie les événements d'une place (best-effort : ne fait jamais échouer l'ingestion). */
export async function notifyListingEvents(
  market: MarketCode,
  events: readonly ListingEvent[],
  options: NotifyListingOptions = {},
): Promise<{ alerted: boolean; emailed: number }> {
  if (events.length === 0) return { alerted: false, emailed: 0 };
  const { title, lines } = formatListingEvents(market, events);
  const source = MARKET_REGISTRY[market].listingWatch.officialListUrl;
  await sendIngestionAlert({ severity: listingAlertSeverity(events), title, message: `${lines.join("\n")}\nSource : ${source}` });

  const env = options.env ?? process.env;
  const off = env.LISTING_ALERT_EMAIL?.trim().toLowerCase();
  if (off === "false" || off === "0") return { alerted: true, emailed: 0 };
  const recipients = listingAlertRecipients(env);
  if (recipients.length === 0) return { alerted: true, emailed: 0 };
  try {
    const mail = options.sendEmail
      ? { send: options.sendEmail, configured: options.emailConfigured ?? (() => true) }
      : await import("@/lib/auth/email").then((m) => ({ send: m.sendAppEmail, configured: m.isEmailConfigured }));
    if (!mail.configured(env)) return { alerted: true, emailed: 0 };
    const text = [...lines, "", `Source : ${source}`, "Aucune société n'est désactivée automatiquement : confirmer par communiqué officiel."].join("\n");
    const html = `<p><strong>${escapeHtml(title)}</strong></p><pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`;
    let emailed = 0;
    for (const to of recipients) {
      const result = await mail.send({ to, subject: `${BRAND_NAME} — ${title}`, html, text });
      if (result.ok) emailed++;
    }
    return { alerted: true, emailed };
  } catch (err) {
    console.error("[listings] e-mail d'alerte non envoyé :", err instanceof Error ? err.message : String(err));
    return { alerted: true, emailed: 0 };
  }
}
