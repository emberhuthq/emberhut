import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { Issue, Plan, TaskArtifact, ThreadMeta } from "@/api";
import { copyDraftFor } from "@/features/tasks/copyDraft";
import { DecisionBlock } from "@/features/tasks/Decision";
import { isPlanless, isTaskLiveRunning, planFraction } from "@/features/tasks/plan";
import { PlanChecklist } from "@/features/tasks/PlanChecklist";
import { SegmentBar } from "@/features/tasks/PlanMarks";
import { countLine, isBlocked, planCounts, planSegments } from "@/features/tasks/planView";
import { isServerPath } from "@/api";
import { actionsStore } from "@/services";
import { useTask } from "@/state/queries";
import { useTheme } from "@/theme";
import { Chip, Icon, Text } from "@/ui";

export interface TaskThreadBarProps {
  thread: ThreadMeta;
  stateIssue?: Issue;
  onStop: () => void;
  onOpenTask: () => void;
  onOpenFile: (artifact: TaskArtifact) => void;
  onHeightChange?: (height: number) => void;
}

/**
 * Pinned top bar inside a Slack-style task thread: live plan progress & tickable steps,
 * changed-file / artifact chips, inline DecisionBlock ask card when waiting, and Stop button.
 */
export function TaskThreadBar({ thread, stateIssue, onStop, onOpenTask, onOpenFile, onHeightChange }: TaskThreadBarProps) {
  const { colors, spacing } = useTheme();
  const [expanded, setExpanded] = useState(true);
  const page = useTask(thread.task, thread.running === true);
  const full = page.data;
  const task: Issue | undefined = stateIssue ? { ...stateIssue, artifacts: stateIssue.artifacts ?? full?.artifacts } : full;
  const isLiveRunning = isTaskLiveRunning(task);
  const plan: Plan | null = full?.fullPlan ?? (task?.plan ? { steps: [], summary: task.plan } : null);
  const summary = plan?.summary ?? task?.plan ?? null;
  const counts = plan ? planCounts(plan) : null;
  const segments = plan && !isPlanless(plan) ? planSegments(plan, isLiveRunning) : null;
  const fraction = counts ? (planFraction({ done: counts.done, total: counts.total }) ?? 0) : summary ? (planFraction(summary) ?? 0) : 0;
  const line = plan ? countLine(plan) : "Plan loading…";
  const decision = task?.status === "waiting" ? (task.decision ?? null) : null;
  const artifacts = task?.artifacts ?? [];

  return (
    <View
      onLayout={(e) => onHeightChange?.(e.nativeEvent.layout.height)}
      style={[
        styles.container,
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.border,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          gap: spacing.xs + 2,
        },
      ]}
    >
      <View style={[styles.row, { gap: spacing.sm }]}>
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={expanded ? "Collapse plan steps" : "Expand plan steps"}
          style={[styles.row, styles.fill, { gap: spacing.xs }]}
        >
          <Icon name={expanded ? "chevron-down" : "chevron-forward"} size={14} color={colors.textSecondary} />
          <Text variant="footnote" weight="600" numberOfLines={1} style={styles.fill}>
            {line}
          </Text>
        </Pressable>
        {thread.running === true && (
          <Pressable
            onPress={onStop}
            accessibilityRole="button"
            accessibilityLabel="Stop worker"
            style={({ pressed }) => [
              styles.pill,
              { backgroundColor: colors.statusErrorBg, paddingHorizontal: spacing.sm, opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Text variant="caption" weight="600" style={{ color: colors.statusErrorText }}>
              Stop
            </Text>
          </Pressable>
        )}
        <Pressable
          onPress={onOpenTask}
          accessibilityRole="button"
          accessibilityLabel="Task details"
          style={({ pressed }) => [
            styles.pill,
            { backgroundColor: colors.surfaceRaised, paddingHorizontal: spacing.sm, opacity: pressed ? 0.65 : 1 },
          ]}
        >
          <Text variant="caption" weight="600" tone="accent">
            Details
          </Text>
        </Pressable>
      </View>
      {summary ? <SegmentBar segments={segments} fraction={fraction} blocked={task ? isBlocked(task) : false} label={line} /> : null}
      {expanded && (
        <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled>
          <View style={{ gap: spacing.sm, paddingTop: spacing.xs }}>
            {plan ? <PlanChecklist plan={plan} running={isLiveRunning} /> : null}
            {artifacts.length > 0 && (
              <View style={[styles.chips, { gap: spacing.xs }]}>
                {artifacts.slice(0, 6).map((a) => {
                  const openable = isServerPath(a.url);
                  return (
                    <Pressable
                      key={a.id}
                      onPress={openable ? () => onOpenFile(a) : undefined}
                      disabled={!openable}
                      accessibilityRole={openable ? "button" : undefined}
                      accessibilityLabel={openable ? `Open ${a.name}` : a.name}
                    >
                      <Chip label={a.name} icon="document-outline" />
                    </Pressable>
                  );
                })}
              </View>
            )}
            {decision && task ? (
              <DecisionBlock
                decision={decision}
                updated={task.updated}
                artifacts={artifacts}
                onAnswer={(choice) => {
                  copyDraftFor(choice, decision);
                  actionsStore.getState().decide(task.id, choice);
                }}
              />
            ) : null}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { borderBottomWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: "row", alignItems: "center" },
  fill: { flex: 1 },
  pill: { paddingVertical: 4, borderRadius: 999 },
  chips: { flexDirection: "row", flexWrap: "wrap" },
});
