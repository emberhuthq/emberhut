import { ActivityGlyph } from "@/ui";

export { resolveEmberPalette } from "./emberPalette";

/**
 * Living Ember Mark: delegates to the design-system kinetic starburst `ActivityGlyph`
 * so chat surfaces share one smooth 60fps UI-thread implementation.
 */
export function Spark({ color, fallbackAccent, size = 18 }: { color?: string | null; fallbackAccent?: string; size?: number }) {
  return <ActivityGlyph size={size} tint={color} accentColor={fallbackAccent} />;
}
