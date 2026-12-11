import { View } from "react-native";
import { useTheme, type Palette } from "@/theme";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

/** `running`: a run going on a task with plans, in the plans' running colour beside their spinner. */
export type ChipTone = "needsYou" | "working" | "running" | "done" | "warning" | "danger" | "muted";

export interface ChipProps {
  label: string;
  tone?: ChipTone;
  /** Filled with its tone; otherwise a soft tint. */
  strong?: boolean;
  icon?: IconName;
  accessibilityLabel?: string;
}

const toneColor: Record<ChipTone, keyof Palette> = {
  needsYou: "needsYou",
  working: "working",
  running: "running",
  done: "done",
  warning: "warning",
  danger: "danger",
  muted: "textSecondary",
};

/** A status shown as `dot + word`: the dot carries the colour, the word stays readable ink. */
const dotColor: Record<ChipTone, keyof Palette> = {
  needsYou: "statusWarning",
  working: "statusInfo",
  running: "statusWarning",
  done: "statusSuccess",
  warning: "statusWarning",
  danger: "statusError",
  muted: "textTertiary",
};

/** A small label in a pill (h28 on touch, r-full): a state, a deadline, OpenSecond's pick. */
export function Chip({ label, tone = "muted", strong = false, icon, accessibilityLabel }: ChipProps) {
  const { colors, radius, spacing } = useTheme();
  const color = colors[toneColor[tone]];
  // Filled: the accent's own text colour on the accent, the status one on the others.
  const text = strong ? (tone === "needsYou" ? colors.onAccent : colors.onStatus) : colors.textSecondary;
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: spacing.xs + 2,
        minHeight: 24,
        paddingHorizontal: spacing.sm + 2,
        borderRadius: radius.pill,
        backgroundColor: strong ? color : colors.controlFill,
      }}
    >
      {!strong && !icon && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors[dotColor[tone]] }} />}
      {icon && <Icon name={icon} size={12} color={strong ? text : colors[dotColor[tone]]} />}
      <Text variant="caption" weight="600" style={{ color: text }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
