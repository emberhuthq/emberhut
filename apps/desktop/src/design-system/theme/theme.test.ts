import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  builtInPresets,
  builtInTheme,
  linearDark,
  linearLight,
  liquidGlassDark,
  monochromeDark,
  monochromeLight,
  paperDark,
  paperLight,
  pureBlackDark,
} from "./builtIn.ts";
import { quietThemeFor } from "./quietThemes.ts";
import {
  applyHighContrastTokens,
  contrastRatio,
  normalizeHex,
  readableOn,
  THEIRS_MIN_CONTRAST,
  theirsBubbleFill,
  tintedPillColors,
} from "./colorMath.ts";
import { tokensToCssVars } from "./cssTokens.ts";

describe("Theme tokens and WCAG AA contrast", () => {
  it("matches server v3 Monochrome default and preserves Linear and Paper tokens", () => {
    expect(builtInTheme.version).toBe(3);
    expect(builtInTheme.choice.preset).toBe("monochrome");
    expect(builtInTheme.choice.density).toBe("comfortable");
    expect(builtInTheme.choice.radius).toBe("balanced");
    expect(builtInTheme.choice.font).toBe("sans");
    expect(builtInTheme.choice.contrast).toBe("standard");
    expect(builtInTheme.choice.chatStyle).toBe("open");
    expect(builtInPresets).toHaveLength(17);
    expect(builtInPresets.slice(0, 3).map((p) => p.id)).toEqual(["monochrome", "pure-black", "liquid-glass"]);
    expect(builtInTheme.tokens.light.accent).toBe("#0A0A0A");
    expect(builtInTheme.tokens.dark.accent).toBe("#D6D2C7");
    expect(linearLight.background).toBe("#F9FAFB");
    expect(linearLight.accent).toBe("#4F46E5");
    expect(linearDark.background).toBe("#0B0C0E");
    expect(linearDark.accent).toBe("#818CF8");
    expect(paperLight.background).toBe("#F6F0E6");
    expect(paperLight.accent).toBe("#B83D0C");
    expect(paperDark.background).toBe("#15110E");
    expect(paperDark.accent).toBe("#FF9A5A");
  });

  it("maintains WCAG AA >= 4.5:1 across text, muted, faint, accent, and status tokens in standard and high contrast", () => {
    for (const preset of builtInPresets) {
      for (const baseTokens of [preset.light, preset.dark]) {
        for (const tokens of [baseTokens, applyHighContrastTokens(baseTokens)]) {
          expect(contrastRatio(tokens.text, tokens.surface)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.muted, tokens.surface)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.faint, tokens.surface)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.accent, tokens.surface)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.onAccent, tokens.accent)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.success, tokens.surface)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.warn, tokens.surface)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.danger, tokens.surface)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(tokens.info, tokens.surface)).toBeGreaterThanOrEqual(4.5);

          for (const statusHex of [tokens.success, tokens.warn, tokens.danger, tokens.info]) {
            const pill = tintedPillColors(statusHex, tokens.surface);
            expect(contrastRatio(pill.text, pill.fill)).toBeGreaterThanOrEqual(4.5);
          }

          for (const [scheme, vars] of [
            [baseTokens === preset.dark ? "dark" : "light", tokensToCssVars(tokens, baseTokens === preset.dark ? "dark" : "light")],
          ] as const) {
            expect(contrastRatio(tokens.muted, vars["--eh-quote-card-bg"] ?? ""), `${preset.id} ${scheme} card`).toBeGreaterThanOrEqual(
              4.5,
            );
            expect(contrastRatio(tokens.muted, vars["--eh-quote-bubble-bg"] ?? ""), `${preset.id} ${scheme} bubble`).toBeGreaterThanOrEqual(
              4.5,
            );
            expect(
              contrastRatio(tokens.muted, vars["--eh-quote-surface-bg"] ?? ""),
              `${preset.id} ${scheme} surface`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(contrastRatio(tokens.muted, vars["--eh-quote-pill-bg"] ?? ""), `${preset.id} ${scheme} pill`).toBeGreaterThanOrEqual(
              4.5,
            );
          }
        }
      }
    }
  });

  it("separates assistant bubble from surface in dark mode", () => {
    for (const preset of builtInPresets) {
      const darkBubble = theirsBubbleFill(preset.dark, true);
      expect(contrastRatio(darkBubble, preset.dark.surface)).toBeGreaterThanOrEqual(THEIRS_MIN_CONTRAST);
      expect(contrastRatio(darkBubble, preset.dark.background)).toBeGreaterThanOrEqual(1.25);
    }
  });

  it("emits complete CSS variables for light, dark, and appearance options", () => {
    const vars = tokensToCssVars(linearDark, "dark");
    expect(vars["--eh-bg"]).toBe("#0B0C0E");
    expect(vars["--eh-surface"]).toBe("#111215");
    expect(vars["--eh-accent"]).toBe("#818CF8");
    expect(vars["--eh-goal-1"]).toBe("#FF9F0A");
    expect(vars["--eh-radius-md"]).toBe("12px");
    expect(vars["--eh-radius-lg"]).toBe("16px");
    expect(vars["--eh-radius-composer"]).toBe("28px");
    expect(vars["--eh-control-h-md"]).toBe("36px");
    expect(vars["--eh-control-h-lg"]).toBe("44px");
    expect(vars["--eh-font-size-base"]).toBe("14px");

    const compactSharpMono = tokensToCssVars(applyHighContrastTokens(linearLight), "light", {
      density: "compact",
      radius: "sharp",
      font: "mono",
      contrast: "high",
      chatStyle: "bubbles",
    });
    expect(compactSharpMono["--eh-radius-sm"]).toBe("4px");
    expect(compactSharpMono["--eh-radius-lg"]).toBe("8px");
    expect(compactSharpMono["--eh-font-size-base"]).toBe("13px");
    expect(compactSharpMono["--eh-control-h-md"]).toBe("32px");
    expect(compactSharpMono["--eh-font-ui"]).toContain("JetBrains Mono");
    expect(compactSharpMono["--eh-border"]).toBe(applyHighContrastTokens(linearLight).border);
    expect(compactSharpMono["--eh-border"]).not.toBe(tokensToCssVars(linearLight, "light")["--eh-border"]);

    const spaciousRoundedEditorial = tokensToCssVars(linearDark, "dark", {
      density: "spacious",
      radius: "rounded",
      font: "editorial",
      contrast: "standard",
      chatStyle: "open",
    });
    expect(spaciousRoundedEditorial["--eh-radius-lg"]).toBe("20px");
    expect(spaciousRoundedEditorial["--eh-font-size-base"]).toBe("14px");
    expect(spaciousRoundedEditorial["--eh-font-ui"]).toContain("Newsreader");
    expect(readableOn("#FFFDF9")).toBe("#0B0D10");
    expect(normalizeHex("#abc")).toBe("#AABBCC");
  });

  it("swaps in the quiet monochrome palettes for the four themes and leaves earlier presets alone", () => {
    const light = tokensToCssVars(monochromeLight, "light", { preset: "monochrome" });
    expect(light["--eh-brand"]).toBe("hsl(0 0% 4%)");
    expect(light["--eh-border-default"]).toBe("hsl(0 0% 0% / 0.09)");
    expect(light["--eh-shadow-sm"]).toBe("none");
    expect(light["--eh-agent-hue-6"]).toBe("hsl(200 65% 48%)");

    const warm = tokensToCssVars(monochromeDark, "dark", { preset: "monochrome" });
    expect(warm["--eh-bg"]).toBe("hsl(60 4% 11%)");
    expect(warm["--eh-brand"]).toBe("hsl(44 16% 81%)");
    expect(warm["--eh-surface-l4"]).toBe("hsl(60 3% 29%)");

    expect(tokensToCssVars(pureBlackDark, "dark", { preset: "pure-black" })["--eh-bg"]).toBe("hsl(0 0% 0%)");
    const glass = tokensToCssVars(liquidGlassDark, "dark", { preset: "liquid-glass" });
    expect(glass["--eh-popover-bg"]).toBe("hsl(240 5% 11% / 0.62)");
    expect(glass["--eh-toast-bg"]).toBe("hsl(240 5% 11%)");
    expect(quietThemeFor("liquid-glass", "light")).toBe("light");
    expect(quietThemeFor("linear", "dark")).toBeNull();

    const linear = tokensToCssVars(linearDark, "dark", { preset: "linear" });
    expect(linear["--eh-accent"]).toBe("#818CF8");
    expect(linear["--eh-brand"]).toBe("#818CF8");
    expect(linear["--eh-shadow-sm"]).not.toBe("none");
  });

  it("contains zero hardcoded hex color literals in UI primitives, gallery, shell, settings, chat, or app views", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const dirs = [
      path.join(root, "design-system/primitives"),
      path.join(root, "features/gallery"),
      path.join(root, "features/shell"),
      path.join(root, "features/settings"),
      path.join(root, "features/chat"),
      path.join(root, "app"),
    ];
    const hexRegex = /#[0-9a-fA-F]{3,8}\b/g;

    for (const dir of dirs) {
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith(".tsx") || file.endsWith(".test.tsx")) continue;
        if (file === "LivingEmberMark.tsx") continue; // SVG brand artwork intentionally encodes multi-stop ember gradients.
        const content = fs.readFileSync(path.join(dir, file), "utf8");
        const matches = content.match(hexRegex);
        expect(matches, `Unexpected hardcoded hex literal in ${file}: ${String(matches)}`).toBeNull();
      }
    }
  });
});
