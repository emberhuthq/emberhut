import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { PinnedMessage } from "@/api";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { pinnedAuthorLabel, pinnedBarTapMode, pinnedCountLabel, pinnedPreviewText } from "./pinnedMessages";

export interface PinnedMessagesBarProps {
  pinned: readonly PinnedMessage[];
  assistantName?: string;
  onJump: (id: number) => void;
  onOpenList: () => void;
  onHeightChange?: (height: number) => void;
}

/** Compact hairline bar below the chat header/bars showing the newest pinned preview and total pinned count. */
export function PinnedMessagesBar({ pinned, assistantName, onJump, onOpenList, onHeightChange }: PinnedMessagesBarProps) {
  const { colors, radius, spacing } = useTheme();

  useEffect(() => {
    if (pinned.length === 0) onHeightChange?.(0);
  }, [pinned.length, onHeightChange]);

  const newest = pinned[0];
  if (!newest) return null;
  const author = pinnedAuthorLabel(newest, assistantName);
  const preview = pinnedPreviewText(newest);
  const mode = pinnedBarTapMode(pinned.length);
  const countLabel = pinnedCountLabel(pinned.length);

  return (
    <View
      testID="pinned-messages-bar"
      onLayout={(e) => onHeightChange?.(e.nativeEvent.layout.height)}
      style={[
        styles.bar,
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.border,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.xs + 2,
          gap: spacing.sm,
        },
      ]}
    >
      <Pressable
        onPress={() => (mode === "jump" ? onJump(newest.id) : onOpenList())}
        accessibilityRole="button"
        accessibilityLabel={
          mode === "jump" ? `Jump to pinned message from ${author}: ${preview}` : `Show ${countLabel}, latest from ${author}: ${preview}`
        }
        style={({ pressed }) => [styles.main, { gap: spacing.xs + 2 }, pressed && styles.pressed]}
      >
        <Icon name="pin" size={14} color={colors.accent} />
        <Text variant="caption" tone="secondary" numberOfLines={1} ellipsizeMode="tail" style={styles.previewText}>
          <Text variant="caption" weight="600">
            {author}:{" "}
          </Text>
          {preview}
        </Text>
      </Pressable>

      <Pressable
        testID="pinned-messages-count"
        onPress={onOpenList}
        accessibilityRole="button"
        accessibilityLabel={`Open pinned messages (${countLabel})`}
        hitSlop={6}
        style={({ pressed }) => [
          styles.countPill,
          {
            backgroundColor: colors.accentSoft,
            borderColor: colors.border,
            borderRadius: radius.sm + 4,
            paddingHorizontal: spacing.sm,
            paddingVertical: 3,
            gap: 2,
          },
          pressed && styles.pressed,
        ]}
      >
        <Text variant="caption" weight="600" style={{ color: colors.accent }}>
          {countLabel}
        </Text>
        <Icon name="chevron-forward" size={12} color={colors.accent} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  main: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  previewText: {
    flex: 1,
    minWidth: 0,
  },
  countPill: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
  },
  pressed: {
    opacity: 0.7,
  },
});
