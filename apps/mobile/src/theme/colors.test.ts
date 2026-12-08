import { describe, expect, it } from "vitest";
import type { ThemeTokens } from "@/api";
import { builtInTheme } from "./builtIn";
import { applyHighContrastTokens, contrast as ratio, mix, paletteFrom, THEIRS_APART } from "./colors";
import { QUIET_PRESET_IDS, QUIET_TONES } from "./quiet";

/**
 * APCA (W3 0.0.98G-4g) lightness contrast of text on a ground as a signed Lc (positive: dark on light), and OKLCH
 * lightness: the perceptual measures the quiet tones are tuned to (same maths as the desktop's colorMath).
 */
function channels(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function apcaContrast(fg: string, bg: string): number {
  const y = (hex: string) => {
    const [r, g, b] = channels(hex).map((c) => c ** 2.4);
    const v = 0.2126729 * r! + 0.7151522 * g! + 0.072175 * b!;
    return v < 0.022 ? v + (0.022 - v) ** 1.414 : v;
  };
  const txt = y(fg);
  const ground = y(bg);
  if (Math.abs(ground - txt) < 0.0005) return 0;
  if (ground > txt) {
    const sapc = (ground ** 0.56 - txt ** 0.57) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (ground ** 0.65 - txt ** 0.62) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

function oklchLightness(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720453 * s;
}

const lc = (ink: string, ground: string) => Math.abs(apcaContrast(ink, ground));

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
        // The quiet presets' tertiary ink is tuned to APCA bands instead (see the APCA test below).
        const tertiary = QUIET_PRESET_IDS.includes(preset.id) ? [] : [p.textTertiary];
        for (const ground of [p.background, p.surface, p.surfaceRaised]) {
          for (const ink of [p.text, p.textSecondary, ...tertiary, p.working, p.running, p.done, p.warning, p.danger]) {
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
        const tertiary = QUIET_PRESET_IDS.includes(preset.id) ? [] : [p.textTertiary];
        for (const ink of [p.text, p.textSecondary, ...tertiary, p.accent]) {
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

  it("swaps in the quiet monochrome tones for Light, Dark, Pure Black and Liquid Glass", () => {
    const mono = builtInTheme.presets[0]!;
    const lightP = paletteFrom(mono.light, "light", "standard", "monochrome");
    expect(lightP).toMatchObject({
      brand: "#4F46E5",
      onBrand: "#FFFFFF",
      primary: "#4F46E5",
      accent: QUIET_TONES.light.text,
      needsYou: QUIET_TONES.light.focal,
      bubbleMine: QUIET_TONES.light.surfaceL3,
      background: "#F5F4F0",
      text: QUIET_TONES.light.text,
      textSecondary: QUIET_TONES.light.textSecondary,
      textTertiary: QUIET_TONES.light.textTertiary,
    });
    const warm = paletteFrom(mono.dark, "dark", "standard", "monochrome");
    expect(warm).toMatchObject({
      brand: QUIET_TONES["warm-dark"].cta,
      background: "#0B0C0F",
      surfaceL4: "#292F3E",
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

  it("computes APCA Lc and OKLCH lightness as the published references do", () => {
    expect(apcaContrast("#888888", "#FFFFFF")).toBeCloseTo(63.06, 1);
    expect(apcaContrast("#FFFFFF", "#000000")).toBeCloseTo(-107.88, 1);
    expect(oklchLightness("#808080")).toBeCloseTo(0.5999, 3);
  });

  it("holds the quiet inks to their APCA bands and OKLCH tier gaps on every ground and ladder step", () => {
    for (const id of ["monochrome", "pure-black", "liquid-glass"]) {
      const preset = builtInTheme.presets.find((p) => p.id === id)!;
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme, "standard", id);
        const grounds = [p.background, p.surface, p.surfaceL1, p.surfaceL2, p.surfaceL3, p.surfaceL4, p.track, p.raised, p.bubbleTheirs];
        const dark = scheme === "dark";
        const [secLo, secHi, terLo, terHi] = dark ? [48, 66, 35, 48] : [55, 74, 38, 54];
        for (const ground of grounds) {
          expect(lc(p.text, ground), `${id} ${scheme} primary on ${ground}`).toBeGreaterThanOrEqual(dark ? 90 : 85);
          expect(lc(p.text, ground), `${id} ${scheme} primary ceiling on ${ground}`).toBeLessThanOrEqual(102);
          expect(lc(p.textSecondary, ground), `${id} ${scheme} secondary on ${ground}`).toBeGreaterThanOrEqual(secLo);
          expect(lc(p.textSecondary, ground), `${id} ${scheme} secondary on ${ground}`).toBeLessThanOrEqual(secHi);
          expect(lc(p.textTertiary, ground), `${id} ${scheme} tertiary on ${ground}`).toBeGreaterThanOrEqual(terLo);
          expect(lc(p.textTertiary, ground), `${id} ${scheme} tertiary on ${ground}`).toBeLessThanOrEqual(terHi);
        }
        if (!dark) {
          // Anti-glare paper: the reading ground is never peak white, and cards lift just above it.
          const groundL = oklchLightness(p.background);
          expect(groundL, `${id} light canvas`).toBeGreaterThanOrEqual(0.955);
          expect(groundL, `${id} light canvas`).toBeLessThanOrEqual(0.976);
          expect(oklchLightness(p.surface), `${id} light card`).toBeGreaterThan(groundL);
          expect(oklchLightness(p.surface), `${id} light card`).toBeLessThan(0.992);
        }
        // Each tier sits clearly apart from the one above it.
        const [l1, l2, l3] = [p.text, p.textSecondary, p.textTertiary].map(oklchLightness);
        expect(Math.abs(l1! - l2!), `${id} ${scheme} primary to secondary`).toBeGreaterThanOrEqual(dark ? 0.21 : 0.22);
        expect(Math.abs(l2! - l3!), `${id} ${scheme} secondary to tertiary`).toBeGreaterThanOrEqual(0.07);
        // High contrast lifts tertiary to secondary, which keeps its band.
        const high = paletteFrom(preset[scheme], scheme, "high", id);
        for (const ground of grounds) expect(lc(high.textTertiary, ground)).toBeGreaterThanOrEqual(secLo);
        // The brand action and the status pills read.
        expect(lc(p.onBrand, p.brand), `${id} ${scheme} brand`).toBeGreaterThanOrEqual(dark ? 60 : 75);
        for (const [ink, fill] of [
          [p.statusSuccessText, p.statusSuccessBg],
          [p.statusWarningText, p.statusWarningBg],
          [p.statusErrorText, p.statusErrorBg],
          [p.statusInfoText, p.statusInfoBg],
        ] as const) {
          expect(lc(ink, fill), `${id} ${scheme} pill ${ink} on ${fill}`).toBeGreaterThanOrEqual(60);
        }
      }
    }
  });

  it("keeps the one focal accent legible on the primary action, the active tab, the picked option and its badges", () => {
    for (const id of ["monochrome", "pure-black", "liquid-glass"]) {
      const preset = builtInTheme.presets.find((p) => p.id === id)!;
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme, "standard", id);
        const ctaFloor = scheme === "light" ? 75 : 60;
        expect(lc(p.onPrimary, p.primary), `${id} ${scheme} primary action`).toBeGreaterThanOrEqual(ctaFloor);
        expect(lc(p.onBrand, p.brandPressed), `${id} ${scheme} pressed primary`).toBeGreaterThanOrEqual(ctaFloor);
        expect(lc(p.onFocal, p.focal), `${id} ${scheme} badge`).toBeGreaterThanOrEqual(60);
        expect(lc(p.focalText, p.focalSoft), `${id} ${scheme} count pill`).toBeGreaterThanOrEqual(60);
        expect(lc(p.text, p.focalSoft), `${id} ${scheme} text on the active fill`).toBeGreaterThanOrEqual(scheme === "light" ? 75 : 90);
        expect(lc(p.focal, p.background), `${id} ${scheme} active tab icon`).toBeGreaterThanOrEqual(40);
        // The earlier accent stays neutral ink in the quiet themes.
        expect(p.accent).toBe(p.text);
      }
    }
  });

  it("climbs an even OKLCH ladder from a deep dark floor, and tints Light's cards below white", () => {
    for (const id of ["monochrome", "pure-black", "liquid-glass"]) {
      const preset = builtInTheme.presets.find((p) => p.id === id)!;
      const d = paletteFrom(preset.dark, "dark", "standard", id);
      const steps = [d.background, d.surfaceL1, d.surfaceL2, d.surfaceL3, d.surfaceL4].map(oklchLightness);
      expect(steps[0]!, `${id} floor`).toBeLessThanOrEqual(0.215);
      // Focus polarity: the reading ground is the deepest, every raised step at least 0.025 L above it.
      expect(steps[1]! - steps[0]!, `${id} reading ground below cards`).toBeGreaterThanOrEqual(0.025);
      for (let i = 1; i < steps.length; i += 1) {
        expect(steps[i]! - steps[i - 1]!, `${id} dark ladder step ${i}`).toBeGreaterThanOrEqual(0.02);
      }
      expect(ratio(d.borderDefault, d.surfaceL1), `${id} dark hairline`).toBeGreaterThanOrEqual(1.25);
      const l = paletteFrom(preset.light, "light", "standard", id);
      // Light: cards lift just above the paper canvas; your bubble and the selected fill sit below it.
      expect(oklchLightness(l.surface) - oklchLightness(l.background), `${id} light card lift`).toBeGreaterThanOrEqual(0.01);
      expect(oklchLightness(l.background) - oklchLightness(l.surfaceL3), `${id} light bubble`).toBeGreaterThanOrEqual(0.025);
      expect(oklchLightness(l.surfaceL4), `${id} light selected`).toBeLessThan(oklchLightness(l.surfaceL3));
      expect(ratio(l.borderDefault, l.surfaceL1), `${id} light hairline`).toBeGreaterThanOrEqual(1.15);
    }
  });

  it("lifts the selection and the active segment clearly off what they sit on, in all four quiet themes", () => {
    for (const id of ["monochrome", "pure-black", "liquid-glass"]) {
      const preset = builtInTheme.presets.find((p) => p.id === id)!;
      for (const scheme of ["light", "dark"] as const) {
        const p = paletteFrom(preset[scheme], scheme, "standard", id);
        const dark = scheme === "dark";
        // A picked row or filter on a card, and on the screen behind it: a clear step plus the focal bar.
        for (const ground of [p.surface, p.background]) {
          expect(
            Math.abs(oklchLightness(p.selectedBg) - oklchLightness(ground)),
            `${id} ${scheme} selected vs ${ground}`,
          ).toBeGreaterThanOrEqual(0.025);
        }
        expect(lc(p.text, p.selectedBg), `${id} ${scheme} title on the selection`).toBeGreaterThanOrEqual(dark ? 90 : 85);
        expect(lc(p.textSecondary, p.selectedBg), `${id} ${scheme} meta on the selection`).toBeGreaterThanOrEqual(48);
        expect(
          Math.abs(oklchLightness(p.selectedBorder) - oklchLightness(p.selectedBg)),
          `${id} ${scheme} selected edge`,
        ).toBeGreaterThanOrEqual(0.06);
        expect(p.selectedBar).toBe(p.focal);
        // A segmented switch: the chosen segment pops out of its recessed trough.
        expect(
          Math.abs(oklchLightness(p.controlActive) - oklchLightness(p.insetBg)),
          `${id} ${scheme} segment vs trough`,
        ).toBeGreaterThanOrEqual(0.04);
      }
    }
  });
});
