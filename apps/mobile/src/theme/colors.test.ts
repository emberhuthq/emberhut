import { describe, expect, it } from "vitest";
import type { ThemeTokens } from "@/api";
import { builtInTheme } from "./builtIn";
import { applyHighContrastTokens, contrast as ratio, mix, paletteFrom, THEIRS_APART } from "./colors";

describe("palette from the theme's tokens", () => {
  const { light, dark } = builtInTheme.tokens;

  it("maps every token of the default Linear light theme to the palette names", () => {
    expect(paletteFrom(light, "light")).toEqual({
      background: "#F9FAFB",
      surface: "#FFFFFF",
      surfaceRaised: "#F3F4F6",
      border: "#E5E7EB",
      text: "#111318",
      textSecondary: "#525866",
      textTertiary: "#616877",
      accent: "#4F46E5",
      accentSoft: "#EAE9FC",
      onAccent: "#FFFFFF",
      primary: "#4F46E5",
      onPrimary: "#FFFFFF",
      onStatus: "#FFFFFF",
      switchThumb: "#FFFFFF",
      needsYou: "#4F46E5",
      working: "#1D4ED8",
      running: "#925400",
      info: "#1D4ED8",
      done: "#166534",
      warning: "#925400",
      danger: "#B91C1C",
      bubbleMine: "#4F46E5",
      onBubbleMine: "#FFFFFF",
      bubbleTheirs: "#FFFFFF",
      bubbleTheirsEdge: "#E3E5E9",
      track: "#F3F4F6",
      raised: "#FFFFFF",
      raisedEdge: "#E5E7EB",
      outline: "#E5E7EB",
    });
  });

  it("gives dark a calmer bubble of your own, the status text in the background colour", () => {
    const p = paletteFrom(dark, "dark");
    expect(p).toMatchObject({ needsYou: "#818CF8", onPrimary: "#0B0C0E", onStatus: "#0B0C0E", switchThumb: "#F2F3F5" });
    expect(p.bubbleMine).toBe(mix("#818CF8", "#111215", 0.35));
    expect(p.onBubbleMine).toBe(dark.text);
    // A switch's track, its chosen segment and a card's edge show on the dark rows: the text lifted into the surface.
    expect(p.track).toBe(mix(dark.text, dark.surface, 0.05));
    expect(p.raised).toBe(mix(dark.text, dark.surface, 0.12));
    expect(p.outline).toBe(mix(dark.text, dark.surface, 0.09));
    expect(p.track).not.toBe(dark.surface);
  });

  it("follows a custom accent everywhere it shows", () => {
    const custom: ThemeTokens = { ...light, accent: "#BE123C", accentSoft: "#F8E8EC" };
    const p = paletteFrom(custom, "light");
    expect([p.accent, p.primary, p.needsYou, p.bubbleMine]).toEqual(["#BE123C", "#BE123C", "#BE123C", "#BE123C"]);
  });

  it("keeps the dark bubble's text readable for any accent, white the worst", () => {
    for (const accent of ["#FFFFFF", "#FFFF00", "#00FFFF", "#60A5FA", "#A78BFA"]) {
      const p = paletteFrom({ ...dark, accent }, "dark");
      expect(ratio(p.onBubbleMine, p.bubbleMine)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("measures contrast as WCAG 2 does", () => {
    expect(ratio("#000000", "#FFFFFF")).toBeCloseTo(21, 9);
    expect(ratio("#123456", "#123456")).toBe(1);
    expect(ratio("#2563EB", "#FFFFFF")).toBeCloseTo(5.17, 2);
  });

  it("mixes as the server does with round-ties-even", () => {
    expect(mix("#2563EB", "#FFFFFF", 0.12)).toBe("#E5ECFD");
    expect(mix("#60A5FA", "#17191D", 0.22)).toBe("#27384E");
    expect(mix("#4F46E5", "#FFFFFF", 0.12)).toBe(light.accentSoft);
    expect(mix("#818CF8", "#111215", 0.22)).toBe(dark.accentSoft);
  });

  it("starts in Linear v2 with all 14 presets and 4.5:1 text/status contrast on every ground", () => {
    expect(builtInTheme.version).toBe(2);
    expect(builtInTheme.choice.preset).toBe("linear");
    expect(builtInTheme.presets.map((p) => p.id)).toEqual([
      "linear",
      "raycast",
      "arc",
      "obsidian",
      "nord",
      "emerald",
      "paper",
      "graphite",
      "blue",
      "teal",
      "green",
      "orange",
      "rose",
      "purple",
    ]);
    expect(builtInTheme.presets[0]).toMatchObject({ light, dark });
    for (const preset of builtInTheme.presets) {
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme);
        for (const ground of [p.background, p.surface, p.surfaceRaised]) {
          for (const ink of [p.text, p.textSecondary, p.textTertiary, p.working, p.running, p.done, p.warning, p.danger]) {
            expect(ratio(ink, ground), `${preset.id} ${scheme} ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
          }
        }
        expect(ratio(p.accent, p.background), `${preset.id} ${scheme} accent on background`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(p.accent, p.surface), `${preset.id} ${scheme} accent on surface`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(p.onPrimary, p.primary)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(p.onBubbleMine, p.bubbleMine)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(p.text, p.accentSoft)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("derives high-contrast tokens matching server ratios and sharpens outlines", () => {
    const highDark = applyHighContrastTokens(dark);
    expect(highDark.faint).toBe("#ABB0BA");
    for (const preset of builtInTheme.presets) {
      for (const scheme of ["light", "dark"] as const) {
        const std = preset[scheme];
        const high = applyHighContrastTokens(std);
        const palette = paletteFrom(high, scheme, "high");
        expect(palette.outline).toBe(high.border);
        expect(palette.raisedEdge).toBe(high.border);
        for (const ground of [std.background, std.surface, std.surfaceRaised]) {
          expect(ratio(high.muted, ground)).toBeGreaterThan(ratio(std.muted, ground));
          expect(ratio(high.faint, ground)).toBeGreaterThan(ratio(std.faint, ground));
          expect(ratio(high.text, ground)).toBeGreaterThan(ratio(high.muted, ground));
          expect(ratio(high.muted, ground)).toBeGreaterThan(ratio(high.faint, ground));
          expect(ratio(high.faint, ground)).toBeGreaterThanOrEqual(4.5);
        }
        expect(ratio(high.border, std.background)).toBeGreaterThanOrEqual(3);
        expect(ratio(high.border, std.surface)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("sets the assistant's bubble apart from the chat's background, its words readable, in every preset", () => {
    for (const preset of builtInTheme.presets) {
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme);
        const where = `${preset.id} ${scheme}`;
        expect(p.bubbleTheirs, where).not.toBe(p.background);
        // Its fill or its edge shows where it ends.
        const apart = Math.max(ratio(p.bubbleTheirs, p.background), ratio(p.bubbleTheirsEdge, p.background));
        expect(apart, where).toBeGreaterThanOrEqual(THEIRS_APART);
        for (const ink of [p.text, p.textSecondary, p.textTertiary, p.accent]) {
          expect(ratio(ink, p.bubbleTheirs), `${where} ${ink}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("lifts the dark bubble off the dark background, where the raised surface sits too close to it", () => {
    const paperDark = builtInTheme.presets.find((p) => p.id === "paper")!.dark;
    const p = paletteFrom(paperDark, "dark");
    expect(ratio(paperDark.surfaceRaised, paperDark.background)).toBeLessThan(THEIRS_APART);
    expect(ratio(p.bubbleTheirs, p.background)).toBeGreaterThanOrEqual(THEIRS_APART);
  });
});
