import type { ThemePage, ThemePreset, ThemeTokens } from "./types.ts";

/** Paper light tokens matching `emberhut-core` theme resolution. */
export const paperLight: ThemeTokens = {
  accent: "#B83D0C",
  accentSoft: "#F6E6DD",
  onAccent: "#FFF8EF",
  background: "#F6F0E6",
  surface: "#FFFDF9",
  surfaceRaised: "#EFE6D8",
  border: "#DCD6CD",
  text: "#1D1712",
  muted: "#65574C",
  faint: "#6E6055",
  success: "#2B7248",
  warn: "#8A5800",
  danger: "#A51D2D",
  info: "#2B5F8E",
};

/** Paper dark tokens matching `emberhut-core` theme resolution. */
export const paperDark: ThemeTokens = {
  accent: "#FF9A5A",
  accentSoft: "#523725",
  onAccent: "#1D1206",
  background: "#15110E",
  surface: "#211B16",
  surfaceRaised: "#261F19",
  border: "#2C2723",
  text: "#F6EEE5",
  muted: "#BDAE9F",
  faint: "#A39486",
  success: "#7FD19B",
  warn: "#E8B04A",
  danger: "#FF8089",
  info: "#8DB8E0",
};

/** Graphite & blue preset matching `emberhut-core` theme resolution. */
export const bluePreset: ThemePreset = {
  id: "blue",
  name: "Blue",
  light: {
    accent: "#2563EB",
    accentSoft: "#E5ECFD",
    onAccent: "#FFFFFF",
    background: "#F5F6F8",
    surface: "#FFFFFF",
    surfaceRaised: "#ECEEF1",
    border: "#D9DCE1",
    text: "#14171C",
    muted: "#5B6270",
    faint: "#646B76",
    success: "#166534",
    warn: "#985A00",
    danger: "#B91C1C",
    info: "#0E7490",
  },
  dark: {
    accent: "#60A5FA",
    accentSoft: "#27384E",
    onAccent: "#0B0D10",
    background: "#0E1013",
    surface: "#17191D",
    surfaceRaised: "#202328",
    border: "#2C3036",
    text: "#E9EBEE",
    muted: "#9BA1AB",
    faint: "#8D939D",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    info: "#22D3EE",
  },
};

export const builtInPresets: readonly ThemePreset[] = [{ id: "paper", name: "Paper", light: paperLight, dark: paperDark }, bluePreset];

/** Default offline theme matching `GET /api/theme` before any server response. */
export const builtInTheme: ThemePage = {
  version: 1,
  choice: {
    preset: "paper",
    appearance: "system",
    accent: null,
    emberTint: "ember",
    at: null,
  },
  tokens: { light: paperLight, dark: paperDark },
  contrast: {
    light: { accentOnBackground: 4.99, accentOnSurface: 5.57, onAccent: 5.36, adjusted: false },
    dark: { accentOnBackground: 8.96, accentOnSurface: 8.12, onAccent: 8.78, adjusted: false },
    aa: true,
  },
  presets: [...builtInPresets],
  names: Object.keys(paperLight) as (keyof ThemeTokens)[],
  tints: [
    { id: "ember", name: "Ember" },
    { id: "amber", name: "Amber" },
    { id: "coral", name: "Coral" },
    { id: "blue", name: "Blue flame" },
  ],
};

/** Categorical goal ring/dot colors by goal rank (1..7). */
export const GOAL_COLORS = {
  light: ["#B45A00", "#21803A", "#8E3FBF", "#1F72A8", "#C8203F", "#8A6A00", "#00837C"],
  dark: ["#FF9F0A", "#30D158", "#BF5AF2", "#64D2FF", "#FF375F", "#FFD60A", "#63E6E2"],
} as const;
