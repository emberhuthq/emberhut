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
  /**
   * Inner panes beside the reading stage (master queues, list panes, the focus rail): a step off the stage so adjacent
   * panes never share a ground. `insetBg` is a recessed well inside a card (previews, callouts).
   */
  paneRail: string;
  insetBg: string;
  /**
   * The selection contract for a picked row or an active filter (a queue item, an approval, a project pill): a focal
   * wash that reads on the pane rail and on the stage alike, its focal edge, and (in CSS) a 2.5px `focal` bar.
   */
  selectedBg: string;
  selectedBorder: string;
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
 *   tertiary 35-48 and at least 0.07 L below secondary, on every ground from the sidebar to L4. The reading canvas
 *   is the deepest ground, at least 0.025 L below the framing sidebar, and L1 < L2 < L3 < L4 climb from it in
 *   near-even steps.
 * - Light (anti-glare): a canvas at OKLCH L 0.955-0.976, the sidebar 0.025+ below it and cards just above it (under
 *   0.992); primary Lc 85-102, secondary 55-74 (0.22 L above primary), tertiary 38-54 (0.07 L
 *   above secondary) on every ground.
 * Dark grounds are cool-neutral slate (OKLCH hue ~265, chroma under 0.025); Light is warm stone paper.
 */
const light: QuietPalette = {
  // Warm stone-paper daylight: a #F5F4F0 reading canvas (never peak white) framed by a #EAE8E2 stone sidebar,
  // inner panes on #ECEAE3, cards, the composer and popovers softly lifted to #FCFBF8, fields and wells at #EEEDE7.
  bgPrimary: "#F5F4F0",
  bgSecondary: "#EAE8E2",
  bgTertiary: "#FCFBF8",
  bgScrim: "rgba(31, 32, 36, 0.4)",
  surfaceL1: "#FCFBF8",
  surfaceL2: "#FCFBF8",
  surfaceL3: "#EAE8E1",
  surfaceL4: "#E4E2DB",
  borderLight: "rgba(31, 32, 36, 0.06)",
  borderDefault: "rgba(31, 32, 36, 0.09)",
  borderHeavy: "rgba(31, 32, 36, 0.16)",
  textPrimary: "#1F2024",
  textSecondary: "#6A6C73",
  textTertiary: "#94969D",
  brand: "#1F2024",
  brandHover: "#3A3B40",
  brandFg: "#FFFFFF",
  brandAccent: "#6B6D74",
  brandAccentBg: "rgba(31, 32, 36, 0.05)",
  focal: "#4F46E5",
  focalSoft: "rgba(79, 70, 229, 0.09)",
  focalText: "#4338CA",
  cta: "#4F46E5",
  ctaHover: "#4338CA",
  ctaFg: "#FFFFFF",
  controlRest: "#FCFBF8",
  controlFill: "rgba(31, 32, 36, 0.045)",
  controlFillHover: "rgba(31, 32, 36, 0.07)",
  controlActive: "#FCFBF8",
  controlEdge: "rgba(31, 32, 36, 0.14)",
  controlOff: "rgba(118, 120, 128, 0.8)",
  navHover: "rgba(31, 32, 36, 0.05)",
  popoverBg: "#FCFBF8",
  toastBg: "#FCFBF8",
  inputBg: "#EEEDE7",
  statusSuccess: "hsl(152 60% 38%)",
  statusWarning: "hsl(36 90% 46%)",
  statusError: "hsl(0 72% 52%)",
  statusInfo: "hsl(217 80% 50%)",
  statusSuccessBg: "hsl(150 40% 92%)",
  statusWarningBg: "hsl(40 80% 91%)",
  statusErrorBg: "hsl(4 80% 94%)",
  statusInfoBg: "hsl(215 70% 94%)",
  statusSuccessText: "hsl(152 65% 24%)",
  statusWarningText: "hsl(28 95% 28%)",
  statusErrorText: "hsl(0 70% 38%)",
  statusInfoText: "hsl(217 75% 34%)",
  agentHues: LIGHT_AGENT_HUES,
  desktopChrome: "#EAE8E2",
  desktopSidebar: "#EAE8E2",
  desktopContent: "#F5F4F0",
  desktopRaised: "#FCFBF8",
  desktopRaisedHigh: "#FCFBF8",
  paneRail: "#ECEAE3",
  insetBg: "#EEEDE7",
  selectedBg: "rgba(79, 70, 229, 0.08)",
  selectedBorder: "rgba(79, 70, 229, 0.4)",
};

