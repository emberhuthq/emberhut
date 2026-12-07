/** Light, dark, or following the operating system appearance. */
export type Appearance = "system" | "light" | "dark";

/** Interface spacing density. */
export type Density = "compact" | "comfortable" | "spacious";

/** Corner rounding across cards, controls, and inputs. */
export type Radius = "sharp" | "balanced" | "rounded";

/** Preferred UI font family. */
export type FontFamily = "sans" | "geometric" | "editorial" | "mono";

/** Contrast level for derived borders and secondary text. */
export type ContrastMode = "standard" | "high";

/** How messages are framed in chat. */
export type ChatStyle = "open" | "bubbles";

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
  density?: Density;
  radius?: Radius;
  font?: FontFamily;
  contrast?: ContrastMode;
  chatStyle?: ChatStyle;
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
  tagline?: string;
  group?: "quiet" | "modern" | "classic" | (string & {});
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
  density?: Density;
  radius?: Radius;
  font?: FontFamily;
  contrast?: ContrastMode;
  chatStyle?: ChatStyle;
  preview?: boolean;
}
