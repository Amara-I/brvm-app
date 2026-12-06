// Phase 0.2 (GSE) : le ticker n'est plus unique toutes places confondues.
// Contrats des API qui résolvent une société par ticker : place explicite si le
// client la donne, sinon places live dans l'ordre du registre (comportement
// historique BRVM/NGX inchangé), jamais la GSE cachée. Prisma simulé.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null }));
vi.mock("@/lib/auth/get-current-user", () => ({
  getCurrentUser: async () => auth.user,
  getCurrentUserId: async () => auth.user?.id ?? null,
}));
const m = vi.hoisted(() => ({
  companyFindFirst: vi.fn(),
  watchFindUnique: vi.fn(),
  watchCount: vi.fn(),
  watchUpsert: vi.fn(),
  watchDeleteMany: vi.fn(),
  alertCreate: vi.fn(),
  alertFindUnique: vi.fn(),
  evaluate: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    company: { findFirst: m.companyFindFirst },
    watchlistItem: { findUnique: m.watchFindUnique, count: m.watchCount, upsert: m.watchUpsert, deleteMany: m.watchDeleteMany },
    priceAlert: { create: m.alertCreate, findUnique: m.alertFindUnique },
  },
}));
vi.mock("@/lib/alerts/evaluate-price-alerts", () => ({ evaluateActivePriceAlerts: m.evaluate }));
vi.mock("@/lib/notifications/evaluate-all", () => ({ notifyFiredPriceAlerts: async () => undefined }));

import { DELETE as unwatch, POST as watch } from "@/app/api/watchlist/route";
import { POST as createAlert } from "@/app/api/alerts/route";

const post = (url: string, body: unknown) =>
  new NextRequest(`https://example.org${url}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.resetAllMocks();
  auth.user = { id: "u1" };
  m.watchFindUnique.mockResolvedValue(null);
  m.watchCount.mockResolvedValue(0);
  m.watchUpsert.mockResolvedValue({});
  m.watchDeleteMany.mockResolvedValue({ count: 1 });
  m.evaluate.mockResolvedValue({ fired: [] });
});

describe("watchlist : clé (place, ticker)", () => {
  it("sans place : places live, BRVM d'abord (comportement historique)", async () => {
    m.companyFindFirst.mockResolvedValue({ id: "c-snts", ticker: "SNTS" });
    const res = await watch(post("/api/watchlist", { ticker: "snts" }));
    expect(res.status).toBe(200);
    expect(m.companyFindFirst).toHaveBeenCalledWith({
      where: { ticker: "SNTS", exchange: { in: ["BRVM", "NGX", "GSE"] } },
      orderBy: { exchange: "asc" },
      select: { id: true, ticker: true },
    });
    expect(m.watchUpsert).toHaveBeenCalledWith(expect.objectContaining({ create: { userId: "u1", companyId: "c-snts", ticker: "SNTS" } }));
  });

  it("avec place NGX : seul l'ETI NGX est visé", async () => {
    m.companyFindFirst.mockResolvedValue({ id: "c-ngx-eti", ticker: "ETI" });
    await watch(post("/api/watchlist", { ticker: "ETI", exchange: "NGX" }));
    expect(m.companyFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ticker: "ETI", exchange: "NGX" } }));
  });

  it("avec place GSE (live) : seul l'ETI GSE est visé", async () => {
    m.companyFindFirst.mockResolvedValue({ id: "c-gse-eti", ticker: "ETI" });
    await watch(post("/api/watchlist", { ticker: "ETI", exchange: "GSE" }));
    expect(m.companyFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ticker: "ETI", exchange: "GSE" } }));
  });

  it("refuse une place inconnue, sans lecture en base", async () => {
    const res = await watch(post("/api/watchlist", { ticker: "ETI", exchange: "JSE" }));
    expect(res.status).toBe(422);
    expect(m.companyFindFirst).not.toHaveBeenCalled();
  });

  it("DELETE : sans place, inchangé ; avec place, borné à la société de cette place", async () => {
    await unwatch(new NextRequest("https://example.org/api/watchlist?ticker=eti", { method: "DELETE" }));
    expect(m.watchDeleteMany).toHaveBeenLastCalledWith({ where: { userId: "u1", ticker: "ETI" } });
    await unwatch(new NextRequest("https://example.org/api/watchlist?ticker=eti&exchange=NGX", { method: "DELETE" }));
    expect(m.watchDeleteMany).toHaveBeenLastCalledWith({ where: { userId: "u1", ticker: "ETI", company: { exchange: "NGX" } } });
  });
});

describe("alertes de cours : clé (place, ticker)", () => {
  it("résout la société par (place, ticker) et évalue par companyId", async () => {
    m.companyFindFirst.mockResolvedValue({ id: "c-ngx-eti", ticker: "ETI", exchange: "NGX" });
    const now = new Date();
    m.alertCreate.mockResolvedValue({
      id: "a1", ticker: "ETI", direction: "ABOVE", targetPrice: 30, note: null, status: "ACTIVE",
      triggeredAt: null, triggerPrice: null, createdAt: now, updatedAt: now,
    });
    m.alertFindUnique.mockResolvedValue(null);
    const res = await createAlert(post("/api/alerts", { ticker: "eti", exchange: "NGX", direction: "ABOVE", targetPrice: 30 }));
    expect(res.status).toBe(201);
    expect(m.companyFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ticker: "ETI", exchange: "NGX" }, orderBy: { exchange: "asc" } }));
    expect(m.evaluate).toHaveBeenCalledWith({ tickers: ["ETI"], companyIds: ["c-ngx-eti"] });
  });
});

describe("audit statique : aucune lecture unique par ticker seul", () => {
  const ROOT = path.resolve(__dirname, "../../..");
  const files: string[] = [];
  const walk = (rel: string) => {
    const abs = path.join(ROOT, rel);
    const st = statSync(abs, { throwIfNoEntry: false });
    if (!st) return;
    if (st.isDirectory()) {
      for (const name of readdirSync(abs)) if (name !== "node_modules" && !name.startsWith(".")) walk(path.join(rel, name));
    } else if (/\.(ts|tsx)$/.test(rel) && !/\.test\.tsx?$/.test(rel)) files.push(rel);
  };
  for (const dir of ["app", "components", "lib", "scripts", "prisma"]) walk(dir);

  it("ni `findUnique({ where: { ticker` ni l'ancien index `uniq_chart_series_kind_symbol_range`", () => {
    const bad: string[] = [];
    for (const rel of files) {
      const src = readFileSync(path.join(ROOT, rel), "utf8");
      if (/findUnique\(\{\s*where:\s*\{\s*ticker\b/.test(src)) bad.push(`${rel} (findUnique par ticker)`);
      if (/upsert\(\{\s*where:\s*\{\s*ticker\b/.test(src)) bad.push(`${rel} (upsert par ticker)`);
      if (src.includes("uniq_chart_series_kind_symbol_range")) bad.push(`${rel} (ancien index chart_series)`);
    }
    expect(files.length).toBeGreaterThan(100);
    expect(bad).toEqual([]);
  });
});
