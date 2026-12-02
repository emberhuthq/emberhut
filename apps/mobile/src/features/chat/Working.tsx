import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState } from "react";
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
import type { LiveActivityGroup, LiveStep, LiveSubagent } from "@/api";
import { useEmberTint } from "@/features/ember/useEmberTint";
import { inBackground } from "@/log";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { Spark } from "./Spark";
import { chronicleHeaderLabel, resolveActivityGroups, stepMark, stepSpoken, stepsWord, visibleTrailSteps } from "./liveSteps";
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
  groups?: readonly LiveActivityGroup[];
  subagents?: readonly LiveSubagent[];
  thinking?: string | null;
  thinkingHeading?: string | null;
  startedAt?: string | null;
  turnId?: number | null;
  hasStreamText?: boolean;
}

/**
 * Direction 3 Chronicle Spine: single calm header (Living Ember Mark + deduplicated status or
 * thinking heading + elapsed timer + one disclosure), compact subagent rails, and grouped
 * work activity that gently pre-folds as reply text starts streaming.
 */
export function Working({
  doing,
  doingSeq = 1,
  steps = [],
  groups = [],
  subagents = [],
  thinking = null,
  thinkingHeading = null,
  startedAt = null,
  turnId = null,
  hasStreamText = false,
}: WorkingProps) {
  const { spacing, colors, radius } = useTheme();
  const tint = useEmberTint();
  const reduced = useReducedMotion();
  const [foldState, setFoldState] = useState<{
    turnId: number | null | undefined;
    open: boolean;
    pinnedAfterStream: boolean;
  }>({ turnId, open: false, pinnedAfterStream: false });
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
        withTiming(0.58, { duration: 1_150, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 1_150, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(shimmer);
  }, [reduced, shimmer]);

  const expanded = foldState.turnId === turnId && (!hasStreamText || foldState.pinnedAfterStream) && foldState.open;

  const shimmerStyle = useAnimatedStyle(() => ({ opacity: shimmer.value }));
  const cleanSteps = useMemo(() => visibleTrailSteps(steps), [steps]);
  const activityGroups = useMemo(() => resolveActivityGroups(groups, steps), [groups, steps]);
  const stepById = useMemo(() => new Map(cleanSteps.map((s) => [s.id, s])), [cleanSteps]);

  const headerLabel = chronicleHeaderLabel(doing, thinkingHeading);
  const elapsed = formatElapsed(startedAt, nowMs);
  const hasThinkingBody = thinking !== null && thinking.trim() !== "";
  const canExpand = activityGroups.length > 0 || hasThinkingBody;

  const badgeText =
    activityGroups.length > 0
      ? stepsWord(cleanSteps.length > 0 ? cleanSteps.length : activityGroups.length)
      : hasThinkingBody
        ? "Notes"
        : null;

  return (
    <Animated.View layout={reduced ? undefined : LinearTransition.duration(160)} style={{ paddingVertical: spacing.xs, gap: 6 }}>
      <View style={[styles.row, { gap: spacing.sm }]}>
        <View
          style={[styles.row, styles.shrink, { gap: spacing.sm }]}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={`Emberhut is working: ${headerLabel}`}
        >
          <Spark color={tint} fallbackAccent={colors.accent} size={18} />
          <Animated.View key={doingSeq} entering={reduced ? undefined : FadeIn.duration(160)} style={styles.shrink}>
            <Animated.View style={shimmerStyle}>
              <Text variant="callout" tone="secondary" numberOfLines={1}>
                {headerLabel}
              </Text>
            </Animated.View>
          </Animated.View>
        </View>
        {elapsed !== null && (
          <Text variant="caption" tone="tertiary" style={styles.timer}>
            {elapsed}
          </Text>
        )}
        {canExpand && badgeText !== null && (
          <Pressable
            onPress={() => {
              selectionFeedback();
              setFoldState((prev) => {
                const wasOpen = prev.turnId === turnId && (!hasStreamText || prev.pinnedAfterStream) && prev.open;
                return {
                  turnId,
                  open: !wasOpen,
                  pinnedAfterStream: hasStreamText ? true : prev.turnId === turnId && prev.pinnedAfterStream,
                };
              });
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`${badgeText}, ${expanded ? "hide details" : "show details"}`}
            accessibilityState={{ expanded }}
            style={[styles.row, { gap: 3 }]}
          >
            <Text variant="footnote" tone="tertiary">
              · {badgeText}
            </Text>
            <Icon name={expanded ? "chevron-down" : "chevron-forward"} size={12} color={colors.textTertiary} />
          </Pressable>
        )}
      </View>

      {subagents.length > 0 ? (
        <View style={{ paddingLeft: 18 + spacing.sm, gap: 6 }}>
          {subagents.map((sub) => (
            <SubagentRail key={sub.id} subagent={sub} nowMs={nowMs} reduced={reduced} />
          ))}
        </View>
      ) : null}

      {expanded && canExpand ? (
        <Animated.View
          entering={reduced ? undefined : FadeIn.duration(150)}
          style={[
            styles.spineDrawer,
            {
              marginLeft: 8,
              paddingLeft: 10 + spacing.sm,
              borderLeftColor: colors.border,
              gap: 6,
            },
          ]}
          accessibilityRole="list"
        >
          {hasThinkingBody ? (
            <View
              style={{
                backgroundColor: colors.surfaceRaised,
                borderRadius: radius.sm,
                paddingHorizontal: spacing.sm,
                paddingVertical: 6,
              }}
            >
              <Text variant="caption" tone="secondary">
                {thinking}
              </Text>
            </View>
          ) : null}
          {activityGroups.map((group) => (
            <GroupRow key={group.id} group={group} stepById={stepById} reduced={reduced} />
          ))}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

function GroupRow({ group, stepById, reduced }: { group: LiveActivityGroup; stepById: ReadonlyMap<string, LiveStep>; reduced: boolean }) {
  const { spacing, colors } = useTheme();
  const [open, setOpen] = useState(false);
  const pulse = useSharedValue(1);
  const mark = stepMark({ status: group.status });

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
  const childSteps = (group.stepIds ?? []).map((id) => stepById.get(id)).filter((s): s is LiveStep => s !== undefined);
  const firstStep = childSteps[0];
  const singleSubline = group.count <= 1 ? stepDetailSubline(firstStep?.detail) : null;
  const multiExpandable = group.count > 1 && childSteps.length > 0;

  return (
    <View style={{ gap: 3 }}>
      <Pressable
        disabled={!multiExpandable}
        onPress={() => {
          selectionFeedback();
          setOpen((was) => !was);
        }}
        style={[styles.rowStart, { gap: spacing.sm }]}
        accessible
        accessibilityLabel={stepSpoken({ label: group.summary, status: group.status })}
      >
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
          <View style={[styles.row, { gap: 4 }]}>
            <Text variant="footnote" tone={mark === "running" ? "secondary" : "tertiary"} numberOfLines={1} style={styles.shrink}>
              {group.summary}
            </Text>
            {multiExpandable ? <Icon name={open ? "chevron-down" : "chevron-forward"} size={11} color={colors.textTertiary} /> : null}
          </View>
          {singleSubline ? (
            <Text variant="caption" tone="tertiary" numberOfLines={1}>
              {singleSubline}
            </Text>
          ) : null}
        </View>
      </Pressable>

      {open && multiExpandable ? (
        <View style={{ paddingLeft: 12 + spacing.sm, gap: 2 }}>
          {childSteps.map((step) => (
            <Text key={step.id} variant="caption" tone="tertiary" numberOfLines={1}>
              · {step.label}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function SubagentRail({ subagent, nowMs, reduced }: { subagent: LiveSubagent; nowMs: number; reduced: boolean }) {
  const { spacing, colors, radius } = useTheme();
  const [open, setOpen] = useState(false);
  const pulse = useSharedValue(1);
  const running = subagent.status === "running";
  const failed = subagent.status === "failed";
  const elapsed = formatElapsed(subagent.startedAt, subagent.finishedAt ? Date.parse(subagent.finishedAt) : nowMs);

  useEffect(() => {
    if (reduced || !running) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.35, { duration: 680, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 680, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(pulse);
  }, [reduced, running, pulse]);

  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const recent = subagent.recentSteps ?? [];
  const toolCount = subagent.toolCount ?? 0;

  return (
    <Pressable
      onPress={() => {
        if (recent.length === 0) return;
        selectionFeedback();
        setOpen((was) => !was);
      }}
      style={[
        styles.subagentCard,
        {
          backgroundColor: colors.surfaceRaised,
          borderColor: colors.border,
          borderRadius: radius.sm,
          paddingHorizontal: spacing.sm,
          paddingVertical: 6,
          gap: 3,
        },
      ]}
      accessibilityLabel={`Helper ${subagent.role}, ${subagent.status}${subagent.currentStep ? `, ${subagent.currentStep}` : ""}`}
    >
      <View style={[styles.row, { gap: spacing.xs }]}>
        {running ? (
          <Animated.View style={[styles.dot, { backgroundColor: colors.accent }, dotStyle]} />
        ) : failed ? (
          <Text variant="caption" tone="danger" weight="700">
            !
          </Text>
        ) : (
          <Icon name="checkmark" size={12} color={colors.done} />
        )}
        <Text variant="caption" weight="600" numberOfLines={1} style={styles.shrink}>
          {subagent.role}
        </Text>
        {subagent.model ? (
          <View style={[styles.modelPill, { backgroundColor: colors.background, borderRadius: radius.pill }]}>
            <Text variant="caption" tone="tertiary" numberOfLines={1}>
              {subagent.model}
            </Text>
          </View>
        ) : null}
        {elapsed ? (
          <Text variant="caption" tone="tertiary" style={styles.timer}>
            {elapsed}
          </Text>
        ) : null}
      </View>

      {subagent.currentStep || toolCount > 0 ? (
        <View style={[styles.row, { gap: spacing.xs }]}>
          <Text variant="caption" tone="secondary" numberOfLines={1} style={styles.shrink}>
            {subagent.currentStep ?? "Working…"}
          </Text>
          {toolCount > 0 ? (
            <Text variant="caption" tone="tertiary" style={styles.timer}>
              · {toolCount} {toolCount === 1 ? "step" : "steps"}
            </Text>
          ) : null}
        </View>
      ) : null}

      {open && recent.length > 0 ? (
        <View style={{ paddingTop: 2, gap: 2 }}>
          {recent.map((line, index) => (
            <Text key={`${subagent.id}-step-${index}`} variant="caption" tone="tertiary" numberOfLines={1}>
              · {line}
            </Text>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  rowStart: { flexDirection: "row", alignItems: "flex-start" },
  shrink: { flexShrink: 1, minWidth: 0 },
  mark: { width: 12, alignItems: "center", justifyContent: "center" },
  dot: { width: 6, height: 6, borderRadius: 3 },
  timer: { fontVariant: ["tabular-nums"] },
  spineDrawer: { borderLeftWidth: StyleSheet.hairlineWidth },
  subagentCard: { borderWidth: StyleSheet.hairlineWidth },
  modelPill: { paddingHorizontal: 6, paddingVertical: 1 },
});
