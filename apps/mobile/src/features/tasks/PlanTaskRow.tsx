import { useNavigation } from "@react-navigation/native";
import { memo } from "react";
import { StyleSheet, View, Pressable } from "react-native";
import type { Issue } from "@/api";
import { openTask, resolveThreadRoom } from "@/navigation/openTask";
import { actionsStore, prefsStore } from "@/services";
import { useEmberhutState } from "@/state/queries";
import { minTap, useTheme } from "@/theme";
import { Icon, Text, type TextTone } from "@/ui";
import { ownerPillLabel } from "./locus";
import { isMine } from "./model";
import { currentLine, isEmptyPlan, isRunningTask, isTaskLiveRunning, planFraction, planTicks } from "./plan";
import { isBlocked, quietText, summarySegments, taskRowKey } from "./planView";
import { spokenWords, type LiveWords } from "./liveWords";
import { SegmentBar, TaskLead } from "./PlanMarks";

/** The colour of a row's live line: amber while it runs, red once stalled, quiet between turns. */
function liveTone(task: Issue): TextTone {
  const state = task.live?.state;
  if (state === "stalled") return "danger";
  return state === "running" ? "warning" : "secondary";
}

/** A task's one line under its title while the server keeps plans, and how it reads. */
function detailOf(task: Issue): { text: string; tone: TextTone; weight?: "600" } {
  const summary = task.plan;
  if (task.status === "waiting")
    return { text: `Waiting on you: ${task.action ?? task.decision?.question ?? "your answer"}`, tone: "needsYou", weight: "600" };
  if (summary && isBlocked(task)) {
    const line = currentLine(summary);
    return { text: line.kind === "blocked" ? line.text : `Blocked: ${summary.blocker ?? ""}`, tone: "danger" };
  }
  if (!summary || isEmptyPlan(summary))
    return {
      text: task.live?.state === "queued" ? "Queued · No plan yet" : task.live?.state === "running" ? "No plan yet" : "To do · No plan yet",
      tone: "tertiary",
    };
  const line = currentLine(summary);
  if (task.live?.state === "queued") return { text: `Queued · ${line.text}`, tone: "secondary" };
  return { text: line.kind === "none" ? "Not started" : line.text, tone: "secondary" };
}

interface PlanTaskRowProps {
  task: Issue;
  project?: string | null;
  /** Its parent, named, when it shows out from under it (a subtask at work, under Running). */
  under?: string | null;
  /** Minutes with neither its plan nor its session moving, once it's quiet. */
  quiet?: number | null;
  /** What goes on now (liveWords.ts liveRowWords): which one runs it, what it waits on between turns, how it stalled. */
  live?: LiveWords | null;
  /** Agent display name used in locus labels ("With <AgentName>"). */
  agentName?: string;
  /** Whether to show the task's ownership label ("My Task" / "With <AgentName>") beside its project. */
  showOwner?: boolean;
}

/**
 * A task in the Tasks list while the server keeps plans: its mark (the spinner while a run goes, the red mark when
 * blocked, the ember dot when it waits on you), the title whole, the step it is on or what blocks it with how long it has
 * been quiet, then the plan's bar with its ticks. `quiet`: minutes with neither its plan nor its session moving.
 */
