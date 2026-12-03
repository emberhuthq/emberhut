import { Pressable, View } from "react-native";
import { useTheme } from "@/theme";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

export interface PickChipProps {
  label: string;
  /** Beside the label, quieter: how many it keeps. */
  count?: number;
  /** A word before the label, quieter ("State"). */
  name?: string;
  /** Picked: filled with the accent, a check before the label (`check`), or just filled. */
  selected?: boolean;
  check?: boolean;
  /** Nothing to pick here (a count of 0): greyed. It still takes a tap while picked, to be taken off. */
  dim?: boolean;
  icon?: IconName;
  /** An × that takes it off. */
  onRemove?: () => void;
  onPress?: () => void;
  onLongPress?: () => void;
  /** Outlined, not filled: an action ("+ Filter") rather than a value. */
  outlined?: boolean;
  accessibilityLabel: string;
  accessibilityHint?: string;
}

/** A chip you tap: a view in the strip, a filter's value, a pill with its ×. In the app's colors, light and dark. */
export function PickChip({
  label,
  count,
  name,
  selected = false,
  check = false,
  dim = false,
  icon,
  onRemove,
  onPress,
  onLongPress,
  outlined = false,
  accessibilityLabel,
  accessibilityHint,
}: PickChipProps) {
  const { colors, radius, spacing } = useTheme();
  const fg = selected ? colors.onAccent : dim ? colors.textTertiary : colors.text;
  const quiet = selected ? colors.onAccent : colors.textSecondary;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderRadius: radius.pill,
        backgroundColor: selected ? colors.accent : outlined ? "transparent" : colors.surface,
        borderWidth: 1,
        borderColor: selected ? colors.accent : outlined ? colors.textTertiary : colors.border,
        opacity: dim && !selected ? 0.55 : 1,
      }}
    >
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        disabled={!onPress && !onLongPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ selected, disabled: dim && !selected }}
        hitSlop={{ top: 6, bottom: 6 }}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: spacing.xs,
          paddingLeft: spacing.md,
          paddingRight: onRemove ? spacing.xs : spacing.md,
          minHeight: 34,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        {check && selected ? <Icon name="checkmark" size={14} color={fg} /> : null}
        {icon ? <Icon name={icon} size={14} color={selected ? fg : colors.textSecondary} weight={selected ? "fill" : "regular"} /> : null}
        {name ? (
          <Text variant="footnote" style={{ color: quiet }} numberOfLines={1}>
            {name}
          </Text>
        ) : null}
        <Text variant="footnote" weight={selected || name ? "600" : "500"} style={{ color: fg, flexShrink: 1 }} numberOfLines={1}>
          {label}
        </Text>
        {count !== undefined ? (
          <Text variant="footnote" style={{ color: quiet }}>
            {count}
          </Text>
        ) : null}
      </Pressable>
      {onRemove ? (
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel={`Take off ${name ? `${name} ` : ""}${label}`}
          hitSlop={8}
          style={{ paddingLeft: spacing.xs, paddingRight: spacing.sm, minHeight: 34, justifyContent: "center" }}
        >
          <Icon name="close" size={14} color={quiet} />
        </Pressable>
      ) : null}
    </View>
  );
}
