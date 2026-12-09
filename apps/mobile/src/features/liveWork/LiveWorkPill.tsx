import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { CircularProgressRing } from "@/features/tasks/CircularProgressRing";
import { minTap, useTheme } from "@/theme";
import { Icon, Sheet, Text } from "@/ui";
import { liveWorkLabel, liveWorkLine, type LiveWorkItem } from "./liveWork";

/**
 * The header's live pill: a breathing progress ring and "2 working" while your ember runs work anywhere. With nothing running it
 * draws nothing at all.
 */
export function LiveWorkPill({ items, onPress }: { items: readonly LiveWorkItem[]; onPress: () => void }) {
  const { colors, radius, spacing } = useTheme();
  const label = liveWorkLabel(items, 16);
  if (!label) return null;
  return (
    <Pressable
      testID="live-work-pill"
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`${label}. Shows what is running`}
      style={({ pressed }) => [
        styles.pill,
        {
          backgroundColor: colors.surfaceRaised,
          borderColor: colors.borderDefault,
          borderRadius: radius.pill,
          paddingLeft: spacing.xs,
          paddingRight: spacing.sm,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <CircularProgressRing done={items[0]?.planDone ?? 0} total={items[0]?.planTotal ?? 0} state="running" size={16} />
      <Text variant="footnote" weight="600" numberOfLines={1} ellipsizeMode="tail" style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

export interface LiveWorkSheetProps {
  visible: boolean;
  items: readonly LiveWorkItem[];
  onClose: () => void;
  /** One tap into the work: its thread, or its task. */
  onOpen: (item: LiveWorkItem) => void;
  onAllActivity: () => void;
  now?: Date;
}

/** The running work across every room, one row each, each opening its thread; "All activity" at its foot. */
export function LiveWorkSheet({ visible, items, onClose, onOpen, onAllActivity, now = new Date() }: LiveWorkSheetProps) {
  const { colors, spacing } = useTheme();
  return (
    <Sheet
      visible={visible}
      title={liveWorkLabel(items) ?? "Nothing running"}
      onClose={onClose}
      right={{ label: "Done", onPress: onClose }}
      maxHeight={0.7}
      footer={
        <Pressable
          testID="live-work-all-activity"
          onPress={onAllActivity}
          accessibilityRole="link"
          hitSlop={8}
          style={[styles.footer, { paddingVertical: spacing.sm }]}
        >
          <Text variant="footnote" tone="secondary">
            All activity →
          </Text>
        </Pressable>
      }
    >
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.xs }}>
        {items.map((item) => (
          <Pressable
            key={item.key}
            testID={`live-work-row-${item.key}`}
            onPress={() => onOpen(item)}
            accessibilityRole="button"
            accessibilityLabel={`${item.title}${item.roomName ? `, in ${item.roomName}` : ""}`}
            accessibilityHint="Opens its thread"
            style={({ pressed }) => [
              styles.row,
              { gap: spacing.md, paddingVertical: spacing.sm, backgroundColor: pressed ? colors.surfaceRaised : "transparent" },
            ]}
          >
            <CircularProgressRing done={item.planDone ?? 0} total={item.planTotal ?? 0} state="running" size={18} />
            <View style={styles.text}>
              {item.roomName ? (
                <Text variant="caption" tone="tertiary" numberOfLines={1}>
                  {item.roomName}
                </Text>
              ) : null}
              <Text weight="600" numberOfLines={1}>
                {item.title}
              </Text>
              <Text variant="footnote" tone="secondary" numberOfLines={1}>
                {liveWorkLine(item, now)}
              </Text>
            </View>
            <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 28, borderWidth: StyleSheet.hairlineWidth, maxWidth: 200 },
  label: { flexShrink: 1 },
  row: { minHeight: minTap, flexDirection: "row", alignItems: "center" },
  text: { flex: 1, gap: 1 },
  footer: { alignItems: "center" },
});
