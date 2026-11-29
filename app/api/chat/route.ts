// POST /api/chat — BourseBot, assistant conversationnel OuestBourse.
// Réponse en flux texte (text/plain). Aucune conversation n'est stockée.
// Sans authentification AI Gateway (clé ou OIDC), répond 503 « unavailable »
// et le widget affiche « BourseBot indisponible pour le moment ».

import { NextRequest, NextResponse } from "next/server";
import { BOURSEBOT_LIMITS, bourseBotModel, hasGatewayCredentials, isBourseBotEnabled } from "@/lib/boursebot/config";
import { checkBourseBotRateLimit, clientIdentity, prepareChatMessages } from "@/lib/boursebot/request";
import { buildBourseBotInstructions, parisToday } from "@/lib/boursebot/prompt";
import { getViewer } from "@/lib/entitlements/viewer";
import { getI18n } from "@/lib/i18n/get-i18n";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "cache-control": "no-store" };

function fail(error: string, status: number, extra: Record<string, string> = {}) {
  return NextResponse.json({ error }, { status, headers: { ...NO_STORE, ...extra } });
}

/** Refuse un appel navigateur venu d'un autre site (l'en-tête Origin est posé par le navigateur). */
function crossSite(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== request.nextUrl.host && new URL(origin).host !== request.headers.get("host");
  } catch {
    return true;
  }
}

export async function POST(request: NextRequest) {
  if (crossSite(request)) return fail("forbidden", 403);
  if (!isBourseBotEnabled() || !hasGatewayCredentials(process.env, request.headers)) {
    return fail("unavailable", 503);
  }

  const viewer = await getViewer().catch(() => null);
  if (!viewer) return fail("unavailable", 503);

  const limited = checkBourseBotRateLimit(clientIdentity(viewer.userId, request.headers));
  if (!limited.allowed) {
    const retry = Math.max(1, Math.ceil((limited.resetAt - Date.now()) / 1000));
    return fail("rate_limited", 429, { "retry-after": String(retry) });
  }

  const body = await request.json().catch(() => null);
  const prepared = prepareChatMessages(body);
  if (!prepared.ok) return fail(prepared.reason, 400);

  const { locale } = getI18n();
  const today = parisToday();

  let result;
  try {
    const [{ streamText, isStepCount }, { createBourseBotTools }, { createDefaultBourseBotDeps }] = await Promise.all([
      import("ai"),
      import("@/lib/boursebot/tools"),
      import("@/lib/boursebot/data"),
    ]);
    const deps = await createDefaultBourseBotDeps();
    result = streamText({
      model: bourseBotModel(),
      instructions: buildBourseBotInstructions({ locale, visitor: viewer.gated, today }),
      messages: prepared.messages,
      tools: createBourseBotTools({ viewer, locale, today, deps }),
      stopWhen: isStepCount(BOURSEBOT_LIMITS.maxSteps),
      temperature: BOURSEBOT_LIMITS.temperature,
      // Réflexion minimale : réponses plus rapides et moins de jetons facturés.
      reasoning: "minimal",
      maxOutputTokens: BOURSEBOT_LIMITS.maxOutputTokens,
      timeout: { totalMs: BOURSEBOT_LIMITS.timeoutMs },
      abortSignal: request.signal,
      onError: ({ error }) => {
        console.error("[boursebot] génération interrompue:", error instanceof Error ? error.message : "erreur inconnue");
      },
    });
  } catch (error) {
    console.error("[boursebot] initialisation impossible:", error instanceof Error ? error.message : "erreur inconnue");
    return fail("unavailable", 503);
  }

  // Lecture du premier morceau AVANT d'envoyer les en-têtes : une passerelle
  // inaccessible (clé invalide, crédits épuisés…) renvoie alors un 503 propre.
  const encoder = new TextEncoder();
  const iterator = result.fullStream[Symbol.asyncIterator]();
  let first: string | null = null;
  try {
    for (;;) {
      const next = await iterator.next();
      if (next.done) break;
      const part = next.value;
      if (part.type === "error") throw part.error;
      if (part.type === "text-delta" && part.text) {
        first = part.text;
        break;
      }
    }
  } catch {
    return fail("unavailable", 503);
  }
  if (first == null) return fail("unavailable", 503);

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(first!));
    },
    async pull(controller) {
      // Boucle jusqu'au prochain texte : un pull sans enqueue bloquerait le flux.
      try {
        for (;;) {
          const next = await iterator.next();
          if (next.done) {
            controller.close();
            return;
          }
          const part = next.value;
          if (part.type === "text-delta" && part.text) {
            controller.enqueue(encoder.encode(part.text));
            return;
          }
          if (part.type === "error") {
            controller.enqueue(encoder.encode(locale === "en" ? "\n\n_(Answer interrupted.)_" : "\n\n_(Réponse interrompue.)_"));
            controller.close();
            return;
          }
        }
      } catch {
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });

  return new Response(stream, {
    headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" },
  });
}
