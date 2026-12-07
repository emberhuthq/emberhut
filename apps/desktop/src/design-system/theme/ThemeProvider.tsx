import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { builtInPresets, builtInTheme } from "./builtIn.ts";
import { applyHighContrastTokens, contrastRatio, mixHex, normalizeHex, readableOn } from "./colorMath.ts";
import { tokensToCssVars, type ColorScheme } from "./cssTokens.ts";
import { quietThemeFor, type QuietThemeId } from "./quietThemes.ts";
import type {
  Appearance,
  ChatStyle,
  ContrastMode,
  Density,
  EmberTint,
  EmberTintId,
  FontFamily,
  Radius,
  ThemeChoice,
  ThemePage,
  ThemePreset,
  ThemeTokens,
} from "./types.ts";

export interface ThemeContextValue {
  page: ThemePage;
  choice: ThemeChoice;
  tokens: ThemeTokens;
  scheme: ColorScheme;
  /** The quiet theme on screen (Light, Warm Dark, Pure Black, Liquid Glass), or null for an earlier accent preset. */
  quietTheme: QuietThemeId | null;
  presets: readonly ThemePreset[];
  tints: readonly EmberTint[];
  density: Density;
  radius: Radius;
  font: FontFamily;
  contrast: ContrastMode;
  chatStyle: ChatStyle;
  reducedMotion: boolean;
  setPreset: (presetId: string) => void;
  setAppearance: (appearance: Appearance) => void;
  setEmberTint: (tintId: EmberTintId) => void;
  setCustomAccent: (hex: string | null) => void;
  setDensity: (density: Density) => void;
  setRadius: (radius: Radius) => void;
  setFont: (font: FontFamily) => void;
  setContrast: (contrast: ContrastMode) => void;
  setChatStyle: (chatStyle: ChatStyle) => void;
  setReducedMotion: (reduced: boolean | null) => void;
  applyServerThemePage: (serverPage: ThemePage) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function normalizeDensity(value: string | undefined): Density {
  return value === "compact" || value === "spacious" ? value : "comfortable";
}

function normalizeRadius(value: string | undefined): Radius {
  return value === "sharp" || value === "rounded" ? value : "balanced";
}

function normalizeFont(value: string | undefined): FontFamily {
  return value === "geometric" || value === "editorial" || value === "mono" ? value : "sans";
}

function normalizeContrast(value: string | undefined): ContrastMode {
  return value === "high" ? "high" : "standard";
}

function normalizeChatStyle(value: string | undefined): ChatStyle {
  return value === "bubbles" ? "bubbles" : "open";
}

function readMediaMatches(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(query).matches;
}

function applyAccentOverride(base: ThemeTokens, accentHex: string, scheme: ColorScheme): ThemeTokens {
  const norm = normalizeHex(accentHex);
  if (!norm) return base;
  const dark = scheme === "dark";
  // Adjust toward readable foreground contrast if an extreme color is entered locally offline.
  let accent = norm;
  const targetGround = dark ? base.surface : base.background;
  const toward = dark ? "#FFFFFF" : "#000000";
  for (let share = 0; share <= 0.7; share += 0.05) {
    if (contrastRatio(accent, targetGround) >= 4.5) break;
    accent = mixHex(toward, norm, share);
  }
  const onAccent = readableOn(accent);
  const accentSoft = mixHex(accent, base.surface, dark ? 0.22 : 0.12);
  return { ...base, accent, accentSoft, onAccent };
}

function deriveTokenPair(preset: ThemePreset, accent: string | null, contrast: ContrastMode): { light: ThemeTokens; dark: ThemeTokens } {
  let light = accent ? applyAccentOverride(preset.light, accent, "light") : preset.light;
  let dark = accent ? applyAccentOverride(preset.dark, accent, "dark") : preset.dark;
  if (contrast === "high") {
    light = applyHighContrastTokens(light);
    dark = applyHighContrastTokens(dark);
  }
  return { light, dark };
}

function findPreset(presets: readonly ThemePreset[], presetId: string): ThemePreset | undefined {
  return presets.find((p) => p.id === presetId) ?? builtInPresets.find((p) => p.id === presetId);
}

export interface ThemeProviderProps {
  initialPage?: ThemePage;
  initialAppearance?: Appearance;
  initialPreset?: string;
  initialReducedMotion?: boolean | null;
  onSyncChrome?: (scheme: ColorScheme, backgroundHex: string) => void;
  children: ReactNode;
}

export function ThemeProvider({
  initialPage = builtInTheme,
  initialAppearance,
  initialPreset,
  initialReducedMotion = null,
  onSyncChrome,
  children,
}: ThemeProviderProps) {
  const [page, setPage] = useState<ThemePage>(() => {
    const presetId = initialPreset ?? initialPage.choice.preset;
    const preset = findPreset(initialPage.presets, presetId);
    const appearance = initialAppearance ?? initialPage.choice.appearance;
    const contrast = normalizeContrast(initialPage.choice.contrast);
    const nextChoice: ThemeChoice = {
      ...initialPage.choice,
      preset: preset?.id ?? initialPage.choice.preset,
      appearance,
      density: normalizeDensity(initialPage.choice.density),
      radius: normalizeRadius(initialPage.choice.radius),
      font: normalizeFont(initialPage.choice.font),
      contrast,
      chatStyle: normalizeChatStyle(initialPage.choice.chatStyle),
    };
    return {
      ...initialPage,
      choice: nextChoice,
      tokens: preset ? deriveTokenPair(preset, nextChoice.accent, contrast) : initialPage.tokens,
    };
  });

  const [systemDark, setSystemDark] = useState<boolean>(() => readMediaMatches("(prefers-color-scheme: dark)"));
  const [systemReducedMotion, setSystemReducedMotion] = useState<boolean>(() => readMediaMatches("(prefers-reduced-motion: reduce)"));
  const [reducedMotionOverride, setReducedMotionOverride] = useState<boolean | null>(initialReducedMotion);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const darkMq = window.matchMedia("(prefers-color-scheme: dark)");
    const motionMq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onDark = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    const onMotion = (e: MediaQueryListEvent) => setSystemReducedMotion(e.matches);
    darkMq.addEventListener("change", onDark);
    motionMq.addEventListener("change", onMotion);
    return () => {
      darkMq.removeEventListener("change", onDark);
      motionMq.removeEventListener("change", onMotion);
    };
  }, []);

  const scheme: ColorScheme =
    page.choice.appearance === "dark" ? "dark" : page.choice.appearance === "light" ? "light" : systemDark ? "dark" : "light";

  const density = normalizeDensity(page.choice.density);
  const radius = normalizeRadius(page.choice.radius);
  const font = normalizeFont(page.choice.font);
  const contrast = normalizeContrast(page.choice.contrast);
  const chatStyle = normalizeChatStyle(page.choice.chatStyle);
  const reducedMotion = reducedMotionOverride ?? systemReducedMotion;

  const activeTokens = useMemo<ThemeTokens>(() => (scheme === "dark" ? page.tokens.dark : page.tokens.light), [page.tokens, scheme]);
  const quietTheme = quietThemeFor(page.choice.preset, scheme);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const vars = tokensToCssVars(activeTokens, scheme, { density, radius, font, contrast, chatStyle, preset: page.choice.preset });
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
    root.setAttribute("data-scheme", scheme);
    root.setAttribute("data-preset", page.choice.preset);
    root.setAttribute("data-theme", quietTheme ?? "custom");
    root.setAttribute("data-density", density);
    root.setAttribute("data-radius", radius);
    root.setAttribute("data-font", font);
    root.setAttribute("data-contrast", contrast);
    root.setAttribute("data-chat-style", chatStyle);
    root.setAttribute("data-reduced-motion", reducedMotion ? "true" : "false");
    onSyncChrome?.(scheme, activeTokens.background);
  }, [activeTokens, scheme, page.choice.preset, quietTheme, density, radius, font, contrast, chatStyle, reducedMotion, onSyncChrome]);

  const setPreset = useCallback((presetId: string) => {
    setPage((prev) => {
      const preset = findPreset(prev.presets, presetId);
      if (!preset) return prev;
      const modeContrast = normalizeContrast(prev.choice.contrast);
      return {
        ...prev,
        choice: { ...prev.choice, preset: preset.id, accent: null },
        tokens: deriveTokenPair(preset, null, modeContrast),
      };
    });
  }, []);

  const setAppearance = useCallback((appearance: Appearance) => {
    setPage((prev) => ({ ...prev, choice: { ...prev.choice, appearance } }));
  }, []);

  const setEmberTint = useCallback((emberTint: EmberTintId) => {
    setPage((prev) => ({ ...prev, choice: { ...prev.choice, emberTint } }));
  }, []);

  const setCustomAccent = useCallback((hex: string | null) => {
    setPage((prev) => {
      const norm = hex ? normalizeHex(hex) : null;
      const preset = findPreset(prev.presets, prev.choice.preset);
      const modeContrast = normalizeContrast(prev.choice.contrast);
      return {
        ...prev,
        choice: { ...prev.choice, accent: norm },
        tokens: preset ? deriveTokenPair(preset, norm, modeContrast) : prev.tokens,
      };
    });
  }, []);

  const setDensity = useCallback((nextDensity: Density) => {
    setPage((prev) => ({ ...prev, choice: { ...prev.choice, density: nextDensity } }));
  }, []);

  const setRadius = useCallback((nextRadius: Radius) => {
    setPage((prev) => ({ ...prev, choice: { ...prev.choice, radius: nextRadius } }));
  }, []);

  const setFont = useCallback((nextFont: FontFamily) => {
    setPage((prev) => ({ ...prev, choice: { ...prev.choice, font: nextFont } }));
  }, []);

  const setContrast = useCallback((nextContrast: ContrastMode) => {
    setPage((prev) => {
      const preset = findPreset(prev.presets, prev.choice.preset);
      return {
        ...prev,
        choice: { ...prev.choice, contrast: nextContrast },
        tokens: preset ? deriveTokenPair(preset, prev.choice.accent, nextContrast) : prev.tokens,
      };
    });
  }, []);

  const setChatStyle = useCallback((nextChatStyle: ChatStyle) => {
    setPage((prev) => ({ ...prev, choice: { ...prev.choice, chatStyle: nextChatStyle } }));
  }, []);

  const applyServerThemePage = useCallback((serverPage: ThemePage) => {
    if (!serverPage?.choice || !serverPage?.tokens) return;
    setPage({
      ...serverPage,
      choice: {
        ...serverPage.choice,
        density: normalizeDensity(serverPage.choice.density),
        radius: normalizeRadius(serverPage.choice.radius),
        font: normalizeFont(serverPage.choice.font),
        contrast: normalizeContrast(serverPage.choice.contrast),
        chatStyle: normalizeChatStyle(serverPage.choice.chatStyle),
      },
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      page,
      choice: page.choice,
      tokens: activeTokens,
      scheme,
      quietTheme,
      presets: page.presets.length > 0 ? page.presets : builtInPresets,
      tints: page.tints ?? builtInTheme.tints ?? [],
      density,
      radius,
      font,
      contrast,
      chatStyle,
      reducedMotion,
      setPreset,
      setAppearance,
      setEmberTint,
      setCustomAccent,
      setDensity,
      setRadius,
      setFont,
      setContrast,
      setChatStyle,
      setReducedMotion: setReducedMotionOverride,
      applyServerThemePage,
    }),
    [
      page,
      activeTokens,
      scheme,
      quietTheme,
      density,
      radius,
      font,
      contrast,
      chatStyle,
      reducedMotion,
      setPreset,
      setAppearance,
      setEmberTint,
      setCustomAccent,
      setDensity,
      setRadius,
      setFont,
      setContrast,
      setChatStyle,
      applyServerThemePage,
    ],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Reads the active design-system theme context. */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be called inside a ThemeProvider");
  return ctx;
}
