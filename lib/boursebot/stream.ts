// Ne garde que le texte des étapes de réponse : le texte qu'un modèle écrit
// avant d'appeler un outil (« je vais consulter… ») est écarté.

export type StreamPart = { type: string; text?: string; error?: unknown };

export class BourseBotStreamError extends Error {
  constructor(readonly cause: unknown) {
    super("boursebot_stream_error");
  }
}

/**
 * Produit les morceaux de texte à envoyer. Le texte d'une étape est retenu
 * jusqu'à la fin de l'étape : il est envoyé si l'étape n'a appelé aucun outil.
 * Une erreur avant tout texte lève `BourseBotStreamError` ; après du texte,
 * le morceau `interrupted` est ajouté et le flux s'arrête.
 */
export async function* answerChunks(parts: AsyncIterable<StreamPart>, interrupted: string): AsyncGenerator<string> {
  let buffer = "";
  let usedTool = false;
  let sent = false;
  for await (const part of parts) {
    switch (part.type) {
      case "start-step":
        buffer = "";
        usedTool = false;
        break;
      case "text-delta":
        if (part.text) buffer += part.text;
        break;
      case "tool-input-start":
      case "tool-call":
        usedTool = true;
        break;
      case "finish-step":
        if (!usedTool && buffer) {
          sent = true;
          yield buffer;
        }
        buffer = "";
        usedTool = false;
        break;
      case "error":
        if (!sent) throw new BourseBotStreamError(part.error);
        yield interrupted;
        return;
      default:
        break;
    }
  }
  if (!usedTool && buffer) yield buffer;
}
