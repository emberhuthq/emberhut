import * as Haptics from "expo-haptics";
import { Pressable } from "react-native";
import type { TargetBadge } from "@/api";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { targetChip } from "./target";

/**
 * Where the room's turns run (`Server`, or `hut · folder`): a pin when the room chose it, a warning look when the
 * pinned hut is offline or turns wait on it. Tapping opens `TargetSheet`. Nothing from a server on older code.
 */
export function TargetChip({
  badge,
  onPress,
  maxFontSizeMultiplier,
}: {
  badge: TargetBadge | null | undefined;
  onPress: () => void;
  maxFontSizeMultiplier?: number;
}) {
  const { colors, radius, spacing } = useTheme();
  const look = targetChip(badge);
  if (!look) return null;
  const color = look.tone === "warning" ? colors.warning : look.tone === "own" ? colors.accent : colors.textSecondary;
  return (
    <Pressable
      onPress={() => {
        inBackground(Haptics.selectionAsync(), "TargetChip: selectionAsync");
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={look.accessibilityLabel}
      accessibilityHint="Picks where this room runs turns"
      hitSlop={6}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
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
