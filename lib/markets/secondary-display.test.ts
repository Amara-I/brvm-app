import { describe, expect, it } from "vitest";
import { volumeText, zeroVolumeIsKnown } from "./secondary-display";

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