function PlanTaskRowView({
  task,
  project,
  under = null,
  quiet = null,
  live = null,
  agentName = "Ember",
  showOwner = false,
}: PlanTaskRowProps) {
  const { colors, spacing } = useTheme();
  const navigation = useNavigation();
  const emberhut = useEmberhutState();
  const summary = task.plan;
  const detail = detailOf(task);
  const planned = summary && !isEmptyPlan(summary) ? summary : null;
  // The bar once something is done or a run is going; before that the ticks sit on the line above, quietly.
  const bar = planned != null && (planned.done > 0 || isRunningTask(task));
  const tickable = isMine(task) && task.status === "todo" && !task.sub;
  const ownerTag = showOwner ? ownerPillLabel(task.owner, agentName) : null;
  const caption = [project, ownerTag].filter(Boolean).join(" · ");
  const state =
    task.status === "waiting"
      ? "waiting on you"
      : task.live?.state === "running"
        ? "running"
        : task.live?.state === "queued"
          ? "queued"
          : "open";
  const label = [
    task.title,
    under,
    live ? spokenWords(live) : state,
    detail.text,
    quiet != null ? `quiet for ${quietText(quiet)}` : null,
    planned ? `${planned.done} of ${planned.total} steps done` : null,
    caption || null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Pressable
      onPress={() =>
        openTask(navigation, prefsStore.getState().setRoom, task.id, resolveThreadRoom(emberhut.data, task.id, task.threadRoom))
      }
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens the task"
      style={({ pressed }) => [
        styles.row,
        {
          gap: spacing.md,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
          backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
        },
      ]}
    >
      {tickable ? (
        <Pressable
          onPress={() => actionsStore.getState().markDone(task.id)}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Mark ${task.title} done`}
          style={styles.tickLead}
        >
          <Icon name="ellipse-outline" size={20} color={colors.textSecondary} />
        </Pressable>
      ) : (
        <TaskLead task={task} />
      )}
      <View style={styles.text}>
        {under ? (
          <Text variant="caption" tone="tertiary" numberOfLines={1}>
            {under}
          </Text>
        ) : null}
        <Text numberOfLines={2}>{task.title}</Text>
        <View style={[styles.line, { gap: spacing.sm }]}>
          <Text variant="footnote" tone={detail.tone} weight={detail.weight} numberOfLines={1} style={styles.fill}>
            {detail.text}
          </Text>
          {planned && !bar ? (
            <Text variant="footnote" tone="secondary" style={styles.ticks}>
              {planTicks(planned)}
            </Text>
          ) : null}
          {quiet != null ? (
            <View style={[styles.line, { gap: 3 }]}>
              <Icon name="time-outline" size={13} color={colors.textSecondary} />
              <Text variant="footnote" tone="secondary">{`quiet ${quietText(quiet)}`}</Text>
            </View>
          ) : null}
        </View>
        {live ? (
          // One line: the state in its colour, then what its last turn said (or whose turn it was) muted, cut with "…".
          <Text variant="footnote" tone={liveTone(task)} weight={task.live?.state === "stalled" ? "600" : undefined} numberOfLines={1}>
            {live.state}
            {live.quote ? (
              <Text variant="footnote" tone="secondary" weight="400">
                {` · ${live.quote}`}
              </Text>
            ) : null}
          </Text>
        ) : null}
        {caption ? (
          <Text variant="caption" tone={ownerTag && !project && isMine(task) ? "accent" : "tertiary"} numberOfLines={1}>
            {caption}
          </Text>
        ) : null}
        {planned && bar ? (
          <View style={[styles.line, { gap: spacing.sm, marginTop: spacing.xs }]}>
            <SegmentBar
              segments={summarySegments(planned, isTaskLiveRunning(task))}
              fraction={planFraction(planned) ?? 0}
              blocked={isBlocked(task)}
              label={`${planned.done} of ${planned.total} steps done`}
            />
            <Text variant="footnote" tone="secondary" style={styles.ticks}>
              {planTicks(planned)}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Drawn again only when what it shows changed: with a couple of hundred tasks, a new state redraws only the ones that moved. */
export const PlanTaskRow = memo(
  PlanTaskRowView,
  (a, b) =>
    a.project === b.project &&
    a.under === b.under &&
    a.quiet === b.quiet &&
    a.agentName === b.agentName &&
    a.showOwner === b.showOwner &&
    a.live?.state === b.live?.state &&
    a.live?.quote === b.live?.quote &&
    (a.task === b.task || taskRowKey(a.task) === taskRowKey(b.task)),
);

const styles = StyleSheet.create({
  row: { minHeight: minTap, flexDirection: "row", alignItems: "flex-start" },
  tickLead: { width: 18, height: 22, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, gap: 2 },
  line: { flexDirection: "row", alignItems: "center" },
  fill: { flex: 1 },
  ticks: { fontVariant: ["tabular-nums"], minWidth: 28, textAlign: "right" },
});
