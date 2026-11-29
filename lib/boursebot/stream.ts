// Ne garde que le texte des étapes de réponse : le texte qu'un modèle écrit
// avant d'appeler un outil (« je vais consulter… ») est écarté.

/**
 * Marqueur envoyé dans le flux texte quand le modèle consulte les données
 * (appel d'outil) : le widget affiche « Analyse des données… » puis le retire.
 * Caractère de contrôle (séparateur d'enregistrement), jamais présent dans une réponse.
 */
export const BOURSEBOT_TOOL_MARK = "\u001e";

/** Retire les marqueurs d'un texte reçu. */
export function stripToolMarks(text: string): string {
  return text.split(BOURSEBOT_TOOL_MARK).join("");
}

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
export async function* answerChunks(
  parts: AsyncIterable<StreamPart>,
  interrupted: string,
  opts: { toolMark?: boolean } = {}
): AsyncGenerator<string> {
  let buffer = "";
  let usedTool = false;
  let sent = false;
  let marked = false;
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
        // Un seul marqueur par réponse, et seulement avant tout texte.
        if (opts.toolMark && !marked && !sent) {
          marked = true;
          yield BOURSEBOT_TOOL_MARK;
        }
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
        if (!sent && !marked) throw new BourseBotStreamError(part.error);
        yield interrupted;
        return;
      default:
        break;
    }
  }
  if (!usedTool && buffer) {
    sent = true;
    yield buffer;
  }
  // Données consultées mais aucune réponse rédigée (limite d'étapes atteinte) : on le dit.
  if (marked && !sent) yield interrupted;
}
