import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  viewer: { userId: null as string | null, plan: "ANON", accessPlan: "ANON", gated: true },
  parts: [] as Array<Record<string, unknown>>,
  streamText: vi.fn(),
}));

vi.mock("@/lib/entitlements/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/lib/i18n/get-i18n", () => ({ getI18n: () => ({ locale: "fr" }) }));
vi.mock("@/lib/boursebot/data", () => ({ createDefaultBourseBotDeps: async () => ({}) }));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    streamText: (opts: unknown) => {
      m.streamText(opts);
      return {
        fullStream: (async function* () {
          for (const part of m.parts) yield part;
        })(),
      };
    },
  };
});

import { POST } from "./route";
import { __resetRateLimitStateForTests } from "@/lib/security/rate-limit";

function req(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://brwm-app.vercel.app/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "9.9.9.9", ...headers },
    body: JSON.stringify(body),
  });
}

const question = { messages: [{ role: "user", content: "Quel est le score de Sonatel ?" }] };

beforeEach(() => {
  __resetRateLimitStateForTests();
  m.parts = [];
  m.streamText.mockClear();
  vi.stubEnv("AI_GATEWAY_API_KEY", "");
  vi.stubEnv("VERCEL_OIDC_TOKEN", "");
  vi.stubEnv("BOURSEBOT_ENABLED", "");
});
afterEach(() => vi.unstubAllEnvs());

it("sans clé ni OIDC : 503 « unavailable », aucun appel au modèle", async () => {
  const res = await POST(req(question));
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: "unavailable" });
  expect(m.streamText).not.toHaveBeenCalled();
});

it("interrupteur BOURSEBOT_ENABLED=false : 503", async () => {
  vi.stubEnv("AI_GATEWAY_API_KEY", "test");
  vi.stubEnv("BOURSEBOT_ENABLED", "false");
  expect((await POST(req(question))).status).toBe(503);
});

it("diffuse la réponse texte avec les instructions et les outils", async () => {
  vi.stubEnv("AI_GATEWAY_API_KEY", "test");
  m.parts = [
    { type: "start" },
    { type: "start-step" },
    { type: "text-delta", id: "0", text: "Je consulte l'outil…" },
    { type: "tool-call", toolName: "companySnapshot" },
    { type: "finish-step" },
    { type: "start-step" },
    { type: "text-delta", id: "1", text: "Bonjour" },
    { type: "text-delta", id: "1", text: " !" },
    { type: "finish-step" },
    { type: "finish" },
  ];
  const res = await POST(req(question));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/plain");
  expect(res.headers.get("cache-control")).toBe("no-store");
  // Marqueur « analyse des données » (appel d'outil) puis le texte de la réponse finale.
  expect(await res.text()).toBe("\u001eBonjour !");
  const opts = m.streamText.mock.calls[0]![0] as Record<string, any>;
  expect(opts.instructions).toContain("VISITEUR");
  expect(Object.keys(opts.tools).sort()).toEqual([
    "companySnapshot",
    "companyValuation",
    "compareCompanies",
    "dividendCalendar",
    "latestNews",
    "lexicon",
    "marketOverview",
    "marketRankings",
    "screenStocks",
    "searchCompanies",
  ]);
  // Dernière étape : appel d'outil interdit, le modèle rédige.
  expect(opts.prepareStep({ stepNumber: 0 })).toEqual({});
  expect(opts.prepareStep({ stepNumber: 5 })).toEqual({ toolChoice: "none" });
  expect(opts.messages).toEqual(question.messages);
});

it("erreur de la passerelle avant tout texte : 503 propre (pas de crash)", async () => {
  vi.stubEnv("VERCEL_OIDC_TOKEN", "oidc");
  m.parts = [{ type: "start" }, { type: "error", error: new Error("insufficient credits") }];
  const res = await POST(req(question));
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: "unavailable" });
});

it("réponse vide : 503", async () => {
  vi.stubEnv("AI_GATEWAY_API_KEY", "test");
  m.parts = [{ type: "start" }, { type: "finish" }];
  expect((await POST(req(question))).status).toBe(503);
});

it("valide la requête (400) et refuse un autre site (403)", async () => {
  vi.stubEnv("AI_GATEWAY_API_KEY", "test");
  expect((await POST(req({ messages: [{ role: "user", content: "x".repeat(601) }] }))).status).toBe(400);
  expect((await POST(req({ nope: true }))).status).toBe(400);
  expect((await POST(req(question, { origin: "https://evil.example" }))).status).toBe(403);
});

it("limite de débit par IP : 429 avec Retry-After", async () => {
  vi.stubEnv("AI_GATEWAY_API_KEY", "test");
  let last: Response | null = null;
  for (let i = 0; i < 9; i++) {
    m.parts = [{ type: "text-delta", id: "1", text: "ok" }];
    last = await POST(req(question));
  }
  expect(last!.status).toBe(429);
  expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
});
