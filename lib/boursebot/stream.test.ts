import { expect, it } from "vitest";
import { answerChunks, BOURSEBOT_TOOL_MARK, BourseBotStreamError, stripToolMarks, type StreamPart } from "./stream";

async function* from(parts: StreamPart[]) {
  for (const p of parts) yield p;
}

async function collect(parts: StreamPart[], opts: { toolMark?: boolean } = {}) {
  const out: string[] = [];
  for await (const c of answerChunks(from(parts), "[interrompu]", opts)) out.push(c);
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

it("marqueur « analyse des données » : un seul, avant le texte, retiré côté widget", async () => {
  const parts: StreamPart[] = [
    { type: "start-step" },
    { type: "tool-call" },
    { type: "finish-step" },
    { type: "start-step" },
    { type: "tool-call" },
    { type: "tool-call" },
    { type: "finish-step" },
    { type: "start-step" },
    { type: "text-delta", text: "Top 3" },
    { type: "finish-step" },
  ];
  const text = await collect(parts, { toolMark: true });
  expect(text).toBe(`${BOURSEBOT_TOOL_MARK}Top 3`);
  expect(stripToolMarks(text)).toBe("Top 3");
  expect(await collect(parts)).toBe("Top 3");
});

it("données consultées puis erreur ou aucune réponse : mention d'interruption, pas d'exception", async () => {
  expect(
    await collect([{ type: "start-step" }, { type: "tool-call" }, { type: "finish-step" }, { type: "error", error: new Error("x") }], { toolMark: true })
  ).toBe(`${BOURSEBOT_TOOL_MARK}[interrompu]`);
  expect(await collect([{ type: "start-step" }, { type: "tool-call" }, { type: "finish-step" }], { toolMark: true })).toBe(
    `${BOURSEBOT_TOOL_MARK}[interrompu]`
  );
});
