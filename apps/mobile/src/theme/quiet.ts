/**
 * The quiet monochrome themes on phones: Light, Dark, Pure Black and Liquid Glass, the
 * same ladder, hairlines, brand trio, status quartet and helper hues as the desktop. Every tone
 * is an opaque "#RRGGBB" (alpha hairlines are pre-blended onto the surface they sit on), so they
 * read on any parent and need no blur; Liquid Glass on a phone is its tonal steps alone.
 */

/** The four themes a person picks between. */
export type QuietThemeId = "light" | "warm-dark" | "pure-black" | "liquid-glass";

/** Server preset ids in the quiet family. */
export const MONOCHROME_PRESET = "monochrome";
export const PURE_BLACK_PRESET = "pure-black";
export const LIQUID_GLASS_PRESET = "liquid-glass";
export const QUIET_PRESET_IDS: readonly string[] = [MONOCHROME_PRESET, PURE_BLACK_PRESET, LIQUID_GLASS_PRESET];

export interface QuietTones {
  /** The screen ground and the card ground (the first ladder step). */
  background: string;
  surface: string;
  /**
   * Three ink tiers on APCA + OKLCH targets (colors.test.ts holds them): in dark themes primary |Lc| 90-102,
   * secondary 48-66, tertiary 35-48 on every step, each tier clearly darker in OKLCH lightness than the one above;
   * in Light primary 98+, secondary 65-82, tertiary 50-66.
   */
  text: string;
  textSecondary: string;
  textTertiary: string;
  /** Tonal elevation: tracks, composer/sheet, your bubble, selected. */
  surfaceL1: string;
  surfaceL2: string;
  surfaceL3: string;
  surfaceL4: string;
  /** Hairlines: light, default, heavy (focus edge). */
  borderLight: string;
  borderDefault: string;
  borderHeavy: string;
  /** The one loud action. */
  brand: string;
  brandHover: string;
  brandFg: string;
  /** Hue-less selection tint. */
  brandAccentBg: string;
  /**
   * The one focal accent, kept to the landmarks: the active tab, the primary action (cta), the picked option and what
   * waits on you (badges, counts). `focalText` is the accent as small text on `focalSoft`; `onFocal` reads on `focal`.
   */
  focal: string;
  focalSoft: string;
  focalText: string;
  onFocal: string;
  cta: string;
  ctaPressed: string;
  ctaFg: string;
  controlFill: string;
  controlActive: string;
  controlEdge: string;
  controlOff: string;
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
}

const light: QuietTones = {
  background: "#FFFFFF",
  surface: "#F6F7FA",
  text: "#111318",
  textSecondary: "#5A6170",
  textTertiary: "#7C8392",
  surfaceL1: "#F6F7FA",
  surfaceL2: "#FFFFFF",
  surfaceL3: "#ECEFF4",
  surfaceL4: "#E2E6EE",
  borderLight: "#E4E5E8",
  borderDefault: "#D6D7DB",
  borderHeavy: "#BFC1C5",
  brand: "#111318",
  brandHover: "#2A2F3A",
  brandFg: "#FFFFFF",
  brandAccentBg: "#F1F1F2",
  focal: "#4F46E5",
  focalSoft: "#EEF0FF",
  focalText: "#4338CA",
  onFocal: "#FFFFFF",
  cta: "#4F46E5",
  ctaPressed: "#4338CA",
  ctaFg: "#FFFFFF",
  controlFill: "#F4F4F5",
  controlActive: "#FFFFFF",
  controlEdge: "#C3C5CA",
  controlOff: "#7E8594",
  statusSuccess: "#21C45D",
  statusWarning: "#F59F0A",
  statusError: "#EF4343",
  statusInfo: "#007BFF",
  statusSuccessBg: "#F2FDF6",
  statusWarningBg: "#FEF5E7",
  statusErrorBg: "#FFF0F0",
  statusInfoBg: "#EBF4FE",
  statusSuccessText: "#157E3C",
  statusWarningText: "#A34C00",
  statusErrorText: "#CF1A17",
  statusInfoText: "#1655A2",
  agentHues: ["#D45494", "#E88C30", "#3B9B7B", "#9061D1", "#E45E44", "#2B95CA"],
};

