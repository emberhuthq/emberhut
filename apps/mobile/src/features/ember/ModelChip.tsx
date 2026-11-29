import * as Haptics from "expo-haptics";
import { Pressable } from "react-native";
import type { ModelBadge } from "@/api";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { modelChip } from "./model";

/**
 * The model thinking in the room, small, in the room's header: a pin when the room chose it, a warning look when it
 * can't answer now. A tap picks the room's model (ModelSheet). Nothing from a server on older code.
 */
export function ModelChip({
  badge,
  onPress,
  maxFontSizeMultiplier,
}: {
  badge: ModelBadge | null | undefined;
  onPress: () => void;
  maxFontSizeMultiplier?: number;
}) {
  const { colors, radius, spacing } = useTheme();
  const look = modelChip(badge);
  if (!look) return null;
  const color = look.tone === "warning" ? colors.warning : look.tone === "own" ? colors.accent : colors.textSecondary;
  return (
    <Pressable
      onPress={() => {
        inBackground(Haptics.selectionAsync(), "ModelChip: selectionAsync");
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={look.accessibilityLabel}
      accessibilityHint="Picks the model for this room"
      hitSlop={6}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        // Whole beside the status, which gives way first (ending in "…"); a very long name is cut at this width instead.
        flexShrink: 0,
        maxWidth: 160,
        gap: 3,
        paddingHorizontal: spacing.xs + 2,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: `${color}55`,
        backgroundColor: look.tone === "muted" ? "transparent" : `${color}1F`,
        opacity: pressed ? 0.5 : 1,
      })}
    >
      {look.icon ? <Icon name={look.icon} size={10} color={color} /> : null}
      <Text variant="caption" weight="600" numberOfLines={1} maxFontSizeMultiplier={maxFontSizeMultiplier} style={{ color, flexShrink: 1 }}>
        {look.label}
      </Text>
    </Pressable>
  );
}