/** The default dark theme: ink on a deep obsidian reading canvas, framed by a lighter slate sidebar. */
const warmDark: QuietPalette = {
  bgPrimary: "#0B0C0F",
  bgSecondary: "#12141A",
  // Raised fills (cards, chips, the picked pill) sit a clear step above the pane rail, never on its ground.
  bgTertiary: "#1D212D",
  bgScrim: "rgba(5, 6, 8, 0.8)",
  surfaceL1: "#14161D",
  surfaceL2: "#1B1E27",
  surfaceL3: "#222632",
  surfaceL4: "#292F3E",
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
  controlRest: "#1B1E27",
  controlFill: "#1B1E27",
  controlFillHover: "#222632",
  controlActive: "#292F3E",
  controlEdge: "rgba(210, 220, 240, 0.18)",
  controlOff: "rgba(210, 220, 240, 0.32)",
  navHover: "rgba(210, 220, 240, 0.06)",
  popoverBg: "#181B22",
  toastBg: "#181B22",
  inputBg: "#08090B",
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
  desktopChrome: "#12141A",
  desktopSidebar: "#12141A",
  desktopContent: "#0B0C0F",
  desktopRaised: "#161922",
  desktopRaisedHigh: "#1B1E27",
  paneRail: "#13161D",
  insetBg: "#0E1016",
  selectedBg: "rgba(129, 140, 248, 0.16)",
  selectedBorder: "rgba(129, 140, 248, 0.55)",
};

/** True OLED black where you read, framed by a charcoal sidebar, with an off-white (anti-halation) ink. */
const pureBlack: QuietPalette = {
  ...warmDark,
  bgPrimary: "#000000",
  bgSecondary: "#0D0E12",
  bgTertiary: "#181C26",
  bgScrim: "rgba(0, 0, 0, 0.8)",
  surfaceL1: "#0E1015",
  surfaceL2: "#161921",
  surfaceL3: "#1E222C",
  surfaceL4: "#272C38",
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
  controlRest: "#161921",
  controlFill: "#161921",
  controlFillHover: "#1E222C",
  controlActive: "#272C38",
  controlEdge: "rgba(255, 255, 255, 0.18)",
  controlOff: "rgba(255, 255, 255, 0.32)",
  navHover: "rgba(255, 255, 255, 0.06)",
  popoverBg: "#121419",
  toastBg: "#121419",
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
  desktopChrome: "#0D0E12",
  desktopSidebar: "#0D0E12",
  desktopContent: "#000000",
  desktopRaised: "#12141B",
  desktopRaisedHigh: "#161921",
  paneRail: "#0D0E13",
  insetBg: "#08090C",
  selectedBg: "rgba(129, 140, 248, 0.18)",
  selectedBorder: "rgba(129, 140, 248, 0.55)",
};

/** A deep translucent reading pane beside a lighter frosted sidebar over the ambient field; toasts and actions stay opaque. */
const liquidGlass: QuietPalette = {
  ...warmDark,
  bgPrimary: "rgba(8, 9, 12, 0.86)",
  bgSecondary: "rgba(30, 34, 42, 0.72)",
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
  // A touch lighter so the active-row icon still reads on the frosted sidebar under the brightest glow.
  focal: "#8B95F9",
  controlRest: "rgba(220, 228, 245, 0.06)",
  controlFill: "rgba(220, 228, 245, 0.06)",
  controlFillHover: "rgba(220, 228, 245, 0.1)",
  controlActive: "rgba(220, 228, 245, 0.12)",
  controlEdge: "rgba(220, 228, 245, 0.2)",
  navHover: "rgba(220, 228, 245, 0.07)",
  popoverBg: "rgba(22, 25, 31, 0.66)",
  toastBg: "#16181E",
  inputBg: "rgba(0, 0, 0, 0.22)",
  desktopChrome: "rgba(30, 34, 42, 0.72)",
  desktopSidebar: "rgba(30, 34, 42, 0.72)",
  desktopContent: "rgba(8, 9, 12, 0.86)",
  desktopRaised: "rgba(33, 37, 46, 0.82)",
  desktopRaisedHigh: "rgba(40, 45, 55, 0.84)",
  paneRail: "rgba(26, 29, 37, 0.86)",
  insetBg: "rgba(0, 0, 0, 0.22)",
  selectedBg: "rgba(139, 149, 249, 0.2)",
  selectedBorder: "rgba(139, 149, 249, 0.55)",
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
