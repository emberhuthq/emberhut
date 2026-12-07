import type { Appearance } from "./types.ts";

/** The four quiet monochrome themes a person picks between in Settings. */
export type QuietThemeId = "light" | "warm-dark" | "pure-black" | "liquid-glass";

/** Server preset ids that carry the quiet monochrome palettes. */
export const MONOCHROME_PRESET = "monochrome";
export const PURE_BLACK_PRESET = "pure-black";
export const LIQUID_GLASS_PRESET = "liquid-glass";

/** Every preset id in the quiet family (light mode of each is the shared Light theme). */
export const QUIET_PRESET_IDS: readonly string[] = [MONOCHROME_PRESET, PURE_BLACK_PRESET, LIQUID_GLASS_PRESET];

/** Full design-token palette for one quiet theme: every value is a ready CSS colour. */
export interface QuietPalette {
  /** Window ground and the one tint used for wells. */
  bgPrimary: string;
  bgSecondary: string;
  bgTertiary: string;
  bgScrim: string;
  /** Tonal elevation ladder: tracks, composer/dialog, user bubble, selected. */
  surfaceL1: string;
  surfaceL2: string;
  surfaceL3: string;
  surfaceL4: string;
  /** Hairline opacity stops. */
  borderLight: string;
  borderDefault: string;
  borderHeavy: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  /** Brand trio: the one loud action. */
  brand: string;
  brandHover: string;
  brandFg: string;
  /** Hue-less accent: focus edge, selection and active nav only. */
  brandAccent: string;
  brandAccentBg: string;
  controlRest: string;
  controlFill: string;
  controlFillHover: string;
  controlActive: string;
  controlEdge: string;
  controlOff: string;
  navHover: string;
  popoverBg: string;
  /** Toasts stay solid in every theme so they always read. */
  toastBg: string;
  inputBg: string;
  /** Status quartet (dots) with their soft tints and readable text. */
  statusSuccess: string;
  statusWarning: string;
  statusError: string;
  statusInfo: string;
  statusSuccessBg: string;
  statusWarningBg: string;
  statusErrorBg: string;
  statusInfoBg: string;
  statusSuccessText: string;
  statusWarningText: string;
  statusErrorText: string;
  statusInfoText: string;
  /** Helper identity hues (never status). */
  agentHues: readonly [string, string, string, string, string, string];
  /** Desktop window ladder: chrome, sidebar, content, raised, raised-high. */
  desktopChrome: string;
  desktopSidebar: string;
  desktopContent: string;
  desktopRaised: string;
  desktopRaisedHigh: string;
}

const LIGHT_AGENT_HUES = [
  "hsl(330 60% 58%)",
  "hsl(30 80% 55%)",
  "hsl(160 45% 42%)",
  "hsl(265 55% 60%)",
  "hsl(10 75% 58%)",
  "hsl(200 65% 48%)",
] as const;

const DARK_AGENT_HUES = [
  "hsl(330 70% 70%)",
  "hsl(32 85% 62%)",
  "hsl(160 50% 55%)",
  "hsl(265 60% 70%)",
  "hsl(10 80% 65%)",
  "hsl(200 70% 60%)",
] as const;

const light: QuietPalette = {
  bgPrimary: "hsl(0 0% 100%)",
  bgSecondary: "hsl(0 0% 100%)",
  bgTertiary: "hsl(0 0% 95%)",
  bgScrim: "hsl(0 0% 5% / 0.5)",
  surfaceL1: "hsl(0 0% 100%)",
  surfaceL2: "hsl(0 0% 100%)",
  surfaceL3: "hsl(0 0% 96%)",
  surfaceL4: "hsl(0 0% 93%)",
  borderLight: "hsl(0 0% 0% / 0.06)",
  borderDefault: "hsl(0 0% 0% / 0.09)",
  borderHeavy: "hsl(0 0% 0% / 0.25)",
  textPrimary: "hsl(0 0% 4%)",
  textSecondary: "hsl(0 0% 32%)",
  textTertiary: "hsl(0 0% 42%)",
  brand: "hsl(0 0% 4%)",
  brandHover: "hsl(0 0% 22%)",
  brandFg: "hsl(0 0% 100%)",
  brandAccent: "hsl(0 0% 45%)",
  brandAccentBg: "hsl(0 0% 0% / 0.05)",
  controlRest: "hsl(0 0% 100%)",
  controlFill: "hsl(0 0% 0% / 0.04)",
  controlFillHover: "hsl(0 0% 0% / 0.06)",
  controlActive: "hsl(0 0% 100%)",
  controlEdge: "hsl(0 0% 0% / 0.25)",
  controlOff: "hsl(0 0% 45% / 0.85)",
  navHover: "hsl(0 0% 0% / 0.04)",
  popoverBg: "hsl(0 0% 100%)",
  toastBg: "hsl(0 0% 100%)",
  inputBg: "hsl(0 0% 100%)",
  statusSuccess: "hsl(142 71% 45%)",
  statusWarning: "hsl(38 92% 50%)",
  statusError: "hsl(0 84% 60%)",
  statusInfo: "hsl(211 100% 50%)",
  statusSuccessBg: "hsl(142 76% 97%)",
  statusWarningBg: "hsl(38 92% 95%)",
  statusErrorBg: "hsl(0 100% 97%)",
  statusInfoBg: "hsl(213 94% 96%)",
  statusSuccessText: "hsl(142 71% 29%)",
  statusWarningText: "hsl(28 100% 32%)",
  statusErrorText: "hsl(1 80% 45%)",
  statusInfoText: "hsl(213 76% 36%)",
  agentHues: LIGHT_AGENT_HUES,
  desktopChrome: "hsl(0 0% 95%)",
  desktopSidebar: "hsl(0 0% 98%)",
  desktopContent: "hsl(0 0% 100%)",
  desktopRaised: "hsl(0 0% 100%)",
  desktopRaisedHigh: "hsl(0 0% 100%)",
};