const warmDark: QuietTones = {
  background: "#111317",
  surface: "#171A20",
  text: "#F2F3F5",
  textSecondary: "#A3A9B6",
  textTertiary: "#878E9C",
  surfaceL1: "#171A20",
  surfaceL2: "#1D2129",
  surfaceL3: "#242933",
  surfaceL4: "#2B313D",
  borderLight: "#24282F",
  borderDefault: "#2D3139",
  borderHeavy: "#40454E",
  brand: "#ECEEF2",
  brandHover: "#D5D9E0",
  brandFg: "#0B0C0F",
  brandAccentBg: "#24272D",
  focal: "#818CF8",
  focalSoft: "#202334",
  focalText: "#B4BFFD",
  onFocal: "#FFFFFF",
  cta: "#5B5CE6",
  ctaPressed: "#6B6CF0",
  ctaFg: "#FFFFFF",
  controlFill: "#1D2129",
  controlActive: "#2B313D",
  controlEdge: "#393D45",
  controlOff: "#535863",
  statusSuccess: "#77C591",
  statusWarning: "#E4B558",
  statusError: "#F47171",
  statusInfo: "#6CA7EF",
  statusSuccessBg: "#14291F",
  statusWarningBg: "#2C2011",
  statusErrorBg: "#2C1112",
  statusInfoBg: "#122136",
  statusSuccessText: "#9CDEB4",
  statusWarningText: "#F4C87B",
  statusErrorText: "#FAA6A3",
  statusInfoText: "#A1C8F7",
  agentHues: ["#E87DB3", "#F0A44C", "#53C69F", "#AB85E0", "#ED765E", "#52B1E0"],
};

const pureBlack: QuietTones = {
  background: "#000000",
  surface: "#121317",
  text: "#EDEEF0",
  textSecondary: "#A2A6AF",
  textTertiary: "#878B94",
  surfaceL1: "#121317",
  surfaceL2: "#1A1C21",
  surfaceL3: "#22252C",
  surfaceL4: "#2B2F38",
  borderLight: "#232427",
  borderDefault: "#313235",
  borderHeavy: "#46474A",
  brand: "#EDEEF0",
  brandHover: "#D4D6DA",
  brandFg: "#0A0B0D",
  brandAccentBg: "#171717",
  focal: "#818CF8",
  focalSoft: "#111220",
  focalText: "#B4BFFD",
  onFocal: "#FFFFFF",
  cta: "#5B5CE6",
  ctaPressed: "#6B6CF0",
  ctaFg: "#FFFFFF",
  controlFill: "#1A1C21",
  controlActive: "#2B2F38",
  controlEdge: "#3D3D41",
  controlOff: "#5E5F61",
  statusSuccess: "#77B692",
  statusWarning: "#D1A661",
  statusError: "#DE7C7C",
  statusInfo: "#6CA7EF",
  statusSuccessBg: "#112218",
  statusWarningBg: "#261C0D",
  statusErrorBg: "#250E0E",
  statusInfoBg: "#111F32",
  statusSuccessText: "#94D1AE",
  statusWarningText: "#E2BE83",
  statusErrorText: "#F0A8A8",
  statusInfoText: "#9AC2F4",
  agentHues: ["#E87DB3", "#F0A44C", "#53C69F", "#AB85E0", "#ED765E", "#52B1E0"],
};

const liquidGlass: QuietTones = {
  background: "#14171C",
  surface: "#1F222B",
  text: "#F3F4F7",
  textSecondary: "#A6ACB9",
  textTertiary: "#8B92A1",
  surfaceL1: "#1F222B",
  surfaceL2: "#252933",
  surfaceL3: "#2B303B",
  surfaceL4: "#313743",
  borderLight: "#30333D",
  borderDefault: "#3B3F49",
  borderHeavy: "#4C515B",
  brand: "#ECEEF2",
  brandHover: "#D5D9E0",
  brandFg: "#0B0C0F",
  brandAccentBg: "#2C3036",
  focal: "#818CF8",
  focalSoft: "#222639",
  focalText: "#B4BFFD",
  onFocal: "#FFFFFF",
  cta: "#5B5CE6",
  ctaPressed: "#6B6CF0",
  ctaFg: "#FFFFFF",
  controlFill: "#252933",
  controlActive: "#313743",
  controlEdge: "#454953",
  controlOff: "#67696F",
  statusSuccess: "#77C591",
  statusWarning: "#E4B558",
  statusError: "#F47171",
  statusInfo: "#6CA7EF",
  statusSuccessBg: "#14291F",
  statusWarningBg: "#2C2011",
  statusErrorBg: "#2C1112",
  statusInfoBg: "#122136",
  statusSuccessText: "#9CDEB4",
  statusWarningText: "#F4C87B",
  statusErrorText: "#FAA6A3",
  statusInfoText: "#A1C8F7",
  agentHues: ["#E87DB3", "#F0A44C", "#53C69F", "#AB85E0", "#ED765E", "#52B1E0"],
};

export const QUIET_TONES: Readonly<Record<QuietThemeId, QuietTones>> = {
  light,
  "warm-dark": warmDark,
  "pure-black": pureBlack,
  "liquid-glass": liquidGlass,
};

/** The quiet theme a preset shows as in a scheme, or `null` for an earlier accent preset (which keeps its own colours). */
export function quietThemeFor(presetId: string | undefined, scheme: "light" | "dark"): QuietThemeId | null {
  if (!presetId || !QUIET_PRESET_IDS.includes(presetId)) return null;
  if (scheme === "light") return "light";
  if (presetId === PURE_BLACK_PRESET) return "pure-black";
  if (presetId === LIQUID_GLASS_PRESET) return "liquid-glass";
  return "warm-dark";
}
