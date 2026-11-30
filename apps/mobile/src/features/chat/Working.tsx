import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  LinearTransition,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import type { LiveStep } from "@/api";
import { useEmberTint } from "@/features/ember/useEmberTint";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { Spark } from "./Spark";
import { stepMark, stepSpoken, stepsWord, trailCount } from "./liveSteps";
import { stepDetailSubline } from "./trace";

function formatElapsed(startedAt: string | null | undefined, nowMs: number): string | null {
  if (!startedAt) return null;
  const startedMs = Date.parse(startedAt);
  if (Number.isNaN(startedMs)) return null;
  const secs = Math.max(0, Math.floor((nowMs - startedMs) / 1_000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

function selectionFeedback() {
  if (Platform.OS === "ios" || Platform.OS === "android") {
    inBackground(Haptics.selectionAsync(), "Working: haptics");
  }
}

export interface WorkingProps {
  doing: string | null;
  doingSeq?: number;
  steps?: readonly LiveStep[];
  thinking?: string | null;
  thinkingHeading?: string | null;
  startedAt?: string | null;
}

/**
 * Claude Code-style working header: breathing dual-star `Spark`, shimmering step label with smooth crossfade,
 * live elapsed timer, collapsible step trail (`· N steps`), and collapsible live thinking excerpt.
 */
export function Working({ doing, doingSeq = 1, steps = [], thinking = null, thinkingHeading = null, startedAt = null }: WorkingProps) {
  const { spacing, colors, radius } = useTheme();
  const tint = useEmberTint();
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const shimmer = useSharedValue(1);

  useEffect(() => {
    if (!startedAt) return;
    const id = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [startedAt]);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(shimmer);
      shimmer.value = 1;
      return;
    }
    shimmer.value = withRepeat(
      withSequence(
        withTiming(0.55, { duration: 1_150, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 1_150, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(shimmer);
  }, [reduced, shimmer]);

  const shimmerStyle = useAnimatedStyle(() => ({ opacity: shimmer.value }));
  const count = trailCount(steps);
  const label = doing || "Emberhut is thinking";
  const elapsed = formatElapsed(startedAt, nowMs);
  const hasThinking = thinking !== null && thinking.trim() !== "";

  return (
    <Animated.View layout={reduced ? undefined : LinearTransition.duration(160)} style={{ paddingVertical: spacing.xs, gap: 4 }}>
      <View style={[styles.row, { gap: spacing.sm }]}>
        <View
          style={[styles.row, styles.shrink, { gap: spacing.sm }]}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={`Emberhut is working: ${doing || "thinking"}`}
        >
          <Spark color={tint || colors.accent} size={18} />
          <Animated.View key={doingSeq} entering={reduced ? undefined : FadeIn.duration(160)} style={styles.shrink}>
            <Animated.View style={shimmerStyle}>
              <Text variant="callout" tone="secondary" numberOfLines={1}>
                {label}
              </Text>
            </Animated.View>
          </Animated.View>
        </View>
        {elapsed !== null && (
          <Text variant="caption" tone="tertiary" style={styles.timer}>
            {elapsed}
          </Text>
        )}
        {count !== null && (
          <Pressable
            onPress={() => {
              selectionFeedback();
              setOpen((was) => !was);
            }}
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
        <Animated.View
          entering={reduced ? undefined : FadeIn.duration(160)}
          style={{ paddingLeft: 18 + spacing.sm, paddingTop: spacing.xs, gap: 3 }}
          accessibilityRole="list"
        >
          {steps.map((step) => (
            <TrailRow key={step.id} step={step} reduced={reduced} />
          ))}
        </Animated.View>
      )}

      {hasThinking && (
        <View style={{ paddingLeft: 18 + spacing.sm, gap: 4 }}>
          <Pressable
            onPress={() => {
              selectionFeedback();
              setThinkingOpen((was) => !was);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityState={{ expanded: thinkingOpen }}
            style={[styles.row, { gap: 4 }]}
          >
            <Icon name={thinkingOpen ? "chevron-down" : "chevron-forward"} size={11} color={colors.textTertiary} />
            <Text variant="caption" tone="tertiary" style={styles.shrink} numberOfLines={1}>
              {thinkingHeading || "Thinking"}
            </Text>
          </Pressable>
          {thinkingOpen && (
            <Animated.View
              entering={reduced ? undefined : FadeIn.duration(160)}
              style={{
                borderLeftWidth: 2,
                borderLeftColor: colors.border,
                paddingLeft: spacing.sm,
                paddingVertical: 4,
                borderRadius: radius.sm,
              }}
            >
              <Text variant="caption" tone="secondary">
                {thinking}
              </Text>
            </Animated.View>
          )}
        </View>
      )}
    </Animated.View>
  );
}

/** One step of the trail: its mark and its label, muted, with an optional detail subline. */
function TrailRow({ step, reduced }: { step: LiveStep; reduced: boolean }) {
  const { spacing, colors } = useTheme();
  const pulse = useSharedValue(1);
  const mark = stepMark(step);
  const subline = stepDetailSubline(step.detail);

  useEffect(() => {
    if (reduced || mark !== "running") {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.35, { duration: 700, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 700, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(pulse);
  }, [reduced, mark, pulse]);

  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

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
          <Animated.View style={[styles.dot, { backgroundColor: colors.accent }, dotStyle]} />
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
  timer: { fontVariant: ["tabular-nums"] },
});
