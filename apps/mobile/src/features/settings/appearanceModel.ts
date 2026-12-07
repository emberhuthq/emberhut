import type {
  Appearance,
  ThemeChatStyle,
  ThemeContrastMode,
  ThemeDensity,
  ThemeFont,
  ThemePage,
  ThemePresetGroup,
  ThemeRadius,
  ThemeTokens,
} from "@/api";
import { builtInPresets, DEFAULT_PRESET } from "@/theme/builtIn";
import type { IconName } from "@/ui";

export interface PresetCardModel {
  id: string;
  name: string;
  tagline: string;
  group: ThemePresetGroup;
  isDefault: boolean;
  selected: boolean;
  light: ThemeTokens;
  dark: ThemeTokens;
}

const QUIET_FALLBACK_IDS = new Set(["monochrome", "pure-black", "liquid-glass"]);
const MODERN_FALLBACK_IDS = new Set(["linear", "raycast", "arc", "obsidian", "nord", "emerald"]);
const BUILT_IN_BY_ID = new Map(builtInPresets.map((preset) => [preset.id, preset]));

/**
 * Groups presets from the server or built-in fallback into Quiet (the monochrome themes), Modern and Classic cards,
 * preserving server order.
 */
export function groupPresets(page: ThemePage): { quiet: PresetCardModel[]; modern: PresetCardModel[]; classic: PresetCardModel[] } {
  const custom = page.choice.accent !== null;
  const quiet: PresetCardModel[] = [];
  const modern: PresetCardModel[] = [];
  const classic: PresetCardModel[] = [];

  for (const preset of page.presets) {
    const fallback = BUILT_IN_BY_ID.get(preset.id);
    const group: ThemePresetGroup =
      preset.group === "quiet" || preset.group === "modern" || preset.group === "classic"
        ? (preset.group as ThemePresetGroup)
        : QUIET_FALLBACK_IDS.has(preset.id)
          ? "quiet"
          : MODERN_FALLBACK_IDS.has(preset.id)
            ? "modern"
            : "classic";
    const card: PresetCardModel = {
      id: preset.id,
      name: preset.name,
      tagline: preset.tagline ?? fallback?.tagline ?? "",
      group,
      isDefault: preset.id === DEFAULT_PRESET,
      selected: !custom && page.choice.preset === preset.id,
      light: preset.light,
      dark: preset.dark,
    };
    if (group === "quiet") {
      quiet.push(card);
    } else if (group === "modern") {
      modern.push(card);
    } else {
      classic.push(card);
    }
  }

  return { quiet, modern, classic };
}

export const APPEARANCE_OPTIONS: readonly { value: Appearance; label: string; icon: IconName }[] = [
  { value: "system", label: "System", icon: "phone-portrait-outline" },
  { value: "light", label: "Light", icon: "sunny-outline" },
  { value: "dark", label: "Dark", icon: "moon-outline" },
];

export const DENSITY_OPTIONS: readonly { value: ThemeDensity; label: string }[] = [
  { value: "compact", label: "Compact" },
  { value: "comfortable", label: "Comfortable" },
  { value: "spacious", label: "Spacious" },
];

export const RADIUS_OPTIONS: readonly { value: ThemeRadius; label: string }[] = [
  { value: "sharp", label: "Sharp" },
  { value: "balanced", label: "Balanced" },
  { value: "rounded", label: "Rounded" },
];

export const FONT_OPTIONS: readonly { value: ThemeFont; label: string; sample: string }[] = [
  { value: "sans", label: "Sans", sample: "Aa" },
  { value: "geometric", label: "Geometric", sample: "Aa" },
  { value: "editorial", label: "Editorial", sample: "Aa" },
  { value: "mono", label: "Mono", sample: "Aa" },
];

export const CONTRAST_OPTIONS: readonly { value: ThemeContrastMode; label: string }[] = [
  { value: "standard", label: "Standard" },
  { value: "high", label: "High" },
];

export const CHAT_STYLE_OPTIONS: readonly { value: ThemeChatStyle; label: string; subtitle: string }[] = [
  { value: "open", label: "Open", subtitle: "Editorial stream" },
  { value: "bubbles", label: "Bubbles", subtitle: "Framed cards" },
];
