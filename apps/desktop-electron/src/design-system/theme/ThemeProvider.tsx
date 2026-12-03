import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { builtInTheme } from "./builtIn.ts";
import { contrastRatio, mixHex, normalizeHex, readableOn } from "./colorMath.ts";
import { tokensToCssVars, type ColorScheme } from "./cssTokens.ts";
import type { Appearance, EmberTint, EmberTintId, ThemeChoice, ThemePage, ThemePreset, ThemeTokens } from "./types.ts";

export interface ThemeContextValue {
  page: ThemePage;
  choice: ThemeChoice;
  tokens: ThemeTokens;
  scheme: ColorScheme;
  presets: readonly ThemePreset[];
  tints: readonly EmberTint[];
  reducedMotion: boolean;
  setPreset: (presetId: string) => void;
  setAppearance: (appearance: Appearance) => void;
  setEmberTint: (tintId: EmberTintId) => void;
  setCustomAccent: (hex: string | null) => void;
  setReducedMotion: (reduced: boolean | null) => void;
  applyServerThemePage: (serverPage: ThemePage) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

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
  const accentSoft = mixHex(accent, base.surface, dark ? 0.24 : 0.14);
  return { ...base, accent, accentSoft, onAccent };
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
    const preset = initialPage.presets.find((p) => p.id === presetId);
    const appearance = initialAppearance ?? initialPage.choice.appearance;
    return {
      ...initialPage,
      choice: { ...initialPage.choice, preset: preset?.id ?? initialPage.choice.preset, appearance },
      tokens: preset ? { light: preset.light, dark: preset.dark } : initialPage.tokens,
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

  const reducedMotion = reducedMotionOverride ?? systemReducedMotion;

  const activeTokens = useMemo<ThemeTokens>(() => {
    const preset = page.presets.find((p) => p.id === page.choice.preset);
    const base = scheme === "dark" ? (preset?.dark ?? page.tokens.dark) : (preset?.light ?? page.tokens.light);
    if (page.choice.accent) {
      return applyAccentOverride(base, page.choice.accent, scheme);
    }
    return base;
  }, [page, scheme]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const vars = tokensToCssVars(activeTokens, scheme);
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
    root.setAttribute("data-scheme", scheme);
    root.setAttribute("data-preset", page.choice.preset);
    root.setAttribute("data-reduced-motion", reducedMotion ? "true" : "false");
    onSyncChrome?.(scheme, activeTokens.background);
  }, [activeTokens, scheme, page.choice.preset, reducedMotion, onSyncChrome]);

  const setPreset = useCallback((presetId: string) => {
    setPage((prev) => {
      const preset = prev.presets.find((p) => p.id === presetId);
      if (!preset) return prev;
      return {
        ...prev,
        choice: { ...prev.choice, preset: preset.id, accent: null },
        tokens: { light: preset.light, dark: preset.dark },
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
    setPage((prev) => ({ ...prev, choice: { ...prev.choice, accent: hex ? normalizeHex(hex) : null } }));
  }, []);

  const applyServerThemePage = useCallback((serverPage: ThemePage) => {
    setPage(serverPage);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      page,
      choice: page.choice,
      tokens: activeTokens,
      scheme,
      presets: page.presets,
      tints: page.tints ?? builtInTheme.tints ?? [],
      reducedMotion,
      setPreset,
      setAppearance,
      setEmberTint,
      setCustomAccent,
      setReducedMotion: setReducedMotionOverride,
      applyServerThemePage,
    }),
    [page, activeTokens, scheme, reducedMotion, setPreset, setAppearance, setEmberTint, setCustomAccent, applyServerThemePage],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Reads the active design-system theme context. */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be called inside a ThemeProvider");
  return ctx;
}
