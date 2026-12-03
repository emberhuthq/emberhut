/** Light, dark, or following the operating system appearance. */
export type Appearance = "system" | "light" | "dark";

/** Ember face palette identifier. */
export type EmberTintId = "ember" | "amber" | "coral" | "blue" | (string & {});

/** Semantic color tokens for one appearance, matching `GET /api/theme`. */
export interface ThemeTokens {
  accent: string;
  accentSoft: string;
  onAccent: string;
  background: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  text: string;
  muted: string;
  faint: string;
  success: string;
  warn: string;
  danger: string;
  info: string;
}

/** User theme choice carried in `/api/state` and `/api/theme`. */
export interface ThemeChoice {
  preset: string;
  appearance: Appearance;
  accent: string | null;
  emberTint?: EmberTintId;
  at: string | null;
}

/** WCAG contrast telemetry reported by the server for an appearance. */
export interface ThemeContrast {
  accentOnBackground: number;
  accentOnSurface: number;
  onAccent: number;
  adjusted: boolean;
  asked?: string;
}

/** A named built-in or server-provided color preset. */
export interface ThemePreset {
  id: string;
  name: string;
  light: ThemeTokens;
  dark: ThemeTokens;
}

/** Named ember tint option returned by `/api/theme`. */
export interface EmberTint {
  id: EmberTintId;
  name: string;
}

/** Complete `GET /api/theme` payload. */
export interface ThemePage {
  version: number;
  choice: ThemeChoice;
  tokens: { light: ThemeTokens; dark: ThemeTokens };
  contrast: { light: ThemeContrast; dark: ThemeContrast; aa: boolean };
  presets: ThemePreset[];
  names: (keyof ThemeTokens)[];
  tints?: EmberTint[];
}

/** Partial theme update payload for `POST /api/theme`. */
export interface ThemeChange {
  preset?: string;
  appearance?: Appearance;
  accent?: string | null;
  emberTint?: EmberTintId;
  preview?: boolean;
}
