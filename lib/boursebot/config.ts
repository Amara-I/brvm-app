// Configuration de BourseBot (assistant conversationnel OuestBourse).
// Aucun secret ici : seuls des noms de variables d'environnement sont lus.

/**
 * Modèle par défaut (Vercel AI Gateway) : rapide, peu coûteux, appel d'outils fiable,
 * et disponible avec les crédits gratuits AI Gateway (le palier gratuit n'ouvre
 * qu'une partie du catalogue ; `anthropic/claude-haiku-5.5` exige des crédits payants).
 */
export const DEFAULT_BOURSEBOT_MODEL = "google/gemini-2.5-flash";

export const BOURSEBOT_LIMITS = {
  /** Longueur max d'un message utilisateur (caractères). */
  maxUserMessageChars: 600,
  /** Longueur max conservée d'une réponse précédente de l'assistant. */
  maxAssistantMessageChars: 4000,
  /** Nombre max de messages renvoyés au modèle (historique tronqué au-delà). */
  maxMessages: 12,
  /** Nombre max de messages acceptés dans une requête (au-delà : 400). */
  maxMessagesAccepted: 40,
  /** Étapes max (appels d'outils + réponse finale). */
  maxSteps: 6,
  /** Par étape : laisse la place à un classement de 8 à 10 titres en tableau ou en puces. */
  maxOutputTokens: 1200,
  temperature: 0.2,
  /** Délai total d'une réponse. */
  timeoutMs: 45_000,
  /** Requêtes par minute et par visiteur/compte. */
  perMinute: 8,
  /** Requêtes par heure et par visiteur/compte. */
  perHour: 60,
} as const;

/** `BOURSEBOT_MODEL` permet de changer de modèle sans redéploiement de code. */
export function bourseBotModel(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.BOURSEBOT_MODEL?.trim();
  return raw && /^[a-z0-9-]+\/[A-Za-z0-9._:-]+$/.test(raw) ? raw : DEFAULT_BOURSEBOT_MODEL;
}

/** `BOURSEBOT_ENABLED=false` coupe l'assistant (le widget affiche « indisponible »). */
export function isBourseBotEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.BOURSEBOT_ENABLED ?? "").trim().toLowerCase() !== "false";
}

/**
 * Vrai si une authentification AI Gateway est disponible : clé `AI_GATEWAY_API_KEY`,
 * ou jeton OIDC Vercel (variable `VERCEL_OIDC_TOKEN` ou en-tête `x-vercel-oidc-token`
 * injecté par Vercel à l'exécution quand l'option OIDC est active).
 */
export function hasGatewayCredentials(
  env: NodeJS.ProcessEnv = process.env,
  headers?: { get(name: string): string | null }
): boolean {
  if (env.AI_GATEWAY_API_KEY?.trim()) return true;
  if (env.VERCEL_OIDC_TOKEN?.trim()) return true;
  return Boolean(headers?.get("x-vercel-oidc-token")?.trim());
}
