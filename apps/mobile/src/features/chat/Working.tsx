import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import type { LiveStep } from "@/api";
import { useEmberTint } from "@/features/ember/useEmberTint";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Face, Icon, Text } from "@/ui";
import { stepMark, stepSpoken, stepsWord, trailCount } from "./liveSteps";
import { stepDetailSubline } from "./trace";

/** A value going 0 → 1 → 0 forever, gently (standing still at 1 under Reduce Motion). */
function useBreath(): Animated.Value {
  const [breath] = useState(() => new Animated.Value(0));
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    inBackground(
      AccessibilityInfo.isReduceMotionEnabled().then((still) => {
        if (still) {
          breath.setValue(1);
          return;
        }
        loop = Animated.loop(
          Animated.sequence([
            Animated.timing(breath, { toValue: 1, duration: 1_400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
            Animated.timing(breath, { toValue: 0, duration: 1_400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          ]),
        );
        loop.start();
      }),
      "Working: reduce motion",
    );
    return () => loop?.stop();
  }, [breath]);
  return breath;
}

/**
 * Emberhut is working: its face, gently breathing, and what it's doing now. Once the turn has a trail, `· 3 steps` sits
 * beside it; a tap opens the trail under the line (✓ done, a pulsing dot while it runs, ! failed) and closes it.
 */
export function Working({ doing, steps = [] }: { doing: string | null; steps?: readonly LiveStep[] }) {
  const { spacing, colors } = useTheme();
  const tint = useEmberTint();
  const breath = useBreath();
  const [open, setOpen] = useState(false);
  const count = trailCount(steps);
  const label = doing || "Emberhut is thinking";
  return (
    <View style={{ paddingVertical: spacing.xs }}>
      <View style={[styles.row, { gap: spacing.sm + 2 }]}>
        <View
          style={[styles.row, styles.shrink, { gap: spacing.sm + 2 }]}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={`Emberhut is working: ${doing || "thinking"}`}
        >
          <Animated.View style={{ transform: [{ scale: breath.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] }) }] }}>
            <Face size={26} tint={tint} />
          </Animated.View>
          <Animated.View style={[styles.shrink, { opacity: breath.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }]}>
            <Text variant="callout" tone="secondary" numberOfLines={1}>
              {label}
            </Text>
          </Animated.View>
        </View>
        {count !== null && (
          <Pressable
            onPress={() => setOpen((was) => !was)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`${stepsWord(count)}, ${open ? "hide them" : "show them"}`}
            accessibilityState={{ expanded: open }}
            style={styles.row}
          >
            <Text variant="footnote" tone="tertiary">
              · {stepsWord(count)}
            </Text>
            <Icon name={open ? "chevron-down" : "chevron-forward"} size={12} color={colors.textTertiary} />
          </Pressable>
        )}
      </View>
      {open && count !== null && (
        <View style={{ paddingLeft: 26 + spacing.sm + 2, paddingTop: spacing.xs, gap: 3 }} accessibilityRole="list">
          {steps.map((step) => (
            <TrailRow key={step.id} step={step} breath={breath} />
          ))}
        </View>
      )}
    </View>
  );
}

/** One step of the trail: its mark and its label, muted, with an optional detail subline. */
function TrailRow({ step, breath }: { step: LiveStep; breath: Animated.Value }) {
  const { spacing, colors } = useTheme();
  const mark = stepMark(step);
  const subline = stepDetailSubline(step.detail);
  return (
    <View style={[styles.rowStart, { gap: spacing.sm }]} accessible accessibilityLabel={stepSpoken(step)}>
      <View style={[styles.mark, { paddingTop: 4 }]}>
        {mark === "done" ? (
          <Icon name="checkmark" size={12} color={colors.textTertiary} />
        ) : mark === "failed" ? (
          <Text variant="caption" tone="danger" weight="700">
            !
          </Text>
        ) : (
          <Animated.View
            style={[
              styles.dot,
              { backgroundColor: colors.accent, opacity: breath.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) },
            ]}
          />
        )}
      </View>
      <View style={styles.shrink}>
        <Text variant="footnote" tone={mark === "running" ? "secondary" : "tertiary"} numberOfLines={1}>
          {step.label}
        </Text>
        {subline ? (
          <Text variant="caption" tone="tertiary" numberOfLines={1}>
            {subline}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  rowStart: { flexDirection: "row", alignItems: "flex-start" },
  shrink: { flexShrink: 1, minWidth: 0 },
  mark: { width: 12, alignItems: "center", justifyContent: "center" },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
