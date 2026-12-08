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

/*
 * Contrast contract (theme.test.ts holds every theme to it): primary ink 7:1 and secondary 4.5:1 on every ground
 * and ladder step; tertiary 4.5:1 on the chrome, sidebar, content panel, L1-L3 and popovers, 3:1 on L4 (the
 * selected fill, which carries primary ink). The sidebar sits visibly darker (lighter in Light) than the panel.
 */
const light: QuietPalette = {
  bgPrimary: "hsl(0 0% 100%)",
  bgSecondary: "hsl(220 14% 96.5%)",
  bgTertiary: "hsl(220 14% 96%)",
  bgScrim: "hsl(220 15% 5% / 0.5)",
  surfaceL1: "hsl(220 14% 97%)",
  surfaceL2: "hsl(0 0% 100%)",
  surfaceL3: "hsl(220 13% 93.5%)",
  surfaceL4: "hsl(220 12% 89%)",
  borderLight: "hsl(220 15% 10% / 0.08)",
  borderDefault: "hsl(220 15% 10% / 0.14)",
  borderHeavy: "hsl(220 15% 10% / 0.26)",
  textPrimary: "hsl(220 16% 8%)",
  textSecondary: "hsl(220 10% 34%)",
  textTertiary: "hsl(220 8% 42%)",
  brand: "hsl(220 16% 8%)",
  brandHover: "hsl(220 10% 22%)",
  brandFg: "hsl(0 0% 100%)",
  brandAccent: "hsl(220 8% 45%)",
  brandAccentBg: "hsl(220 15% 10% / 0.06)",
  controlRest: "hsl(0 0% 100%)",
  controlFill: "hsl(220 15% 10% / 0.045)",
  controlFillHover: "hsl(220 15% 10% / 0.075)",
  controlActive: "hsl(0 0% 100%)",
  controlEdge: "hsl(220 15% 10% / 0.22)",
  controlOff: "hsl(220 8% 45% / 0.85)",
  navHover: "hsl(220 15% 10% / 0.05)",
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
  desktopChrome: "hsl(220 12% 93.5%)",
  desktopSidebar: "hsl(220 14% 96.5%)",
  desktopContent: "hsl(0 0% 100%)",
  desktopRaised: "hsl(0 0% 100%)",
  desktopRaisedHigh: "hsl(0 0% 100%)",
};

const warmDark: QuietPalette = {
  bgPrimary: "hsl(40 4% 11.5%)",
  bgSecondary: "hsl(40 5% 8%)",
  bgTertiary: "hsl(40 4% 15%)",
  bgScrim: "hsl(40 5% 4% / 0.8)",
  surfaceL1: "hsl(40 4% 15%)",
  surfaceL2: "hsl(40 3% 18.5%)",
  surfaceL3: "hsl(40 3% 23%)",
  surfaceL4: "hsl(40 3% 27.5%)",
  borderLight: "hsl(40 10% 100% / 0.08)",
  borderDefault: "hsl(40 10% 100% / 0.13)",
  borderHeavy: "hsl(40 10% 100% / 0.22)",
  textPrimary: "hsl(40 18% 96%)",
  textSecondary: "hsl(40 8% 74%)",
  textTertiary: "hsl(40 6% 64%)",
  brand: "hsl(42 20% 92%)",
  brandHover: "hsl(42 16% 84%)",
  brandFg: "hsl(40 6% 8%)",
  brandAccent: "hsl(38 6% 62%)",
  brandAccentBg: "hsl(40 18% 96% / 0.12)",
  controlRest: "hsl(40 3% 18.5%)",
  controlFill: "hsl(40 3% 18.5%)",
  controlFillHover: "hsl(40 3% 23%)",
  controlActive: "hsl(40 3% 27.5%)",
  controlEdge: "hsl(40 10% 100% / 0.18)",
  controlOff: "hsl(0 0% 100% / 0.36)",
  navHover: "hsl(40 18% 96% / 0.06)",
  popoverBg: "hsl(40 3% 16.5%)",
  toastBg: "hsl(40 3% 16.5%)",
  inputBg: "hsl(40 4% 15%)",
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
  desktopChrome: "hsl(40 5% 8%)",
  desktopSidebar: "hsl(40 5% 8%)",
  desktopContent: "hsl(40 4% 11.5%)",
  desktopRaised: "hsl(40 4% 15%)",
  desktopRaisedHigh: "hsl(40 3% 18.5%)",
};

const pureBlack: QuietPalette = {
  ...warmDark,
  bgPrimary: "hsl(0 0% 0%)",
  bgSecondary: "hsl(0 0% 0%)",
  bgTertiary: "hsl(0 0% 9%)",
  bgScrim: "hsl(0 0% 2% / 0.8)",
  surfaceL1: "hsl(0 0% 9%)",
  surfaceL2: "hsl(0 0% 13%)",
  surfaceL3: "hsl(0 0% 17%)",
  surfaceL4: "hsl(0 0% 22%)",
  borderLight: "hsl(0 0% 100% / 0.08)",
  borderDefault: "hsl(0 0% 100% / 0.14)",
  borderHeavy: "hsl(0 0% 100% / 0.24)",
  textPrimary: "hsl(0 0% 100%)",
  textSecondary: "hsl(0 0% 74%)",
  textTertiary: "hsl(0 0% 58%)",
  brand: "hsl(0 0% 96%)",
  brandHover: "hsl(0 0% 86%)",
  brandFg: "hsl(0 0% 6%)",
  brandAccent: "hsl(0 0% 58%)",
  brandAccentBg: "hsl(0 0% 100% / 0.1)",
  controlRest: "hsl(0 0% 13%)",
  controlFill: "hsl(0 0% 13%)",
  controlFillHover: "hsl(0 0% 17%)",
  controlActive: "hsl(0 0% 22%)",
  controlEdge: "hsl(0 0% 100% / 0.2)",
  navHover: "hsl(0 0% 100% / 0.06)",
  popoverBg: "hsl(0 0% 10%)",
  toastBg: "hsl(0 0% 10%)",
  inputBg: "hsl(0 0% 9%)",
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
  desktopContent: "hsl(0 0% 4.5%)",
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
  borderLight: "hsl(0 0% 100% / 0.09)",
  borderDefault: "hsl(0 0% 100% / 0.16)",
  borderHeavy: "hsl(0 0% 100% / 0.26)",
  textPrimary: "hsl(0 0% 98%)",
  textSecondary: "hsl(0 0% 76%)",
  textTertiary: "hsl(0 0% 60%)",
  brandAccentBg: "hsl(0 0% 97% / 0.14)",
  controlRest: "hsl(0 0% 100% / 0.06)",
  controlFill: "hsl(0 0% 100% / 0.06)",
  controlFillHover: "hsl(0 0% 100% / 0.1)",
  controlActive: "hsl(0 0% 100% / 0.14)",
  controlEdge: "hsl(0 0% 100% / 0.22)",
  navHover: "hsl(0 0% 100% / 0.07)",
  popoverBg: "hsl(240 5% 11% / 0.62)",
  toastBg: "hsl(240 5% 11%)",
  inputBg: "hsl(0 0% 100% / 0.06)",
  desktopChrome: "hsl(240 4% 3% / 0.5)",
  desktopSidebar: "hsl(240 4% 3% / 0.5)",
  desktopContent: "hsl(240 4% 10% / 0.7)",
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
