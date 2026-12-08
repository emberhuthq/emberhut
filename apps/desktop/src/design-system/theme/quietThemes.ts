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
  /** Hue-less neutral selection tint (chips, menus, pickers); `brandAccent` is kept for the earlier presets. */
  brandAccent: string;
  brandAccentBg: string;
  /**
   * The one focal accent, kept to four landmarks: the active nav row (soft fill, 2px bar, accent icon), the primary
   * action (cta), the focus ring and selected option, and the counts that wait on you. Everything else stays slate.
   */
  focal: string;
  focalSoft: string;
  /** Accent ink for small counts on `focalSoft` (APCA |Lc| 60+). */
  focalText: string;
  cta: string;
  ctaHover: string;
  ctaFg: string;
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
 * Perceptual contract (theme.test.ts holds every theme to it, in APCA Lc and OKLCH lightness L):
 * - Dark themes: primary ink |Lc| 90-102 (fluent, no halation), secondary 48-66 and at least 0.21 L below primary,
 *   tertiary 35-48 and at least 0.07 L below secondary, on every ground from the sidebar to L4. The canvas sits at
 *   least 0.025 L above the sidebar and L1 < L2 < L3 < L4 climb in near-even steps.
 * - Light: primary Lc 98+ on the reading grounds, secondary 65-82 (0.22 L above primary), tertiary 50-66 (0.07 L
 *   above secondary) on every ground; the sidebar is tinted below the white canvas.
 * Grounds are cool-neutral slate (OKLCH hue ~265, chroma under 0.025), never warm grey.
 */
const light: QuietPalette = {
  bgPrimary: "#FFFFFF",
  bgSecondary: "#F4F5F8",
  bgTertiary: "#F6F7FA",
  bgScrim: "rgba(10, 12, 18, 0.45)",
  surfaceL1: "#F6F7FA",
  surfaceL2: "#FFFFFF",
  surfaceL3: "#ECEFF4",
  surfaceL4: "#E2E6EE",
  borderLight: "rgba(15, 20, 30, 0.08)",
  borderDefault: "rgba(15, 20, 30, 0.14)",
  borderHeavy: "rgba(15, 20, 30, 0.24)",
  textPrimary: "#111318",
  textSecondary: "#5A6170",
  textTertiary: "#7C8392",
  brand: "#111318",
  brandHover: "#2A2F3A",
  brandFg: "#FFFFFF",
  brandAccent: "#6B7385",
  brandAccentBg: "rgba(15, 20, 30, 0.06)",
  focal: "#4F46E5",
  focalSoft: "#EEF0FF",
  focalText: "#4338CA",
  cta: "#4F46E5",
  ctaHover: "#4338CA",
  ctaFg: "#FFFFFF",
  controlRest: "#FFFFFF",
  controlFill: "rgba(15, 20, 30, 0.045)",
  controlFillHover: "rgba(15, 20, 30, 0.075)",
  controlActive: "#FFFFFF",
  controlEdge: "rgba(15, 20, 30, 0.22)",
  controlOff: "rgba(105, 113, 130, 0.85)",
  navHover: "rgba(15, 20, 30, 0.05)",
  popoverBg: "#FFFFFF",
  toastBg: "#FFFFFF",
  inputBg: "#F9FAFB",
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
  desktopChrome: "#ECEEF2",
  desktopSidebar: "#F4F5F8",
  desktopContent: "#FFFFFF",
  desktopRaised: "#FFFFFF",
  desktopRaisedHigh: "#FFFFFF",
};

/** The default dark theme: ink on deep cool obsidian. */
const warmDark: QuietPalette = {
  bgPrimary: "#111317",
  bgSecondary: "#0B0C0F",
  bgTertiary: "#171A20",
  bgScrim: "rgba(5, 6, 8, 0.8)",
  surfaceL1: "#171A20",
  surfaceL2: "#1D2129",
  surfaceL3: "#242933",
  surfaceL4: "#2B313D",
  borderLight: "rgba(210, 220, 240, 0.07)",
  borderDefault: "rgba(210, 220, 240, 0.12)",
  borderHeavy: "rgba(210, 220, 240, 0.22)",
  textPrimary: "#F2F3F5",
  textSecondary: "#A3A9B6",
  textTertiary: "#878E9C",
  brand: "#ECEEF2",
  brandHover: "#D5D9E0",
  brandFg: "#0B0C0F",
  brandAccent: "#8A93A6",
  brandAccentBg: "rgba(210, 220, 240, 0.1)",
  focal: "#818CF8",
  focalSoft: "rgba(129, 140, 248, 0.13)",
  focalText: "#B4BFFD",
  cta: "#5B5CE6",
  ctaHover: "#6B6CF0",
  ctaFg: "#FFFFFF",
  controlRest: "#1D2129",
  controlFill: "#1D2129",
  controlFillHover: "#242933",
  controlActive: "#2B313D",
  controlEdge: "rgba(210, 220, 240, 0.18)",
  controlOff: "rgba(210, 220, 240, 0.32)",
  navHover: "rgba(210, 220, 240, 0.06)",
  popoverBg: "#1A1D24",
  toastBg: "#1A1D24",
  inputBg: "#0D0F12",
  statusSuccess: "hsl(140 40% 62%)",
  statusWarning: "hsl(40 72% 62%)",
  statusError: "hsl(0 85% 70%)",
  statusInfo: "hsl(213 80% 68%)",
  statusSuccessBg: "hsl(150 35% 12%)",
  statusWarningBg: "hsl(32 45% 12%)",
  statusErrorBg: "hsl(358 45% 12%)",
  statusInfoBg: "hsl(215 50% 14%)",
  statusSuccessText: "hsl(142 50% 74%)",
  statusWarningText: "hsl(38 85% 72%)",
  statusErrorText: "hsl(2 90% 81%)",
  statusInfoText: "hsl(213 85% 80%)",
  agentHues: DARK_AGENT_HUES,
  desktopChrome: "#0B0C0F",
  desktopSidebar: "#0B0C0F",
  desktopContent: "#111317",
  desktopRaised: "#171A20",
  desktopRaisedHigh: "#1D2129",
};

