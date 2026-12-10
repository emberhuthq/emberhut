import { describe, expect, it } from "vitest";
import { contrast } from "@/theme/colors";
import { accentSwatches, badgeInk, badgeLook, initialsOf, sameAccent } from "./badge";

describe("a provider's badge", () => {
  it("writes black or white on its accent, whichever has the higher WCAG contrast", () => {
    expect(badgeInk("#C2410C")).toBe("#FFFFFF");
    expect(badgeInk("#1D4ED8")).toBe("#FFFFFF");
    expect(badgeInk("#F59E0B")).toBe("#000000");
    expect(badgeInk("#E5E7EB")).toBe("#000000");
    expect(badgeInk("#000000")).toBe("#FFFFFF");
    expect(badgeInk("#ffffff")).toBe("#000000");
    expect(badgeInk("84cc16")).toBe("#000000");
  });

  it("never picks the worse of the two, on every swatch it offers", () => {
    for (const hex of accentSwatches) {
      const ink = badgeInk(hex);
      const other = ink === "#FFFFFF" ? "#000000" : "#FFFFFF";
      expect(contrast(ink, hex)).toBeGreaterThanOrEqual(contrast(other, hex));
    }
  });

  it("is neutral without an accent, or with one that isn't a colour", () => {
    expect(badgeLook({ label: "Team Max", initials: "TM" })).toEqual({ initials: "TM", label: "Team Max" });
    expect(badgeLook({ label: "Team Max", initials: "TM", accent: "teal" })).toEqual({ initials: "TM", label: "Team Max" });
    expect(badgeLook({ label: "Gemini (agy)", initials: "AG", accent: "#1d4ed8" })).toEqual({
      initials: "AG",
      label: "Gemini (agy)",
      fill: "#1D4ED8",
      ink: "#FFFFFF",
    });
  });

  it("makes its letters from the label when the server sends none", () => {
    expect(initialsOf("Personal Claude")).toBe("PC");
    expect(initialsOf("Gemini (agy)")).toBe("GA");
    expect(initialsOf("amp")).toBe("AM");
    expect(initialsOf("")).toBe("?");
    expect(badgeLook({ label: "Home helper", initials: " " }).initials).toBe("HH");
  });

  it("knows the same accent in any case", () => {
    expect(sameAccent("#c2410c", "#C2410C")).toBe(true);
    expect(sameAccent(null, undefined)).toBe(true);
    expect(sameAccent("#C2410C", null)).toBe(false);
  });
});
