import type {
  ThemeChatStyle,
  ThemeChoice,
  ThemeContrastMode,
  ThemeDensity,
  ThemeFont,
  ThemePage,
  ThemePreset,
  ThemeRadius,
  ThemeTokens,
} from "@/api";

// The Monochrome preset as the server resolves it (version 3), the server's default (Light and Warm Dark), with
// Pure Black and Liquid Glass beside it and the earlier accent presets after them. What the app shows before
// Emberhut has ever answered, so the first launch and offline theme switches match server theme v3 verbatim.

export const THEME_VERSION = 3;
export const DEFAULT_PRESET = "monochrome";
export const DEFAULT_TINT = "ember";

export interface ResolvedThemeOptions {
  density: ThemeDensity;
  radius: ThemeRadius;
  font: ThemeFont;
  contrast: ThemeContrastMode;
  chatStyle: ThemeChatStyle;
}

export const DEFAULT_APPEARANCE_OPTIONS: ResolvedThemeOptions = {
  density: "comfortable",
  radius: "balanced",
  font: "sans",
  contrast: "standard",
  chatStyle: "open",
};

const DENSITIES = new Set<ThemeDensity>(["compact", "comfortable", "spacious"]);
const RADII = new Set<ThemeRadius>(["sharp", "balanced", "rounded"]);
const FONTS = new Set<ThemeFont>(["sans", "geometric", "editorial", "mono"]);
const CONTRAST_MODES = new Set<ThemeContrastMode>(["standard", "high"]);
const CHAT_STYLES = new Set<ThemeChatStyle>(["open", "bubbles"]);

function pickOption<T extends string>(value: unknown, valid: ReadonlySet<T>, fallback: T): T {
  return typeof value === "string" && valid.has(value as T) ? (value as T) : fallback;
}

/** Resolves all five synced appearance options with safe defaults for v1 servers or omitted fields. */
export function resolveThemeOptions(choice?: Partial<ThemeChoice> | null): ResolvedThemeOptions {
  return {
    density: pickOption(choice?.density, DENSITIES, DEFAULT_APPEARANCE_OPTIONS.density),
    radius: pickOption(choice?.radius, RADII, DEFAULT_APPEARANCE_OPTIONS.radius),
    font: pickOption(choice?.font, FONTS, DEFAULT_APPEARANCE_OPTIONS.font),
    contrast: pickOption(choice?.contrast, CONTRAST_MODES, DEFAULT_APPEARANCE_OPTIONS.contrast),
    chatStyle: pickOption(choice?.chatStyle, CHAT_STYLES, DEFAULT_APPEARANCE_OPTIONS.chatStyle),
  };
}

/** True when a theme page has the current shape: v2 or newer (v3 only adds presets, so a v2 server still reads). */
export function isCurrentThemePage(page: ThemePage | null | undefined): boolean {
  return Boolean(page && page.version >= 2);
}

/** Fills any omitted v2 appearance options on a server theme page with defaults. */
export function normalizeThemePage(page: ThemePage): ThemePage {
  const options = resolveThemeOptions(page.choice);
  return {
    ...page,
    choice: {
      ...page.choice,
      emberTint: page.choice.emberTint ?? DEFAULT_TINT,
      ...options,
    },
  };
}

interface ClassicNeutrals {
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
  blue: string;
  cyan: string;
  onAccent: string;
}

const CLASSIC_LIGHT: ClassicNeutrals = {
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
  blue: "#1D4ED8",
  cyan: "#0E7490",
  onAccent: "#FFFFFF",
};

const CLASSIC_DARK: ClassicNeutrals = {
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
  blue: "#60A5FA",
  cyan: "#22D3EE",
  onAccent: "#0B0D10",
};

function classicTokens(neutrals: ClassicNeutrals, accent: string, accentSoft: string, blueInfo = true): ThemeTokens {
  return {
    accent,
    accentSoft,
    onAccent: neutrals.onAccent,
    background: neutrals.background,
    surface: neutrals.surface,
    surfaceRaised: neutrals.surfaceRaised,
    border: neutrals.border,
    text: neutrals.text,
    muted: neutrals.muted,
    faint: neutrals.faint,
    success: neutrals.success,
    warn: neutrals.warn,
    danger: neutrals.danger,
    info: blueInfo ? neutrals.blue : neutrals.cyan,
  };
}

