import * as Haptics from "expo-haptics";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ModelBadge, RoomAccountBadge, TargetBadge } from "@/api";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { meterFillColor, summarizeRuntime } from "./runtime";

function paletteMeterColor(level: "success" | "warning" | "danger", colors: ReturnType<typeof useTheme>["colors"]) {
  if (level === "danger") return colors.danger;
  if (level === "warning") return colors.warning;
  return colors.done;
}

/**
 * Compact hairline sub-header strip under the room navigation bar:
 * shows `[Target · Model]` on the left and stacked Claude 5h/7d micro-meters on the right
 * (with zero usage bars on Gemini ACP or non-usage providers). Tapping opens the unified RuntimeSheet.
 */
export function RuntimeBar({
  model,
  target,
  account,
  onPress,
  onHeightChange,
}: {
  model?: ModelBadge | null;
  target?: TargetBadge | null;
  account?: RoomAccountBadge | null;
  onPress: () => void;
  onHeightChange?: (height: number) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const summary = summarizeRuntime(model, target, account);

  useEffect(() => {
    if (!summary) onHeightChange?.(0);
  }, [summary, onHeightChange]);

  if (!summary) return null;

  const borderColor = summary.tone === "danger" ? colors.danger : summary.tone === "warning" ? colors.warning : colors.border;
  const labelTone = summary.tone === "danger" ? "danger" : summary.tone === "warning" ? "warning" : "secondary";
  const pct5 = Math.min(Math.max(summary.used5h ?? 0, 0), 100);
  const pct7 = Math.min(Math.max(summary.used7d ?? 0, 0), 100);

  return (
    <Pressable
      onLayout={(e) => onHeightChange?.(e.nativeEvent.layout.height)}
      onPress={() => {
        inBackground(Haptics.selectionAsync(), "RuntimeBar: selectionAsync");
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={summary.accessibilityLabel}
      accessibilityHint="Opens room target, model, and account controls"
      style={({ pressed }) => [
        styles.bar,
        {
          backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
          borderBottomColor: borderColor,
          paddingHorizontal: spacing.md,
          gap: spacing.sm,
        },
      ]}
    >
      <View style={[styles.left, { gap: spacing.xs }]}>
        {summary.offline ? <View style={[styles.dot, { backgroundColor: colors.warning }]} /> : null}
        <Text variant="footnote" weight="600" tone={labelTone} numberOfLines={1} ellipsizeMode="tail" style={styles.shrink}>
          {`${summary.targetLabel} · ${summary.modelLabel}`}
        </Text>
        {summary.own && !summary.offline ? <View style={[styles.dot, { backgroundColor: colors.accent }]} /> : null}
      </View>

      <View style={[styles.right, { gap: spacing.xs }]}>
        {summary.showMeters ? (
          summary.limited ? (
            <View style={[styles.limitedPill, { backgroundColor: `${colors.danger}24`, borderRadius: radius.pill }]}>
              <Text variant="caption" weight="600" style={{ color: colors.danger }}>
                Limited
              </Text>
            </View>
          ) : (
            <View style={styles.meters}>
              <View style={[styles.track, { backgroundColor: colors.surfaceRaised }]}>
                <View style={[styles.fill, { width: `${pct5}%`, backgroundColor: paletteMeterColor(meterFillColor(pct5), colors) }]} />
              </View>
              <View style={[styles.track, { backgroundColor: colors.surfaceRaised }]}>
                <View style={[styles.fill, { width: `${pct7}%`, backgroundColor: paletteMeterColor(meterFillColor(pct7), colors) }]} />
              </View>
            </View>
          )
        ) : null}
        <Icon name="chevron-down" size={14} color={colors.textTertiary} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 34,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    minWidth: 0,
  },
  right: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
  shrink: {
    flexShrink: 1,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  limitedPill: {
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  meters: {
    width: 20,
    gap: 3,
    justifyContent: "center",
  },
  track: {
    height: 2.5,
    borderRadius: 2,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 2,
  },
});
