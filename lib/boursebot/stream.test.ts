import { expect, it } from "vitest";
import { answerChunks, BourseBotStreamError, type StreamPart } from "./stream";

async function* from(parts: StreamPart[]) {
  for (const p of parts) yield p;
}

async function collect(parts: StreamPart[]) {
  const out: string[] = [];
  for await (const c of answerChunks(from(parts), "[interrompu]")) out.push(c);
  return out.join("");
}

it("écarte le texte d'une étape qui appelle un outil", async () => {
  expect(
    await collect([
      { type: "start-step" },
      { type: "text-delta", text: "Je vais chercher…" },
      { type: "tool-input-start" },
      { type: "finish-step" },
      { type: "start-step" },
      { type: "text-delta", text: "Réponse " },
      { type: "text-delta", text: "finale" },
      { type: "finish-step" },
    ])
  ).toBe("Réponse finale");
});

it("erreur avant tout texte : exception ; après du texte : mention d'interruption", async () => {
  await expect(collect([{ type: "start-step" }, { type: "error", error: new Error("401") }])).rejects.toBeInstanceOf(BourseBotStreamError);
  expect(
    await collect([
      { type: "start-step" },
      { type: "text-delta", text: "Début" },
      { type: "finish-step" },
      { type: "error", error: new Error("x") },
    ])
  ).toBe("Début[interrompu]");
});