function classicPreset(
  id: string,
  name: string,
  tagline: string,
  light: [accent: string, accentSoft: string],
  dark: [accent: string, accentSoft: string],
  blueInfo = true,
): ThemePreset {
  return {
    id,
    name,
    tagline,
    group: "classic",
    light: classicTokens(CLASSIC_LIGHT, light[0], light[1], blueInfo),
    dark: classicTokens(CLASSIC_DARK, dark[0], dark[1], blueInfo),
  };
}

const monochromeLight: ThemeTokens = {
  accent: "#0A0A0A",
  accentSoft: "#E2E2E2",
  onAccent: "#FFFFFF",
  background: "#FFFFFF",
  surface: "#FFFFFF",
  surfaceRaised: "#F2F2F2",
  border: "#E8E8E8",
  text: "#0A0A0A",
  muted: "#525252",
  faint: "#6B6B6B",
  success: "#157E3C",
  warn: "#A35200",
  danger: "#C81E1A",
  info: "#1655A2",
};

const monochromeDark: ThemeTokens = {
  accent: "#D6D2C7",
  accentSoft: "#4E4D49",
  onAccent: "#1B1B18",
  background: "#1D1D1B",
  surface: "#272725",
  surfaceRaised: "#32322F",
  border: "#343432",
  text: "#F4F3F0",
  muted: "#CFCFCC",
  faint: "#B6B5B3",
  success: "#7FB88A",
  warn: "#E0B45C",
  danger: "#F87272",
  info: "#69A6E8",
};

const pureBlackDark: ThemeTokens = {
  accent: "#F5F5F5",
  accentSoft: "#484848",
  onAccent: "#0F0F0F",
  background: "#000000",
  surface: "#171717",
  surfaceRaised: "#212121",
  border: "#292929",
  text: "#FFFFFF",
  muted: "#CCCCCC",
  faint: "#B0B0B0",
  success: "#77B692",
  warn: "#D1A661",
  danger: "#D47D7D",
  info: "#69A6E8",
};

const liquidGlassDark: ThemeTokens = {
  accent: "#F5F5F5",
  accentSoft: "#474749",
  onAccent: "#0F0F0F",
  background: "#0C0C0D",
  surface: "#161618",
  surfaceRaised: "#1D1D20",
  border: "#29292A",
  text: "#F7F7F7",
  muted: "#CFCFD0",
  faint: "#B3B3B3",
  success: "#77B692",
  warn: "#D1A661",
  danger: "#D47D7D",
  info: "#69A6E8",
};

const quietPresets: ThemePreset[] = [
  {
    id: "monochrome",
    name: "Monochrome",
    tagline: "Quiet ink on white & warm charcoal",
    group: "quiet",
    light: monochromeLight,
    dark: monochromeDark,
  },
  {
    id: "pure-black",
    name: "Pure Black",
    tagline: "True black with soft white ink",
    group: "quiet",
    light: monochromeLight,
    dark: pureBlackDark,
  },
  {
    id: "liquid-glass",
    name: "Liquid Glass",
    tagline: "Translucent panes over a quiet field",
    group: "quiet",
    light: monochromeLight,
    dark: liquidGlassDark,
  },
];

const linearLight: ThemeTokens = {
  accent: "#4F46E5",
  accentSoft: "#EAE9FC",
  onAccent: "#FFFFFF",
  background: "#F9FAFB",
  surface: "#FFFFFF",
  surfaceRaised: "#F3F4F6",
  border: "#E5E7EB",
  text: "#111318",
  muted: "#525866",
  faint: "#616877",
  success: "#166534",
  warn: "#925400",
  danger: "#B91C1C",
  info: "#1D4ED8",
};

