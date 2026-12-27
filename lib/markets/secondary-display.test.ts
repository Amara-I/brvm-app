import { describe, expect, it } from "vitest";
import { secondaryMarketCapText, volumeText, zeroVolumeIsKnown } from "./secondary-display";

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

const fmt = (v: number) => String(v);

describe("volume 0 à la GSE", () => {
  it("affiche 0 pour une séance GSE sans échange", () => {
    expect(zeroVolumeIsKnown("GSE")).toBe(true);
    expect(volumeText("GSE", 0, fmt, "N/D")).toBe("0");
  });
  it("garde N/D pour la NGX et pour un volume absent", () => {
    expect(volumeText("NGX", 0, fmt, "N/D")).toBe("N/D");
    expect(volumeText("GSE", null, fmt, "N/D")).toBe("N/D");
    expect(volumeText("GSE", 1200, fmt, "N/D")).toBe("1200");
  });
});