/** True OLED black chrome with an off-white (anti-halation) ink. */
const pureBlack: QuietPalette = {
  ...warmDark,
  bgPrimary: "#000000",
  bgSecondary: "#000000",
  bgTertiary: "#121317",
  bgScrim: "rgba(0, 0, 0, 0.8)",
  surfaceL1: "#121317",
  surfaceL2: "#1A1C21",
  surfaceL3: "#22252C",
  surfaceL4: "#2B2F38",
  borderLight: "rgba(255, 255, 255, 0.07)",
  borderDefault: "rgba(255, 255, 255, 0.13)",
  borderHeavy: "rgba(255, 255, 255, 0.22)",
  textPrimary: "#EDEEF0",
  textSecondary: "#A2A6AF",
  textTertiary: "#878B94",
  brand: "#EDEEF0",
  brandHover: "#D4D6DA",
  brandFg: "#0A0B0D",
  brandAccent: "#8B9099",
  brandAccentBg: "rgba(255, 255, 255, 0.09)",
  controlRest: "#1A1C21",
  controlFill: "#1A1C21",
  controlFillHover: "#22252C",
  controlActive: "#2B2F38",
  controlEdge: "rgba(255, 255, 255, 0.18)",
  controlOff: "rgba(255, 255, 255, 0.32)",
  navHover: "rgba(255, 255, 255, 0.06)",
  popoverBg: "#15161A",
  toastBg: "#15161A",
  inputBg: "#050608",
  statusSuccess: "hsl(146 30% 59%)",
  statusWarning: "hsl(37 55% 60%)",
  statusError: "hsl(0 60% 68%)",
  statusSuccessBg: "hsl(146 32% 10%)",
  statusWarningBg: "hsl(37 50% 10%)",
  statusErrorBg: "hsl(0 45% 10%)",
  statusInfoBg: "hsl(213 50% 13%)",
  statusSuccessText: "hsl(146 40% 70%)",
  statusWarningText: "hsl(37 62% 70%)",
  statusErrorText: "hsl(0 70% 80%)",
  statusInfoText: "hsl(213 80% 78%)",
  desktopChrome: "#000000",
  desktopSidebar: "#000000",
  desktopContent: "#090A0D",
  desktopRaised: "#121317",
  desktopRaisedHigh: "#1A1C21",
};

/** Cool deep translucent slate panes over the ambient field; toasts and the brand action stay opaque. */
const liquidGlass: QuietPalette = {
  ...warmDark,
  bgPrimary: "rgba(24, 27, 33, 0.78)",
  bgSecondary: "rgba(8, 9, 12, 0.75)",
  bgTertiary: "rgba(220, 228, 245, 0.08)",
  bgScrim: "rgba(4, 5, 8, 0.7)",
  surfaceL1: "rgba(33, 37, 46, 0.82)",
  surfaceL2: "rgba(40, 45, 55, 0.84)",
  surfaceL3: "rgba(47, 53, 64, 0.85)",
  surfaceL4: "rgba(54, 60, 73, 0.86)",
  borderLight: "rgba(220, 228, 245, 0.09)",
  borderDefault: "rgba(220, 228, 245, 0.15)",
  borderHeavy: "rgba(220, 228, 245, 0.24)",
  textPrimary: "#F3F4F7",
  textSecondary: "#A6ACB9",
  textTertiary: "#8B92A1",
  brandAccentBg: "rgba(220, 228, 245, 0.12)",
  controlRest: "rgba(220, 228, 245, 0.06)",
  controlFill: "rgba(220, 228, 245, 0.06)",
  controlFillHover: "rgba(220, 228, 245, 0.1)",
  controlActive: "rgba(220, 228, 245, 0.12)",
  controlEdge: "rgba(220, 228, 245, 0.2)",
  navHover: "rgba(220, 228, 245, 0.07)",
  popoverBg: "rgba(22, 25, 31, 0.66)",
  toastBg: "#16181E",
  inputBg: "rgba(0, 0, 0, 0.22)",
  desktopChrome: "rgba(8, 9, 12, 0.75)",
  desktopSidebar: "rgba(8, 9, 12, 0.75)",
  desktopContent: "rgba(24, 27, 33, 0.78)",
  desktopRaised: "rgba(33, 37, 46, 0.82)",
  desktopRaisedHigh: "rgba(40, 45, 55, 0.84)",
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
  { id: "warm-dark", name: "Dark", tagline: "Ink on deep obsidian", preset: MONOCHROME_PRESET, appearance: "dark" },
  { id: "pure-black", name: "Pure Black", tagline: "True black, soft white ink", preset: PURE_BLACK_PRESET, appearance: "dark" },
  { id: "liquid-glass", name: "Liquid Glass", tagline: "Translucent slate panes", preset: LIQUID_GLASS_PRESET, appearance: "dark" },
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
