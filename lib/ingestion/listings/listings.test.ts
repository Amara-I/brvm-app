import { describe, expect, it, vi } from "vitest";
import { marketListingWatch } from "@/lib/markets/registry";
import { diffListings, nameSimilarity, normalizeListingName, type KnownListing } from "./listing-diff";
import { applyListingWatch, stepWatchState, toKnownListing } from "./listing-watch";
import { formatListingEvents, notifyListingEvents } from "./notify";

const known = (ticker: string, name: string, extra: Partial<KnownListing> = {}): KnownListing => ({
  ticker,
  name,
  isActive: true,
  ...extra,
});

describe("diffListings", () => {
  const base = Array.from({ length: 10 }, (_, i) => known(`T${i}`, `Société ${i}`));

  it("détecte une nouvelle cotation", () => {
    const official = [...base.map((k) => ({ ticker: k.ticker, name: k.name })), { ticker: "NEW", name: "Nouvelle Cotation SA" }];
    const diff = diffListings(official, base);
    expect(diff.added.map((a) => a.ticker)).toEqual(["NEW"]);
    expect(diff.missing).toEqual([]);
  });

  it("reconnaît un changement de symbole par la raison sociale (BBGC / BBGCI)", () => {
    const db = [...base, known("BBGCI", "Bridge Bank Group CI")];
    const official = [...base.map((k) => ({ ticker: k.ticker, name: k.name })), { ticker: "BBGC", name: "BRIDGE BANK GROUP COTE D'IVOIRE" }];
    const diff = diffListings(official, db);
    expect(diff.added).toEqual([]);
    expect(diff.renamed).toEqual([expect.objectContaining({ from: "BBGCI", to: "BBGC" })]);
    expect(diff.missing).toEqual([]);
  });

  it("signale un titre disparu, mais pas si la liste est tronquée", () => {
    const official = base.slice(1).map((k) => ({ ticker: k.ticker, name: k.name }));
    expect(diffListings(official, base).missing.map((m) => m.ticker)).toEqual(["T0"]);
    const truncated = base.slice(0, 5).map((k) => ({ ticker: k.ticker, name: k.name }));
    const diff = diffListings(truncated, base);
    expect(diff.coverageTooLow).toBe(true);
    expect(diff.missing).toEqual([]);
  });

  it("repère le retour d'un titre absent ou d'une société inactive", () => {
    const db = [...base.slice(1), known("T0", "Société 0", { watch: { missingSessions: 2 } }), known("OLD", "Ancienne", { isActive: false })];
    const official = [...base.map((k) => ({ ticker: k.ticker, name: k.name })), { ticker: "OLD", name: "Ancienne" }];
    expect(diffListings(official, db).reappeared.map((r) => r.ticker).sort()).toEqual(["OLD", "T0"]);
  });

  it("normalise les raisons sociales", () => {
    expect(normalizeListingName("Société Générale Côte d'Ivoire")).toBe("SOCIETE GENERALE CI");
    expect(nameSimilarity("SONATEL SENEGAL", "Sonatel SA")).toBeGreaterThan(0.4);
    expect(nameSimilarity("Total", "Orange")).toBe(0);
  });
});

describe("stepWatchState", () => {
  it("compte les absences une fois par séance et alerte au seuil", () => {
    let step = stepWatchState(null, false, "2026-12-01", 3);
    expect(step.event).toBe("missing");
    const again = stepWatchState(step.state, false, "2026-12-01", 3);
    expect(again.changed).toBe(false);
    step = stepWatchState(step.state, false, "2026-12-02", 3);
    expect(step.event).toBeNull();
    step = stepWatchState(step.state, false, "2026-12-03", 3);
    expect(step.event).toBe("delist_probable");
    expect(step.state).toMatchObject({ missingSince: "2026-12-01", missingSessions: 3, delistAlerted: true });
    expect(stepWatchState(step.state, false, "2026-12-04", 3).event).toBeNull();
    const back = stepWatchState(step.state, true, "2026-12-05", 3);
    expect(back.event).toBe("reappeared");
    expect(back.state).toEqual({ lastSeen: "2026-12-05", lastChecked: "2026-12-05" });
  });

  it("n'écrit rien pour un titre présent sans absence en cours", () => {
    expect(stepWatchState(null, true, "2026-12-01", 5)).toMatchObject({ changed: false, event: null });
  });
});

