import { Pressable, StyleSheet, View } from "react-native";
import type { AnchorThread } from "@/api";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { formatAnchorSummary } from "./threadSummary";

export interface AnchorThreadLineProps {
  thread: AnchorThread;
  align?: "left" | "right";
  onOpen: (room: number) => void;
}

/**
 * Slack-style thread summary row displayed beneath a room message (`↳ <Title> · <state> · 3/7 · N replies`).
 * Tapping jumps directly to the task thread room.
 */
export function AnchorThreadLine({ thread, align = "left", onOpen }: AnchorThreadLineProps) {
  const { colors, radius, spacing } = useTheme();
  const unread = (thread.unread ?? 0) > 0;
  const running = thread.live === "running" || thread.live === "queued";
  const summary = formatAnchorSummary(thread);
  return (
    <Pressable
      onPress={() => onOpen(thread.room)}
      accessibilityRole="button"
      accessibilityLabel={unread ? `${summary}, ${thread.unread} unread` : summary}
      accessibilityHint="Opens this task thread"
      style={({ pressed }) => [
        styles.row,
        align === "right" ? styles.right : styles.left,
        {
          gap: spacing.xs + 2,
          paddingHorizontal: spacing.sm + 2,
          paddingVertical: spacing.xs + 2,
          borderRadius: radius.md,
          borderColor: unread ? colors.accent : colors.border,
          backgroundColor: colors.surface,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      {running ? <View style={[styles.dot, { backgroundColor: colors.running }]} /> : null}
      <Text variant="footnote" weight={unread ? "600" : "500"} tone={unread ? "accent" : "primary"} numberOfLines={1} style={styles.shrink}>
        {summary}
      </Text>
      {unread ? (
        <View style={[styles.badge, { backgroundColor: colors.accent }]}>
          <Text variant="caption" weight="600" style={{ color: colors.onAccent }}>
            {thread.unread}
          </Text>
        </View>
      ) : null}
      <Icon name="chevron-forward" size={13} color={colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", borderWidth: StyleSheet.hairlineWidth, maxWidth: "92%" },
  left: { alignSelf: "flex-start" },
  right: { alignSelf: "flex-end" },
  dot: { width: 6, height: 6, borderRadius: 3 },
  shrink: { flexShrink: 1 },
  badge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
});
