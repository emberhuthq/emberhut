/**
 * The quiet monochrome themes on phones: Light, Warm Dark, Pure Black and Liquid Glass, the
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
  surfaceL1: "#FFFFFF",
  surfaceL2: "#FFFFFF",
  surfaceL3: "#F5F5F5",
  surfaceL4: "#EDEDED",
  borderLight: "#F0F0F0",
  borderDefault: "#E8E8E8",
  borderHeavy: "#BFBFBF",
  brand: "#0A0A0A",
  brandHover: "#383838",
  brandFg: "#FFFFFF",
  brandAccentBg: "#F2F2F2",
  controlFill: "#F5F5F5",
  controlActive: "#FFFFFF",
  controlEdge: "#BFBFBF",
  controlOff: "#888888",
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
  surfaceL1: "#272725",
  surfaceL2: "#32322F",
  surfaceL3: "#3F3F3B",
  surfaceL4: "#4C4C48",
  borderLight: "#323230",
  borderDefault: "#3A3A39",
  borderHeavy: "#4A4A48",
  brand: "#D6D2C7",
  brandHover: "#C2BCAE",
  brandFg: "#1B1B18",
  brandAccentBg: "#373735",
  controlFill: "#32322F",
  controlActive: "#4C4C48",
  controlEdge: "#4A4A48",
  controlOff: "#6E6E6D",
  statusSuccess: "#7FB88A",
  statusWarning: "#E0B45C",
  statusError: "#F87272",
  statusInfo: "#69A6E8",
  statusSuccessBg: "#153220",
  statusWarningBg: "#362412",
  statusErrorBg: "#391413",
  statusInfoBg: "#14273D",
  statusSuccessText: "#90D5A9",
  statusWarningText: "#F0BD75",
  statusErrorText: "#F28E8C",
  statusInfoText: "#91BDF3",
  agentHues: ["#E87DB3", "#F0A44C", "#53C69F", "#AB85E0", "#ED765E", "#52B1E0"],
};

const pureBlack: QuietTones = {
  surfaceL1: "#171717",
  surfaceL2: "#212121",
  surfaceL3: "#2B2B2B",
  surfaceL4: "#333333",
  borderLight: "#232323",
  borderDefault: "#2C2C2C",
  borderHeavy: "#3C3C3C",
  brand: "#F5F5F5",
  brandHover: "#DBDBDB",
  brandFg: "#0F0F0F",
  brandAccentBg: "#1A1A1A",
  controlFill: "#212121",
  controlActive: "#333333",
  controlEdge: "#3C3C3C",
  controlOff: "#5C5C5C",
  statusSuccess: "#77B692",
  statusWarning: "#D1A661",
  statusError: "#D47D7D",
  statusInfo: "#69A6E8",
  statusSuccessBg: "#13251B",
  statusWarningBg: "#2A1F0E",
  statusErrorBg: "#2C1111",
  statusInfoBg: "#14273D",
  statusSuccessText: "#82C49F",
  statusWarningText: "#D8B06E",
  statusErrorText: "#DD8888",
  statusInfoText: "#91BDF3",
  agentHues: ["#E87DB3", "#F0A44C", "#53C69F", "#AB85E0", "#ED765E", "#52B1E0"],
};

const liquidGlass: QuietTones = {
  surfaceL1: "#161618",
  surfaceL2: "#1D1D20",
  surfaceL3: "#27272A",
  surfaceL4: "#313135",
  borderLight: "#222224",
  borderDefault: "#2B2B2D",
  borderHeavy: "#3B3B3D",
  brand: "#F5F5F5",
  brandHover: "#DBDBDB",
  brandFg: "#0F0F0F",
  brandAccentBg: "#2D2D2E",
  controlFill: "#1D1D20",
  controlActive: "#313135",
  controlEdge: "#3B3B3D",
  controlOff: "#636364",
  statusSuccess: "#77B692",
  statusWarning: "#D1A661",
  statusError: "#D47D7D",
  statusInfo: "#69A6E8",
  statusSuccessBg: "#13251B",
  statusWarningBg: "#2A1F0E",
  statusErrorBg: "#2C1111",
  statusInfoBg: "#14273D",
  statusSuccessText: "#82C49F",
  statusWarningText: "#D8B06E",
  statusErrorText: "#DD8888",
  statusInfoText: "#91BDF3",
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
