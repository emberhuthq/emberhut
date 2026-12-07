import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeIn, LinearTransition, useReducedMotion } from "react-native-reanimated";
import type { LivePlanItem } from "@/api";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { summarizePlanDock } from "./liveSteps";

function feedback() {
  if (Platform.OS === "ios" || Platform.OS === "android") {
    inBackground(Haptics.selectionAsync(), "LivePlanDock: haptics");
  }
}

/**
 * Bottom-docked collapsible turn checklist rendered directly above the composer when a live
 * turn emits structured steps (`update_steps`, ACP `plan`, or `TodoWrite`).
 */
export function LivePlanDock({ items }: { items: readonly LivePlanItem[] }) {
  const { colors, radius, spacing } = useTheme();
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const summary = summarizePlanDock(items);
  if (!summary) return null;

  return (
    <Animated.View
      layout={reduced ? undefined : LinearTransition.duration(160)}
      style={[
        styles.card,
        {
          backgroundColor: colors.surfaceRaised,
          borderColor: colors.border,
          borderRadius: radius.md,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.xs + 2,
          gap: spacing.xs,
        },
      ]}
    >
      <Pressable
        onPress={() => {
          feedback();
          setExpanded((was) => !was);
        }}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`Plan, ${summary.done} of ${summary.total} done, ${summary.activeLabel}`}
        style={[styles.header, { gap: spacing.sm }]}
      >
        <View
          style={[
            styles.badge,
            {
              backgroundColor: summary.allDone ? colors.statusSuccessBg : colors.selected,
              borderRadius: radius.pill,
            },
          ]}
        >
          <Text
            variant="caption"
            weight="600"
            style={[styles.tabular, { color: summary.allDone ? colors.statusSuccessText : colors.accent }]}
          >
            {summary.done}/{summary.total}
          </Text>
        </View>
        <Text variant="footnote" weight="600" numberOfLines={1} style={styles.shrink}>
          {summary.activeLabel}
        </Text>
        <Icon name={expanded ? "chevron-down" : "chevron-up"} size={14} color={colors.textTertiary} />
      </Pressable>

      {expanded ? (
        <Animated.View entering={reduced ? undefined : FadeIn.duration(140)} style={{ paddingTop: 2, gap: 4 }} accessibilityRole="list">
          {items.map((item) => {
            const done = item.status === "done";
            const active = item.status === "in_progress";
            const failed = item.status === "failed";
            const skipped = item.status === "skipped";
            return (
              <View key={item.id} style={[styles.itemRow, { gap: spacing.sm }]}>
                <View style={styles.mark}>
                  {done ? (
                    <Icon name="checkmark-circle" size={14} color={colors.done} />
                  ) : active ? (
                    <View style={[styles.activeDot, { backgroundColor: colors.accent }]} />
                  ) : failed ? (
                    <Text variant="caption" weight="600" tone="danger">
                      !
                    </Text>
                  ) : skipped ? (
                    <Text variant="caption" tone="tertiary">
                      –
                    </Text>
                  ) : (
                    <View style={[styles.pendingRing, { borderColor: colors.textTertiary }]} />
                  )}
                </View>
                <Text
                  variant="caption"
                  tone={active ? "primary" : done || skipped ? "tertiary" : "secondary"}
                  style={[styles.shrink, (done || skipped) && styles.struck]}
                  numberOfLines={2}
                >
                  {active ? (item.activeLabel ?? item.title) : item.title}
                </Text>
              </View>
            );
          })}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth },
  header: { flexDirection: "row", alignItems: "center" },
  badge: { paddingHorizontal: 7, paddingVertical: 2 },
  tabular: { fontVariant: ["tabular-nums"] },
  shrink: { flexShrink: 1, flex: 1, minWidth: 0 },
  itemRow: { flexDirection: "row", alignItems: "flex-start" },
  mark: { width: 16, alignItems: "center", paddingTop: 1 },
  activeDot: { width: 8, height: 8, borderRadius: 4, marginTop: 3 },
  pendingRing: { width: 9, height: 9, borderRadius: 5, borderWidth: 1.4, marginTop: 2 },
  struck: { textDecorationLine: "line-through" },
});
