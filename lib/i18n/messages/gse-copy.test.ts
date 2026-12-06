import { describe, expect, it } from "vitest";
import { fr } from "./fr";
import { en } from "./en";
import { readPath } from "../translate";
import { liveMarketCopyNamespace, liveMarketCurrencyKeySuffix, secondaryMarketCodes } from "@/lib/markets/secondary-market";

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Array<[string, string]> {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [[`${prefix}${key}`, value] as [string, string]] : leaves(value, `${prefix}${key}.`),
  );
}

// Mentions propres au Nigeria : une page GSE ne doit jamais les afficher.
const NGX_ONLY = /\bNGX\b|Nig[eé]ria|\bnaira\b|₦|\bNGN\b|All-Share|\bCBN\b|Lagos/i;

describe.each([
  ["fr", fr],
  ["en", en],
] as const)("textes GSE (%s)", (_locale, messages) => {
  const ngx = new Map(leaves(messages.ngx as unknown as Tree));
  const gse = new Map(leaves(messages.gse as unknown as Tree));

  it("chaque clé gse surcharge une clé ngx existante", () => {
    const orphans = [...gse.keys()].filter((key) => !ngx.has(key));
    expect(orphans).toEqual([]);
  });

  it("chaque texte ngx propre au Nigeria a une version GSE (hors cotations NGX)", () => {
    const missing = [...ngx.entries()]
      .filter(([key, text]) => !key.startsWith("boards.") && NGX_ONLY.test(text) && !gse.has(key))
      .map(([key]) => key);
    expect(missing).toEqual([]);
  });

  it("aucun texte GSE ne mentionne le Nigeria", () => {
    const leaks = [...gse.entries()].filter(([, text]) => NGX_ONLY.test(text)).map(([key]) => key);
    expect(leaks).toEqual([]);
  });

  it("les variables d'interpolation sont conservées", () => {
    const vars = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const drift = [...gse.entries()].filter(([key, text]) => {
      const base = ngx.get(key);
      return base != null && vars(base).join() !== vars(text).join();
    });
    expect(drift.map(([key]) => key)).toEqual([]);
  });
});

describe.each([
  ["fr", fr],
  ["en", en],
] as const)("clés par place des panneaux de fiche (%s)", (_locale, messages) => {
  it.each(secondaryMarketCodes())("%s a ses textes fondamentaux, de devise et d'unité", (code) => {
    const ns = liveMarketCopyNamespace(code)!;
    const suffix = liveMarketCurrencyKeySuffix(code)!;
    const paths = [
      ...["intro", "noEquity", "accountsNote", "ratiosNote", "dividendNote", "outlookEmpty", "illiquidLowValue", "growthNote"].map(
        (key) => `company.fundamental.${ns}.${key}`,
      ),
      `company.fundamental.forward.${ns}Caution`,
      `company.comparison.price${suffix}`,
      `company.comparison.mktcapValue${suffix}`,
      `company.projection.currency${suffix}`,
      `${ns}.sheet.unitBn`,
    ];
    expect(paths.filter((p) => typeof readPath(messages, p) !== "string")).toEqual([]);
  });
});
