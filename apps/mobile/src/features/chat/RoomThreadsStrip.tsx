import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { LiveDot } from "@/features/sessions/StatusMark";
import { minTap, useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { roomThreadsLine, type RoomThread } from "./roomThreads";

/** How many threads the open strip lists, running ones first. */
export const STRIP_ROWS = 4;

export interface RoomThreadsStripProps {
  threads: readonly RoomThread[];
  onOpen: (thread: RoomThread) => void;
  onHeightChange?: (height: number) => void;
}

/**
 * "Active in this room": a calm, foldable strip at the top of a room listing its own agent threads, each with its plan's
 * n/m, one tap into the task thread. It draws nothing when the room has none.
 */
export function RoomThreadsStrip({ threads, onOpen, onHeightChange }: RoomThreadsStripProps) {
  const { colors, spacing } = useTheme();
  const [open, setOpen] = useState(() => threads.some((t) => t.running));
  if (threads.length === 0) return null;
  return (
    <View
      testID="room-threads-strip"
      onLayout={(e) => onHeightChange?.(e.nativeEvent.layout.height)}
      style={[styles.strip, { backgroundColor: colors.surface, borderBottomColor: colors.border, paddingHorizontal: spacing.md }]}
    >
      <Pressable
        testID="room-threads-toggle"
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Active in this room, ${roomThreadsLine(threads)}`}
        style={[styles.head, { gap: spacing.sm }]}
      >
        <Icon name="chatbubbles-outline" size={15} color={colors.textSecondary} />
        <Text variant="footnote" weight="600" tone="secondary">
          Active in this room
        </Text>
        <Text variant="footnote" tone="tertiary" numberOfLines={1} style={styles.flex}>
          {roomThreadsLine(threads)}
        </Text>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={14} color={colors.textTertiary} />
      </Pressable>
      {open
        ? threads.slice(0, STRIP_ROWS).map((t) => (
            <Pressable
              key={t.task}
              testID={`room-thread-${t.task}`}
              onPress={() => onOpen(t)}
              accessibilityRole="button"
              accessibilityLabel={`${t.title}${t.planTotal ? `, ${t.planDone ?? 0} of ${t.planTotal} steps` : ""}`}
              accessibilityHint="Opens the task thread"
              style={({ pressed }) => [styles.row, { gap: spacing.sm, opacity: pressed ? 0.7 : 1 }]}
            >
              {t.running ? (
                <LiveDot color={colors.accent} />
              ) : (
                <Icon name={t.status === "done" ? "checkmark-circle-outline" : "ellipse-outline"} size={14} color={colors.textTertiary} />
              )}
              <Text variant="callout" numberOfLines={1} style={styles.flex} tone={t.status === "done" ? "secondary" : "primary"}>
                {t.title}
              </Text>
              {t.planTotal ? (
                <Text variant="caption" tone="secondary" style={styles.count}>
                  {t.planDone ?? 0}/{t.planTotal}
                </Text>
              ) : null}
              <Icon name="chevron-forward" size={14} color={colors.textTertiary} />
            </Pressable>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 2 },
  head: { minHeight: 36, flexDirection: "row", alignItems: "center" },
  row: { minHeight: minTap - 8, flexDirection: "row", alignItems: "center" },
  flex: { flex: 1 },
  count: { fontVariant: ["tabular-nums"] },
});
