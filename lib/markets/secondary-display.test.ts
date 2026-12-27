import { describe, expect, it } from "vitest";
import { secondaryMarketCapText } from "./secondary-display";

const t = (key: string, vars?: Record<string, string>) =>
  key === "charts.metrics.mktCapValueNgn" ? `${vars?.value} Md ₦` : `${vars?.value} Md ${vars?.symbol}`;

describe("capitalisation de l'onglet graphique", () => {
  it("utilise le cédi pour la GSE", () => {
    expect(secondaryMarketCapText("GSE", "11,1", t as never)).toBe("11,1 Md GH₵");
  });
  it("garde le naira pour la NGX", () => {
    expect(secondaryMarketCapText("NGX", "11,1", t as never)).toBe("11,1 Md ₦");
  });
});
