// Cliquet du registre des places : le nombre de places codées en dur
// (« "BRVM" | "NGX" », `=== "NGX"`, `=== "GSE"`, `["BRVM", "NGX"]`…) ne doit plus monter.
// Pour une nouvelle logique par place, lire `lib/markets/registry.ts`.
// Les occurrences restantes sont listées dans docs/markets-registry.md ;
// quand une PR en retire, baisser MAX_HARDCODED_LINES.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const SCAN = ["app", "components", "lib", "middleware.ts"];
const EXCLUDE = new Set([path.join("lib", "markets", "registry.ts")]);
const PATTERN = /"BRVM" \| "NGX"|\["BRVM", ?"NGX"\]|[!=]== "NGX"|[!=]== "BRVM"|[!=]== "GSE"|"XOF" \| "NGN"/;

/**
 * Plafond après la bascule GSE 2.1 (motif étendu à `=== "GSE"`) : 25.
 * 36 après la 0.3, 49 après la 0.2, 50 après la 0.1 ; 221 lignes dans 76 fichiers avant, hors scripts.
 */
const MAX_HARDCODED_LINES = 25;

function walk(rel: string, out: string[]): void {
  const abs = path.join(ROOT, rel);
  const st = statSync(abs, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isDirectory()) {
    for (const name of readdirSync(abs)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      walk(path.join(rel, name), out);
    }
    return;
  }
  if (!/\.(ts|tsx)$/.test(rel) || /\.test\.tsx?$/.test(rel) || EXCLUDE.has(rel)) return;
  out.push(rel);
}

describe("places codées en dur", () => {
  it(`ne dépassent pas ${MAX_HARDCODED_LINES} lignes (app, components, lib)`, () => {
    const files: string[] = [];
    for (const rel of SCAN) walk(rel, files);
    const hits: string[] = [];
    for (const rel of files) {
      readFileSync(path.join(ROOT, rel), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (PATTERN.test(line)) hits.push(`${rel}:${i + 1}`);
        });
    }
    expect(files.length).toBeGreaterThan(100);
    expect(hits.length, `Utiliser lib/markets/registry.ts. Occurrences :\n${hits.join("\n")}`).toBeLessThanOrEqual(
      MAX_HARDCODED_LINES,
    );
  });
});
