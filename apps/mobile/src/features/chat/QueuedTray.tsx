import { Pressable, StyleSheet, View } from "react-native";
import type { QueuedMessage } from "@/api";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";

export interface QueuedTrayProps {
  items: readonly QueuedMessage[];
  onRunNow: (messageId: number) => void;
  onCancel: (messageId: number) => void;
  busy?: boolean;
}

/** Compact tray above the composer showing messages queued behind the active turn. */
export function QueuedTray({ items, onRunNow, onCancel, busy = false }: QueuedTrayProps) {
  const { colors, radius, spacing } = useTheme();
  if (items.length === 0) return null;

  return (
    <View style={{ gap: spacing.xs }}>
      {items.map((item) => {
        const snippet = item.text.trim() === "" ? "Attachment" : item.text;
        return (
          <View
            key={item.id}
            style={[
              styles.row,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderRadius: radius.md,
                paddingHorizontal: spacing.sm + 2,
                paddingVertical: spacing.xs + 2,
                gap: spacing.sm,
              },
            ]}
          >
            <View style={[styles.badge, { backgroundColor: colors.surfaceRaised }]}>
              <Text variant="caption" tone="secondary" weight="600">
                Queued
              </Text>
            </View>
            <Text variant="footnote" style={styles.snippet} numberOfLines={1}>
              {snippet}
            </Text>
            <Pressable
              onPress={() => onRunNow(item.id)}
              disabled={busy}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Run queued message now: ${snippet}`}
              style={({ pressed }) => [styles.action, pressed && styles.pressed, busy && styles.disabled]}
            >
              <Text variant="caption" tone="accent" weight="600">
                Run now
              </Text>
            </Pressable>
            <Pressable
              onPress={() => onCancel(item.id)}
              disabled={busy}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={`Remove queued message: ${snippet}`}
              style={({ pressed }) => [styles.close, pressed && styles.pressed, busy && styles.disabled]}
            >
              <Icon name="close" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  snippet: {
    flex: 1,
    minWidth: 0,
  },
  action: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  close: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.5 },
});
