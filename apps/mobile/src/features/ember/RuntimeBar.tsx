import * as Haptics from "expo-haptics";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ModelBadge, PickerPage, RoomAccountBadge, RoomContextUsage, TargetBadge } from "@/api";
import { ContextPill } from "@/features/chat/ContextRing";
import { hasDisplayableContext } from "@/features/chat/contextFormat";
import { ProviderBadge } from "@/features/providers/ProviderBadge";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { chipText, selected } from "./picker";
import { meterFillColor, summarizeRuntime } from "./runtime";

function paletteMeterColor(level: "success" | "warning" | "danger", colors: ReturnType<typeof useTheme>["colors"]) {
  if (level === "danger") return colors.danger;
  if (level === "warning") return colors.warning;
  return colors.done;
}

/**
 * Compact hairline sub-header strip under the room navigation bar:
 * shows `[Target · Model]` on the left (with the room's picker: `Target · [badge] Short name · Effort`), stacked Claude 5h/7d micro-meters, and optionally the room's
 * context window occupancy pill on the right. Tapping the runtime slot opens RuntimeSheet; tapping the
 * context pill opens ContextDetailSheet.
 */
export function RuntimeBar({
  model,
  picker,
  target,
  account,
  contextUsage,
  showContextIndicator = true,
  onPress,
  onPressContext,
  onHeightChange,
}: {
  model?: ModelBadge | null;
  /** The room's picker, once read: the chip then names the selection and its reasoning level. */
  picker?: PickerPage;
  target?: TargetBadge | null;
  account?: RoomAccountBadge | null;
  contextUsage?: RoomContextUsage | null;
  showContextIndicator?: boolean;
  onPress: () => void;
  onPressContext?: () => void;
  onHeightChange?: (height: number) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const summary = summarizeRuntime(model, target, account);
  const picked = chipText(picker);
  const pickedInstance = picker ? selected(picker)?.instance : undefined;
  const showContext = showContextIndicator !== false && hasDisplayableContext(contextUsage) && onPressContext !== undefined;

  useEffect(() => {
    if (!summary && !showContext) onHeightChange?.(0);
  }, [summary, showContext, onHeightChange]);

  if (!summary && !showContext) return null;

  const borderColor = summary?.tone === "danger" ? colors.danger : summary?.tone === "warning" ? colors.warning : colors.border;
  const labelTone = summary?.tone === "danger" ? "danger" : summary?.tone === "warning" ? "warning" : "secondary";
  const pct5 = Math.min(Math.max(summary?.used5h ?? 0, 0), 100);
  const pct7 = Math.min(Math.max(summary?.used7d ?? 0, 0), 100);

  return (
    <View
      onLayout={(e) => onHeightChange?.(e.nativeEvent.layout.height)}
      style={[
        styles.bar,
        {
          backgroundColor: colors.surface,
          borderBottomColor: borderColor,
          paddingHorizontal: spacing.md,
          gap: spacing.sm,
        },
      ]}
    >
      {summary ? (
        <Pressable
          onPress={() => {
            inBackground(Haptics.selectionAsync(), "RuntimeBar: selectionAsync");
            onPress();
          }}
          accessibilityRole="button"
          accessibilityLabel={summary.accessibilityLabel}
          accessibilityHint="Opens room target, model, and account controls"
          style={({ pressed }) => [
            styles.mainButton,
            {
              gap: spacing.sm,
              borderRadius: radius.sm,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          <View style={[styles.left, { gap: spacing.xs }]}>
            {summary.offline ? <View style={[styles.dot, { backgroundColor: colors.warning }]} /> : null}
            {picked && pickedInstance ? (
              <>
                <Text variant="footnote" weight="600" tone={labelTone} numberOfLines={1}>
                  {`${summary.targetLabel} ·`}
                </Text>
                <ProviderBadge instance={pickedInstance} size={16} />
                <Text variant="footnote" weight="600" tone={labelTone} numberOfLines={1} ellipsizeMode="tail" style={styles.shrink}>
                  {picked}
                </Text>
              </>
            ) : (
              <Text variant="footnote" weight="600" tone={labelTone} numberOfLines={1} ellipsizeMode="tail" style={styles.shrink}>
                {`${summary.targetLabel} · ${summary.modelLabel}`}
              </Text>
            )}
            {summary.own && !summary.offline ? <View style={[styles.dot, { backgroundColor: colors.accent }]} /> : null}
          </View>

          <View style={[styles.right, { gap: spacing.xs }]}>
            {summary.showMeters ? (
              summary.limited ? (
                <View style={[styles.limitedPill, { backgroundColor: colors.statusErrorBg, borderRadius: radius.pill }]}>
                  <Text variant="caption" weight="600" style={{ color: colors.statusErrorText }}>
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
      ) : (
        <View style={styles.spacer} />
      )}

      {showContext && contextUsage && onPressContext ? (
        <View style={[styles.contextSlot, { gap: spacing.sm }]}>
          {summary ? <View style={[styles.divider, { backgroundColor: colors.border }]} /> : null}
          <ContextPill usage={contextUsage} onPress={onPressContext} />
        </View>
      ) : null}
    </View>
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
  mainButton: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  spacer: {
    flex: 1,
  },
  contextSlot: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 14,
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
