import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { builtInPresets, builtInTheme, paperDark, paperLight } from "./builtIn.ts";
import { contrastRatio, normalizeHex, readableOn, THEIRS_MIN_CONTRAST, theirsBubbleFill, tintedPillColors } from "./colorMath.ts";
import { tokensToCssVars } from "./cssTokens.ts";

describe("Theme tokens and WCAG AA contrast", () => {
  it("matches server Paper Dark & Light defaults", () => {
    expect(builtInTheme.choice.preset).toBe("paper");
    expect(paperLight.background).toBe("#F6F0E6");
    expect(paperLight.accent).toBe("#B83D0C");
    expect(paperDark.background).toBe("#15110E");
    expect(paperDark.accent).toBe("#FF9A5A");
  });

  it("maintains WCAG AA >= 4.5:1 across text, muted, faint, accent, and status tokens", () => {
    for (const preset of builtInPresets) {
      for (const tokens of [preset.light, preset.dark]) {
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

  it("emits complete CSS variables for light and dark schemes", () => {
    const vars = tokensToCssVars(paperDark, "dark");
    expect(vars["--eh-bg"]).toBe("#15110E");
    expect(vars["--eh-surface"]).toBe("#211B16");
    expect(vars["--eh-accent"]).toBe("#FF9A5A");
    expect(vars["--eh-goal-1"]).toBe("#FF9F0A");
    expect(readableOn("#FFFDF9")).toBe("#0B0D10");
    expect(normalizeHex("#abc")).toBe("#AABBCC");
  });

  it("contains zero hardcoded hex color literals in UI primitives, gallery, shell, chat, or app views", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const dirs = [
      path.join(root, "design-system/primitives"),
      path.join(root, "features/gallery"),
      path.join(root, "features/shell"),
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
