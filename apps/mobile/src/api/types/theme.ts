import type { Instant, Reply } from "./common";

/** Light, dark, or the phone's own. */
export type Appearance = "system" | "light" | "dark";

/** Interface spacing density. */
export type ThemeDensity = "compact" | "comfortable" | "spacious";

/** Corner rounding across cards, controls and inputs. */
export type ThemeRadius = "sharp" | "balanced" | "rounded";

/** Preferred UI font family. */
export type ThemeFont = "sans" | "geometric" | "editorial" | "mono";

/** Contrast level for derived borders and secondary text. */
export type ThemeContrastMode = "standard" | "high";

/** How messages are framed in chat. */
export type ThemeChatStyle = "open" | "bubbles";

/** Preset family grouping. */
export type ThemePresetGroup = "quiet" | "modern" | "classic";

/** One appearance's colours, every one "#RRGGBB" (the server documents what each is for). */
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

/** Your choice, as `GET /api/state` carries it too (`theme`): a newer `at` means another device changed it. */
export interface ThemeChoice {
  preset: string;
  appearance: Appearance;
  /** A custom accent in place of the preset's; null for the preset's own. */
  accent: string | null;
  /** The tint the ember's face is drawn in (`ember`, the brand's own, by default); a server before tints has none. */
  emberTint?: string;
  /** Interface spacing density (`compact`, `comfortable` or `spacious`). */
  density?: ThemeDensity;
  /** Corner rounding (`sharp`, `balanced` or `rounded`). */
  radius?: ThemeRadius;
  /** Preferred UI font (`sans`, `geometric`, `editorial` or `mono`). */
  font?: ThemeFont;
  /** Contrast level (`standard` or `high`). */
  contrast?: ThemeContrastMode;
  /** How chat messages are framed (`open` or `bubbles`). */
  chatStyle?: ThemeChatStyle;
  /** When it last changed; null: never set (the default). */
  at: Instant | null;
}

/** How the accent reads in one appearance (WCAG ratios, 1 to 21). */
export interface ThemeContrast {
  accentOnBackground: number;
  accentOnSurface: number;
  /** The text on an accent fill. */
  onAccent: number;
  /** The accent asked for was darkened (light) or lightened (dark) to read. */
  adjusted: boolean;
  /** The accent asked for, before that. */
  asked?: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  tagline?: string;
  group?: ThemePresetGroup | (string & {});
  light: ThemeTokens;
  dark: ThemeTokens;
}

/** A tint the ember's face can be drawn in; the app draws one it has no picture of as the default. */
export interface EmberTint {
  id: string;
  name: string;
}

/** GET /api/theme: the choice resolved, and every preset so a preset can be switched offline. */
export interface ThemePage {
  /** The presets' values: a cache is kept per version. */
  version: number;
  choice: ThemeChoice;
  tokens: { light: ThemeTokens; dark: ThemeTokens };
  contrast: { light: ThemeContrast; dark: ThemeContrast; aa: boolean };
  presets: ThemePreset[];
  names: (keyof ThemeTokens)[];
  /** The ember's tints, the default first; a server before tints lists none. */
  tints?: EmberTint[];
}

/** POST /api/theme: the fields given change, the rest stay. */
export interface ThemeChange {
  preset?: string;
  appearance?: Appearance;
  /** "#RRGGBB" or "#RGB"; null goes back to the preset's own. */
  accent?: string | null;
  /** One of the page's tints. */
  emberTint?: string;
  /** Interface spacing density. */
  density?: ThemeDensity;
  /** Corner rounding style. */
  radius?: ThemeRadius;
  /** Preferred UI font family. */
  font?: ThemeFont;
  /** Contrast level. */
  contrast?: ThemeContrastMode;
  /** Chat message framing style. */
  chatStyle?: ThemeChatStyle;
}

export type ThemeReply = Reply & ThemePage;
