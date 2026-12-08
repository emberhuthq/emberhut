import { describe, expect, it } from "vitest";
import type { ThemeTokens } from "@/api";
import { builtInTheme } from "./builtIn";
import { applyHighContrastTokens, contrast as ratio, mix, paletteFrom, THEIRS_APART } from "./colors";
import { QUIET_TONES } from "./quiet";

describe("palette from the theme's tokens", () => {
  // The earlier accent formulae, on the Linear preset (still offered, so a saved choice keeps its colours).
  const { light, dark } = builtInTheme.presets.find((p) => p.id === "linear")!;

  it("maps every token of the Linear light theme to the palette names", () => {
    expect(paletteFrom(light, "light")).toMatchObject({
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

  it("starts in Monochrome v3 with all 17 presets and 4.5:1 text/status contrast on every ground", () => {
    expect(builtInTheme.version).toBe(3);
    expect(builtInTheme.choice.preset).toBe("monochrome");
    expect(builtInTheme.presets.map((p) => p.id)).toEqual([
      "monochrome",
      "pure-black",
      "liquid-glass",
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
    expect(builtInTheme.presets[0]).toMatchObject(builtInTheme.tokens);
    for (const preset of builtInTheme.presets) {
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme, "standard", preset.id);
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
        const p = paletteFrom(preset[scheme], scheme, "standard", preset.id);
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

  it("swaps in the quiet monochrome tones for Light, Warm Dark, Pure Black and Liquid Glass", () => {
    const mono = builtInTheme.presets[0]!;
    const lightP = paletteFrom(mono.light, "light", "standard", "monochrome");
    expect(lightP).toMatchObject({
      brand: "#111318",
      onBrand: "#FFFFFF",
      primary: "#111318",
      bubbleMine: QUIET_TONES.light.surfaceL3,
      background: "#FFFFFF",
      text: QUIET_TONES.light.text,
      textSecondary: QUIET_TONES.light.textSecondary,
      textTertiary: QUIET_TONES.light.textTertiary,
    });
    const warm = paletteFrom(mono.dark, "dark", "standard", "monochrome");
    expect(warm).toMatchObject({
      brand: QUIET_TONES["warm-dark"].brand,
      background: "#1E1E1C",
      surfaceL4: "#484744",
      selected: QUIET_TONES["warm-dark"].brandAccentBg,
      onBubbleMine: QUIET_TONES["warm-dark"].text,
    });
    // High contrast lifts the tertiary ink to the secondary one.
    expect(paletteFrom(mono.dark, "dark", "high", "monochrome").textTertiary).toBe(QUIET_TONES["warm-dark"].textSecondary);
    const pure = builtInTheme.presets.find((p) => p.id === "pure-black")!;
    expect(paletteFrom(pure.dark, "dark", "standard", "pure-black").background).toBe("#000000");
    for (const tones of Object.values(QUIET_TONES)) {
      for (const value of Object.values(tones).flat()) expect(value).toMatch(/^#[0-9A-F]{6}$/);
      expect(ratio(tones.brandFg, tones.brand)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tones.statusSuccessText, tones.statusSuccessBg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tones.statusWarningText, tones.statusWarningBg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tones.statusErrorText, tones.statusErrorBg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(tones.statusInfoText, tones.statusInfoBg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("holds the quiet three-tier ink contract on every ground and ladder step", () => {
    for (const id of ["monochrome", "pure-black", "liquid-glass"]) {
      const preset = builtInTheme.presets.find((p) => p.id === id)!;
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme, "standard", id);
        const textGrounds = [p.background, p.surface, p.surfaceL1, p.surfaceL2, p.surfaceL3, p.track];
        const selectedGrounds = [p.surfaceL4, p.raised];
        for (const ground of [...textGrounds, ...selectedGrounds]) {
          expect(ratio(p.text, ground), `${id} ${scheme} primary on ${ground}`).toBeGreaterThanOrEqual(7);
          expect(ratio(p.textSecondary, ground), `${id} ${scheme} secondary on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
        for (const ground of textGrounds) {
          expect(ratio(p.textTertiary, ground), `${id} ${scheme} tertiary on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
        // L4 is the selected fill: it carries primary ink, and tertiary still reads at the 3:1 large-text floor.
        for (const ground of selectedGrounds) {
          expect(ratio(p.textTertiary, ground), `${id} ${scheme} tertiary on selected ${ground}`).toBeGreaterThanOrEqual(3);
        }
        const high = paletteFrom(preset[scheme], scheme, "high", id);
        for (const ground of [...textGrounds, ...selectedGrounds]) {
          expect(ratio(high.textTertiary, ground), `${id} ${scheme} high tertiary on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("keeps the three ink tiers and the tonal ladder visibly apart", () => {
    for (const id of ["monochrome", "pure-black", "liquid-glass"]) {
      const preset = builtInTheme.presets.find((p) => p.id === id)!;
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme, "standard", id);
        const primary = ratio(p.text, p.background);
        const secondary = ratio(p.textSecondary, p.background);
        const tertiary = ratio(p.textTertiary, p.background);
        expect(primary / secondary, `${id} ${scheme} primary vs secondary`).toBeGreaterThanOrEqual(1.5);
        expect(secondary / tertiary, `${id} ${scheme} secondary vs tertiary`).toBeGreaterThanOrEqual(1.2);
        // Cards sit off the screen ground, and your bubble and the selected fill off the card.
        expect(ratio(p.surface, p.background), `${id} ${scheme} surface vs ground`).toBeGreaterThanOrEqual(1.05);
        expect(ratio(p.surfaceL3, p.background), `${id} ${scheme} L3 vs ground`).toBeGreaterThanOrEqual(1.15);
        expect(ratio(p.surfaceL4, p.surfaceL3), `${id} ${scheme} L4 vs L3`).toBeGreaterThanOrEqual(1.1);
        // Hairlines are visible against the card they sit on.
        expect(ratio(p.borderDefault, p.surfaceL1), `${id} ${scheme} hairline`).toBeGreaterThanOrEqual(1.25);
      }
    }
  });
});
