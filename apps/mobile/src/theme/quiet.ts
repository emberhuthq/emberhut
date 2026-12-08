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
  /** The screen ground and the card ground (the first ladder step). */
  background: string;
  surface: string;
  /**
   * Three ink tiers: primary 7:1 and secondary 4.5:1 on every step; tertiary 4.5:1 on the ground and L1-L3,
   * 3:1 on L4 (the selected fill, which carries primary ink).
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
  surface: "#F6F7F8",
  text: "#111318",
  textSecondary: "#4E545F",
  textTertiary: "#636874",
  surfaceL1: "#F6F7F8",
  surfaceL2: "#FFFFFF",
  surfaceL3: "#ECEEF1",
  surfaceL4: "#E0E2E6",
  borderLight: "#E4E5E7",
  borderDefault: "#D7D8DA",
  borderHeavy: "#BCBDBF",
  brand: "#111318",
  brandHover: "#32363E",
  brandFg: "#FFFFFF",
  brandAccentBg: "#F1F1F1",
  controlFill: "#F5F5F5",
  controlActive: "#FFFFFF",
  controlEdge: "#C5C6C8",
  controlOff: "#7F848F",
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
  background: "#1E1E1C",
  surface: "#282725",
  text: "#F7F5F3",
  textSecondary: "#C2BEB7",
  textTertiary: "#A9A59E",
  surfaceL1: "#282725",
  surfaceL2: "#31302E",
  surfaceL3: "#3C3B39",
  surfaceL4: "#484744",
  borderLight: "#393836",
  borderDefault: "#444341",
  borderHeavy: "#575655",
  brand: "#EFECE7",
  brandHover: "#DDD9D0",
  brandFg: "#161513",
  brandAccentBg: "#383836",
  controlFill: "#31302E",
  controlActive: "#484744",
  controlEdge: "#4F4E4C",
  controlOff: "#757573",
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
  background: "#000000",
  surface: "#171717",
  text: "#FFFFFF",
  textSecondary: "#BDBDBD",
  textTertiary: "#949494",
  surfaceL1: "#171717",
  surfaceL2: "#212121",
  surfaceL3: "#2B2B2B",
  surfaceL4: "#383838",
  borderLight: "#2A2A2A",
  borderDefault: "#373737",
  borderHeavy: "#4F4F4F",
  brand: "#F5F5F5",
  brandHover: "#DBDBDB",
  brandFg: "#0F0F0F",
  brandAccentBg: "#1A1A1A",
  controlFill: "#212121",
  controlActive: "#383838",
  controlEdge: "#454545",
  controlOff: "#6A6A6A",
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
  background: "#0B0B0C",
  surface: "#151517",
  text: "#FAFAFA",
  textSecondary: "#C2C2C2",
  textTertiary: "#999999",
  surfaceL1: "#151517",
  surfaceL2: "#1D1D20",
  surfaceL3: "#27272A",
  surfaceL4: "#313135",
  borderLight: "#2A2A2B",
  borderDefault: "#3A3A3C",
  borderHeavy: "#525253",
  brand: "#F5F5F5",
  brandHover: "#DBDBDB",
  brandFg: "#0F0F0F",
  brandAccentBg: "#2C2C2D",
  controlFill: "#1D1D20",
  controlActive: "#313135",
  controlEdge: "#48484A",
  controlOff: "#69696A",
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