const warmDark: QuietPalette = {
  bgPrimary: "hsl(60 4% 11%)",
  bgSecondary: "hsl(60 4% 9%)",
  bgTertiary: "hsl(60 3% 17%)",
  bgScrim: "hsl(60 5% 4% / 0.8)",
  surfaceL1: "hsl(60 3% 15%)",
  surfaceL2: "hsl(60 3% 19%)",
  surfaceL3: "hsl(60 3% 24%)",
  surfaceL4: "hsl(60 3% 29%)",
  borderLight: "hsl(0 0% 100% / 0.03)",
  borderDefault: "hsl(0 0% 100% / 0.06)",
  borderHeavy: "hsl(0 0% 100% / 0.1)",
  textPrimary: "hsl(42 14% 95%)",
  textSecondary: "hsl(42 14% 95% / 0.83)",
  textTertiary: "hsl(42 14% 95% / 0.71)",
  brand: "hsl(44 16% 81%)",
  brandHover: "hsl(44 14% 72%)",
  brandFg: "hsl(60 4% 10%)",
  brandAccent: "hsl(35 6% 61%)",
  brandAccentBg: "hsl(42 14% 95% / 0.12)",
  controlRest: "hsl(60 3% 19%)",
  controlFill: "hsl(60 3% 19%)",
  controlFillHover: "hsl(60 3% 24%)",
  controlActive: "hsl(60 3% 29%)",
  controlEdge: "hsl(0 0% 100% / 0.1)",
  controlOff: "hsl(0 0% 100% / 0.36)",
  navHover: "hsl(42 14% 95% / 0.05)",
  popoverBg: "hsl(60 3% 16%)",
  toastBg: "hsl(60 3% 16%)",
  inputBg: "hsl(60 3% 16%)",
  statusSuccess: "hsl(132 29% 61%)",
  statusWarning: "hsl(40 68% 62%)",
  statusError: "hsl(0 91% 71%)",
  statusInfo: "hsl(211 73% 66%)",
  statusSuccessBg: "hsl(142 40% 14%)",
  statusWarningBg: "hsl(30 50% 14%)",
  statusErrorBg: "hsl(1 50% 15%)",
  statusInfoBg: "hsl(213 50% 16%)",
  statusSuccessText: "hsl(142 45% 70%)",
  statusWarningText: "hsl(35 80% 70%)",
  statusErrorText: "hsl(1 80% 75%)",
  statusInfoText: "hsl(213 80% 76%)",
  agentHues: DARK_AGENT_HUES,
  desktopChrome: "hsl(60 4% 9%)",
  desktopSidebar: "hsl(60 4% 9%)",
  desktopContent: "hsl(60 4% 11%)",
  desktopRaised: "hsl(60 3% 15%)",
  desktopRaisedHigh: "hsl(60 3% 19%)",
};

const pureBlack: QuietPalette = {
  ...warmDark,
  bgPrimary: "hsl(0 0% 0%)",
  bgSecondary: "hsl(0 0% 0%)",
  bgTertiary: "hsl(0 0% 11%)",
  bgScrim: "hsl(0 0% 2% / 0.8)",
  surfaceL1: "hsl(0 0% 9%)",
  surfaceL2: "hsl(0 0% 13%)",
  surfaceL3: "hsl(0 0% 17%)",
  surfaceL4: "hsl(0 0% 20%)",
  borderLight: "hsl(0 0% 100% / 0.06)",
  borderDefault: "hsl(0 0% 100% / 0.1)",
  borderHeavy: "hsl(0 0% 100% / 0.16)",
  textPrimary: "hsl(0 0% 100%)",
  textSecondary: "hsl(0 0% 80%)",
  textTertiary: "hsl(0 0% 69%)",
  brand: "hsl(0 0% 96%)",
  brandHover: "hsl(0 0% 86%)",
  brandFg: "hsl(0 0% 6%)",
  brandAccent: "hsl(0 0% 58%)",
  brandAccentBg: "hsl(0 0% 100% / 0.1)",
  controlRest: "hsl(0 0% 13%)",
  controlFill: "hsl(0 0% 13%)",
  controlFillHover: "hsl(0 0% 17%)",
  controlActive: "hsl(0 0% 20%)",
  controlEdge: "hsl(0 0% 100% / 0.16)",
  navHover: "hsl(0 0% 100% / 0.06)",
  popoverBg: "hsl(0 0% 10%)",
  toastBg: "hsl(0 0% 10%)",
  inputBg: "hsl(0 0% 10%)",
  statusSuccess: "hsl(146 30% 59%)",
  statusWarning: "hsl(37 55% 60%)",
  statusError: "hsl(0 50% 66%)",
  statusSuccessBg: "hsl(146 32% 11%)",
  statusWarningBg: "hsl(37 50% 11%)",
  statusErrorBg: "hsl(0 45% 12%)",
  statusSuccessText: "hsl(146 36% 64%)",
  statusWarningText: "hsl(37 58% 64%)",
  statusErrorText: "hsl(0 55% 70%)",
  desktopChrome: "hsl(0 0% 0%)",
  desktopSidebar: "hsl(0 0% 0%)",
  desktopContent: "hsl(0 0% 0%)",
  desktopRaised: "hsl(0 0% 9%)",
  desktopRaisedHigh: "hsl(0 0% 13%)",
};

