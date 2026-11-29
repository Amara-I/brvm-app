// Validation et bornage d'une requête de chat (rien n'est stocké en base).
import { z } from "zod";
import { BOURSEBOT_LIMITS } from "./config";
import { checkRateLimit, type RateLimitResult } from "@/lib/security/rate-limit";

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(20_000),
});

export const chatBodySchema = z.object({
  messages: z.array(messageSchema).min(1).max(BOURSEBOT_LIMITS.maxMessagesAccepted),
});

export type ChatMessage = z.infer<typeof messageSchema>;

export type PreparedChat =
  | { ok: true; messages: ChatMessage[] }
  | { ok: false; reason: "invalid" | "too_long" | "empty" };

/**
 * Garde les derniers messages, tronque les réponses longues de l'assistant et
 * refuse un message utilisateur trop long. Le dernier message doit venir de l'utilisateur.
 */
export function prepareChatMessages(body: unknown): PreparedChat {
  const parsed = chatBodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const all = parsed.data.messages;
  const last = all[all.length - 1]!;
  if (last.role !== "user") return { ok: false, reason: "invalid" };
  if (!last.content.trim()) return { ok: false, reason: "empty" };
  if (last.content.length > BOURSEBOT_LIMITS.maxUserMessageChars) return { ok: false, reason: "too_long" };

  let recent = all.slice(-BOURSEBOT_LIMITS.maxMessages);
  // Le modèle doit recevoir une conversation qui commence par l'utilisateur.
  while (recent.length > 1 && recent[0]!.role !== "user") recent = recent.slice(1);
  const messages = recent
    .map((m) => ({
      role: m.role,
      content:
        m.role === "assistant"
          ? m.content.slice(0, BOURSEBOT_LIMITS.maxAssistantMessageChars)
          : m.content.slice(0, BOURSEBOT_LIMITS.maxUserMessageChars),
    }))
    .filter((m) => m.content.trim().length > 0);
  return { ok: true, messages };
}

/** Deux fenêtres fixes (minute + heure) par compte ou par IP. */
export function checkBourseBotRateLimit(identity: string): RateLimitResult {
  const minute = checkRateLimit(`boursebot:m:${identity}`, { limit: BOURSEBOT_LIMITS.perMinute, windowMs: 60_000 });
  if (!minute.allowed) return minute;
  return checkRateLimit(`boursebot:h:${identity}`, { limit: BOURSEBOT_LIMITS.perHour, windowMs: 3_600_000 });
}

export function clientIdentity(userId: string | null, headers: { get(name: string): string | null }): string {
  if (userId) return `u:${userId}`;
  const forwarded = headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || headers.get("x-real-ip")?.trim() || "unknown";
  return `ip:${ip}`;
}