describe("applyListingWatch", () => {
  it("met à jour profileMeta.listingWatch sans toucher is_active", async () => {
    const update = vi.fn().mockResolvedValue({});
    const companies = [
      { id: "1", ticker: "AAA", name: "Alpha", isActive: true, profileMeta: { source: "X" } },
      { id: "2", ticker: "BBB", name: "Beta", isActive: true, profileMeta: null },
      { id: "3", ticker: "CCC", name: "Gamma", isActive: true, profileMeta: null },
      { id: "4", ticker: "DDD", name: "Delta", isActive: true, profileMeta: null },
      { id: "5", ticker: "EEE", name: "Epsilon", isActive: true, profileMeta: null },
    ];
    const official = companies.slice(1).map((c) => ({ ticker: c.ticker, name: c.name }));
    const diff = diffListings(official, companies.map(toKnownListing));
    const events = await applyListingWatch({ company: { update } } as never, {
      market: "BRVM",
      session: "2026-12-01",
      diff,
      companies,
      presentTickers: new Set(official.map((o) => o.ticker)),
      delistAlertSessions: 5,
    });
    expect(events).toEqual([expect.objectContaining({ kind: "missing", ticker: "AAA" })]);
    expect(update).toHaveBeenCalledTimes(1);
    const data = update.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty("isActive");
    expect(data.profileMeta).toMatchObject({ source: "X", listingWatch: { missingSessions: 1, missingSince: "2026-12-01" } });
  });
});

describe("alertes au propriétaire", () => {
  const events = [
    { kind: "created" as const, market: "GSE" as const, ticker: "KASA", name: "Kasapreko PLC" },
    { kind: "delist_probable" as const, market: "GSE" as const, ticker: "SWL", detail: "absent depuis le 2026-11-24" },
  ];

  it("formate un message lisible par famille d'événement", () => {
    const { title, lines } = formatListingEvents("GSE", events);
    expect(title).toBe("GSE — liste officielle : 2 changement(s)");
    expect(lines[0]).toMatch(/^Nouvelle cotation/);
    expect(lines.join("\n")).toContain("SWL");
  });

  it("envoie l'e-mail aux administrateurs et respecte LISTING_ALERT_EMAIL=false", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sendEmail = vi.fn().mockResolvedValue({ ok: true });
    const env = { ADMIN_EMAILS: "a@x.io, b@x.io" };
    expect(await notifyListingEvents("GSE", events, { env, sendEmail })).toEqual({ alerted: true, emailed: 2 });
    expect(sendEmail.mock.calls[0]![0].subject).toContain("GSE");
    sendEmail.mockClear();
    expect(await notifyListingEvents("GSE", events, { env: { ...env, LISTING_ALERT_EMAIL: "false" }, sendEmail })).toEqual({ alerted: true, emailed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await notifyListingEvents("GSE", [], { env, sendEmail })).toEqual({ alerted: false, emailed: 0 });
    log.mockRestore();
  });
});

describe("registre : veille de liste", () => {
  it("ouvre la création automatique par place, désactivable par env", () => {
    expect(marketListingWatch("BRVM", {}).autoCreate).toBe(true);
    expect(marketListingWatch("BRVM", {}).maxAutoCreatePerRun).toBe(3);
    expect(marketListingWatch("GSE", { LISTING_AUTO_CREATE_GSE: "false" }).autoCreate).toBe(false);
    expect(marketListingWatch("NGX", { LISTING_AUTO_CREATE_GSE: "false" }).autoCreate).toBe(true);
  });
});