const liquidGlass: QuietPalette = {
  ...pureBlack,
  bgPrimary: "hsl(240 4% 5% / 0.55)",
  bgSecondary: "hsl(240 4% 3% / 0.5)",
  bgTertiary: "hsl(0 0% 100% / 0.08)",
  bgScrim: "hsl(240 5% 2% / 0.7)",
  surfaceL1: "hsl(240 4% 9% / 0.72)",
  surfaceL2: "hsl(240 4% 12% / 0.72)",
  surfaceL3: "hsl(240 4% 16% / 0.78)",
  surfaceL4: "hsl(240 4% 20% / 0.8)",
  borderLight: "hsl(0 0% 100% / 0.07)",
  borderDefault: "hsl(0 0% 100% / 0.12)",
  borderHeavy: "hsl(0 0% 100% / 0.18)",
  textPrimary: "hsl(0 0% 97%)",
  textSecondary: "hsl(0 0% 97% / 0.83)",
  textTertiary: "hsl(0 0% 97% / 0.71)",
  brandAccentBg: "hsl(0 0% 97% / 0.14)",
  controlRest: "hsl(0 0% 100% / 0.06)",
  controlFill: "hsl(0 0% 100% / 0.06)",
  controlFillHover: "hsl(0 0% 100% / 0.1)",
  controlActive: "hsl(0 0% 100% / 0.14)",
  controlEdge: "hsl(0 0% 100% / 0.18)",
  navHover: "hsl(0 0% 100% / 0.07)",
  popoverBg: "hsl(240 5% 11% / 0.62)",
  toastBg: "hsl(240 5% 11%)",
  inputBg: "hsl(0 0% 100% / 0.06)",
  desktopChrome: "hsl(240 4% 3% / 0.5)",
  desktopSidebar: "hsl(240 4% 3% / 0.5)",
  desktopContent: "hsl(240 4% 5% / 0.55)",
  desktopRaised: "hsl(240 4% 12% / 0.72)",
  desktopRaisedHigh: "hsl(240 4% 18% / 0.72)",
};

/** The quiet palettes by theme id. */
export const QUIET_PALETTES: Readonly<Record<QuietThemeId, QuietPalette>> = {
  light,
  "warm-dark": warmDark,
  "pure-black": pureBlack,
  "liquid-glass": liquidGlass,
};

/** One entry of the Settings theme picker: a name, and the preset + appearance it sets. */
export interface QuietThemeOption {
  id: QuietThemeId;
  name: string;
  tagline: string;
  preset: string;
  appearance: Exclude<Appearance, "system">;
}

export const QUIET_THEME_OPTIONS: readonly QuietThemeOption[] = [
  { id: "light", name: "Light", tagline: "Ink on white", preset: MONOCHROME_PRESET, appearance: "light" },
  { id: "warm-dark", name: "Warm Dark", tagline: "Cream on warm charcoal", preset: MONOCHROME_PRESET, appearance: "dark" },
  { id: "pure-black", name: "Pure Black", tagline: "True black, soft white ink", preset: PURE_BLACK_PRESET, appearance: "dark" },
  { id: "liquid-glass", name: "Liquid Glass", tagline: "Translucent panes", preset: LIQUID_GLASS_PRESET, appearance: "dark" },
];

/**
 * The quiet theme a preset renders as in a scheme, or `null` for an earlier accent preset
 * (those keep their own colours so a saved choice never changes under anyone).
 */
export function quietThemeFor(presetId: string, scheme: "light" | "dark"): QuietThemeId | null {
  if (!QUIET_PRESET_IDS.includes(presetId)) return null;
  if (scheme === "light") return "light";
  if (presetId === PURE_BLACK_PRESET) return "pure-black";
  if (presetId === LIQUID_GLASS_PRESET) return "liquid-glass";
  return "warm-dark";
}
