import { describe, expect, it } from "vitest";
import { displayIsin } from "./display-isin";

describe("displayIsin", () => {
  it("garde la colonne isin quand elle est renseignée", () => {
    expect(displayIsin("GH0000000094", { isin: "TG0000000132" })).toBe("GH0000000094");
  });
  it("utilise profile_meta.isin quand la colonne est vide (ETI)", () => {
    expect(displayIsin(null, { isin: "tg0000000132" })).toBe("TG0000000132");
  });
  it("ignore un repli mal formé ou absent", () => {
    expect(displayIsin(null, { isin: "pas-un-isin" })).toBeNull();
    expect(displayIsin(null, null)).toBeNull();
    expect(displayIsin(null, ["TG0000000132"])).toBeNull();
  });
});