const linearDark: ThemeTokens = {
  accent: "#818CF8",
  accentSoft: "#2A2D47",
  onAccent: "#0B0C0E",
  background: "#0B0C0E",
  surface: "#111215",
  surfaceRaised: "#181A1F",
  border: "#23262E",
  text: "#F2F3F5",
  muted: "#9BA1AE",
  faint: "#858C9B",
  success: "#4ADE80",
  warn: "#FACC15",
  danger: "#F87171",
  info: "#60A5FA",
};

const linear: ThemePreset = {
  id: "linear",
  name: "Linear",
  tagline: "Crisp obsidian & indigo",
  group: "modern",
  light: linearLight,
  dark: linearDark,
};

const raycast: ThemePreset = {
  id: "raycast",
  name: "Raycast",
  tagline: "Deep carbon & crimson",
  group: "modern",
  light: {
    accent: "#DC2626",
    accentSoft: "#FBE5E5",
    onAccent: "#FFFFFF",
    background: "#FAFAFC",
    surface: "#FFFFFF",
    surfaceRaised: "#F1F1F5",
    border: "#E2E2E9",
    text: "#121216",
    muted: "#52525E",
    faint: "#61616F",
    success: "#166534",
    warn: "#925400",
    danger: "#9F1239",
    info: "#1D4ED8",
  },
  dark: {
    accent: "#FF6B6B",
    accentSoft: "#48272B",
    onAccent: "#0D0D10",
    background: "#0D0D10",
    surface: "#141419",
    surfaceRaised: "#1C1C24",
    border: "#2A2A35",
    text: "#F3F3F6",
    muted: "#A1A1B0",
    faint: "#88889A",
    success: "#4ADE80",
    warn: "#FBBF24",
    danger: "#FB7185",
    info: "#60A5FA",
  },
};

const arc: ThemePreset = {
  id: "arc",
  name: "Arc",
  tagline: "Midnight navy & cobalt",
  group: "modern",
  light: {
    accent: "#2563EB",
    accentSoft: "#E5ECFD",
    onAccent: "#FFFFFF",
    background: "#F5F8FC",
    surface: "#FFFFFF",
    surfaceRaised: "#EBF1F9",
    border: "#D8E2F0",
    text: "#0F172A",
    muted: "#475569",
    faint: "#5C6B80",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    info: "#0E7490",
  },
  dark: {
    accent: "#60A5FA",
    accentSoft: "#223655",
    onAccent: "#0B0F1A",
    background: "#0B0F1A",
    surface: "#111726",
    surfaceRaised: "#192136",
    border: "#26324D",
    text: "#EDF2FA",
    muted: "#9AA8C2",
    faint: "#8796B2",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    info: "#22D3EE",
  },
};

const obsidian: ThemePreset = {
  id: "obsidian",
  name: "Obsidian",
  tagline: "True OLED black & silver",
  group: "modern",
  light: {
    accent: "#232634",
    accentSoft: "#DEDFE2",
    onAccent: "#FFFFFF",
    background: "#FFFFFF",
    surface: "#F7F8FA",
    surfaceRaised: "#ECEEF2",
    border: "#D8DCE3",
    text: "#0A0B0E",
    muted: "#4B505C",
    faint: "#5E6472",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    info: "#1D4ED8",
  },
  dark: {
    accent: "#DCE0F0",
    accentSoft: "#383A40",
    onAccent: "#000000",
    background: "#000000",
    surface: "#0A0B0E",
    surfaceRaised: "#14161B",
    border: "#242730",
    text: "#FFFFFF",
    muted: "#A1A7B5",
    faint: "#848B9B",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    info: "#60A5FA",
  },
};

const nord: ThemePreset = {
  id: "nord",
  name: "Nord",
  tagline: "Arctic slate & frost",
  group: "modern",
  light: {
    accent: "#0369A1",
    accentSoft: "#E1EDF4",
    onAccent: "#FFFFFF",
    background: "#F4F7FA",
    surface: "#FFFFFF",
    surfaceRaised: "#E8EEF4",
    border: "#D5DFE9",
    text: "#1A212C",
    muted: "#4C586A",
    faint: "#5C687B",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    info: "#0E7490",
  },
  dark: {
    accent: "#38BDF8",
    accentSoft: "#22445A",
    onAccent: "#151A22",
    background: "#151A22",
    surface: "#1C222D",
    surfaceRaised: "#242C3A",
    border: "#333E52",
    text: "#ECEFF4",
    muted: "#A7B4C9",
    faint: "#91A0B8",
    success: "#7FD89A",
    warn: "#F2C96B",
    danger: "#F87B87",
    info: "#67E8F9",
  },
};

const emerald: ThemePreset = {
  id: "emerald",
  name: "Emerald",
  tagline: "Forest charcoal & emerald",
  group: "modern",
  light: {
    accent: "#047857",
    accentSoft: "#E1EFEB",
    onAccent: "#FFFFFF",
    background: "#F4FAF7",
    surface: "#FFFFFF",
    surfaceRaised: "#E8F3EE",
    border: "#D2E4DC",
    text: "#0F1F1A",
    muted: "#425C53",
    faint: "#546D64",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    info: "#1D4ED8",
  },
  dark: {
    accent: "#34D399",
    accentSoft: "#184334",
    onAccent: "#0A110F",
    background: "#0A110F",
    surface: "#101A17",
    surfaceRaised: "#172420",
    border: "#253832",
    text: "#ECF5F1",
    muted: "#98B3A9",
    faint: "#829D93",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    info: "#60A5FA",
  },
};

const paper: ThemePreset = {
  id: "paper",
  name: "Paper",
  tagline: "Warm kraft & ember",
  group: "classic",
  light: {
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
  },
  dark: {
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
  },
};

export const builtInPresets: ThemePreset[] = [
  ...quietPresets,
  linear,
  raycast,
  arc,
  obsidian,
  nord,
  emerald,
  paper,
  classicPreset("graphite", "Graphite", "Neutral slate & monochrome", ["#374151", "#E7E8EA"], ["#D1D5DB", "#404247"]),
  classicPreset("blue", "Blue", "Classic slate & blue", ["#2563EB", "#E5ECFD"], ["#60A5FA", "#27384E"], false),
  classicPreset("teal", "Teal", "Classic slate & teal", ["#0F766E", "#E2EFEE"], ["#2DD4BF", "#1C4241"]),
  classicPreset("green", "Green", "Classic slate & green", ["#15803D", "#E3F0E8"], ["#4ADE80", "#224433"]),
  classicPreset("orange", "Orange", "Classic slate & orange", ["#C2410C", "#F8E8E2"], ["#FB923C", "#493424"]),
  classicPreset("rose", "Rose", "Classic slate & rose", ["#BE185D", "#F7E3EC"], ["#FB7EA8", "#492F3C"]),
  classicPreset("purple", "Purple", "Classic slate & purple", ["#7C3AED", "#EFE7FD"], ["#A78BFA", "#37324E"]),
];

export const builtInTheme: ThemePage = {
  version: THEME_VERSION,
  choice: {
    preset: DEFAULT_PRESET,
    appearance: "system",
    accent: null,
    emberTint: DEFAULT_TINT,
    ...DEFAULT_APPEARANCE_OPTIONS,
    at: null,
  },
  tokens: { light: monochromeLight, dark: monochromeDark },
  contrast: {
    light: { accentOnBackground: 19.79, accentOnSurface: 19.79, onAccent: 19.79, adjusted: false, asked: "#0A0A0A" },
    dark: { accentOnBackground: 11.17, accentOnSurface: 9.9, onAccent: 11.42, adjusted: false, asked: "#D6D2C7" },
    aa: true,
  },
  presets: builtInPresets,
  names: Object.keys(monochromeLight) as (keyof ThemeTokens)[],
  tints: [
    { id: "ember", name: "Ember" },
    { id: "amber", name: "Amber" },
    { id: "coral", name: "Coral" },
    { id: "blue", name: "Blue flame" },
  ],
};
