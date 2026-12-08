import { useNavigation } from "@react-navigation/native";
import { useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Issue, Plan, RunInfo, RunnerSession } from "@/api";
import { isRunning, shortTitle } from "@/features/sessions/sessionList";
import { parseInstant, relative } from "@/format/time";
import { isMovable } from "@/features/sessions/moveToTask";
import { useMoveToTask, useSessionMenu } from "@/features/sessions/SessionMenu";
import { api } from "@/services";
import { useTheme } from "@/theme";
import { Chip, Icon, Text, type TextTone } from "@/ui";
import { betweenWords, runningLine, stalledWords, type LiveWords } from "./liveWords";
import { isOwnerTask, ownerPillLabel } from "./owner";
import { statusName } from "./model";
import { isPlanless, isTaskLiveRunning, planFraction } from "./plan";
import { countLine, currentPath, isBlocked, nextSteps, planCounts, planSegments, quietMinutes, quietText } from "./planView";
import { SegmentBar, TaskLead } from "./PlanMarks";
import { NO_ONE, noOneOnIt, runRows, sessionsLine, START_IT, workerAtWork } from "./runList";
import { replyNote } from "./taskPage";
import { useMinute } from "./useMinute";

/**
 * The first screen of a task's page while the server keeps plans, so it answers at a glance what's done, what's
 * happening now, what's next and what needs you: its state (and how long it has been quiet), Now, what needs you or what
 * blocks it (a tap goes down to the ask), Next, the estimate, its session (or live worker run) one tap away, how many
 * runs it had (a tap goes down to the list), then the count and the bar. A running task says which session or worker runs
 * it; between turns, what it waits on; an open task with nothing behind it says it is stalled, for how long and what its
 * last session said, with Start it. `watched`: every session that may be its own, for how long it has been quiet.
 */
export function PlanHeader({
  task,
  plan,
  sessions,
  runs,
  watched,
  agentName = "Ember",
  onAsk,
  onSessions,
}: {
  task: Issue;
  plan: Plan;
  sessions: RunnerSession[];
  runs: RunInfo[];
  watched: readonly RunnerSession[];
  agentName?: string;
  onAsk?: () => void;
  /** Goes down to the Sessions list. */
  onSessions?: () => void;
}) {
  const { colors, spacing } = useTheme();
  const minute = useMinute();
  const quiet = quietMinutes(task, watched, minute);
  const noOne = noOneOnIt(task);
  const listed = sessionsLine(runRows(task, runs, sessions, minute), minute);
  const isLiveRunning = isTaskLiveRunning(task);
  const summary = plan.summary;
  const counts = planCounts(plan);
  const empty = isPlanless(plan);
  const now = empty ? null : currentPath(plan);
  const next = nextSteps(plan, 1)[0]?.title ?? null;
  const asked = task.status === "waiting" ? (task.action ?? task.decision?.question ?? null) : null;
  const blocker = isBlocked(task) ? (summary.blocker ?? summary.current?.title ?? null) : null;
  const updated = parseInstant(summary.updated);
  const thread = task.live?.run?.thread;
  const running = sessions.find((s) => s.id === thread) ?? sessions.find((s) => isRunning(s.status));
  // A live worker run is the session at work when no runner session runs; else the newest session.
  const worker = running ? null : workerAtWork(task, runs, minute);
  const session = running ?? (worker ? undefined : sessions[0]);
  const fraction = planFraction({ ...summary, done: counts.done, total: counts.total });
  // The state in its colour; what its last turn said (or whose turn it was) on a muted line under it.
  const words: LiveWords = noOne
    ? (stalledWords(task, watched, minute) ?? { state: NO_ONE, quote: null })
    : (betweenWords(task, watched) ?? { state: runningLine(task) ?? statusName(task), quote: null });
  return (
    <View style={{ gap: spacing.sm }}>
      <Fact label="Owner">
        <View style={[styles.line, { gap: spacing.sm, flexWrap: "wrap" }]}>
          <Chip
            label={ownerPillLabel(task.owner, agentName)}
            tone={isOwnerTask(task) ? "working" : "muted"}
            icon={isOwnerTask(task) ? "person-outline" : "flame-outline"}
          />
          {task.status === "waiting" ? <Chip label="Needs you" tone="needsYou" strong icon="hand-left" /> : null}
        </View>
      </Fact>
      <Fact label="State">
        <View style={{ gap: spacing.xs }}>
          <View style={[styles.line, { gap: spacing.xs }]}>
            <TaskLead task={task} />
            <Text
              variant="callout"
              tone={noOne ? "danger" : "primary"}
              weight={noOne ? "600" : undefined}
              numberOfLines={words.quote ? 1 : 2}
              style={styles.shrink}
            >
              {words.state}
            </Text>
            {quiet != null ? (
              <View
                style={[styles.line, { gap: 3, marginLeft: spacing.sm }]}
                accessible
                accessibilityLabel={`quiet for ${quietText(quiet)}`}
              >
                <Icon name="time-outline" size={14} color={colors.textSecondary} />
                <Text variant="footnote" tone="secondary">{`quiet ${quietText(quiet)}`}</Text>
              </View>
            ) : null}
          </View>
          {words.quote ? (
            <Text variant="footnote" tone="secondary" numberOfLines={1} style={{ marginLeft: spacing.xl }}>
              {words.quote}
            </Text>
          ) : null}
          {/* On a line of its own, under how it stalled. */}
          {noOne ? <StartIt task={task.id} agentName={agentName} /> : null}
        </View>
      </Fact>
      <Fact
        label="Now"
        value={now ?? (empty ? "No plan yet" : "Nothing being worked on")}
        tone={now ? "primary" : "tertiary"}
        weight={now ? "600" : undefined}
      />
      {asked ? (
        <Fact label="Needs you" value={asked} tone="needsYou" weight="600" onPress={onAsk} />
      ) : blocker ? (
        <Fact label="Blocked" value={blocker} tone="danger" onPress={onAsk} />
      ) : null}
      {next ? <Fact label="Next" value={next} tone="secondary" /> : null}
      {summary.eta && counts.done < counts.total ? (
        <Fact label="ETA" value={[summary.eta, updated ? `updated ${relative(updated)}` : null].filter(Boolean).join(" · ")} />
      ) : null}
      {session ? <SessionLine session={session} task={task.id} /> : worker ? <WorkerLine {...worker} agentName={agentName} /> : null}
      {listed ? <Fact label="Runs" value={listed} tone="secondary" onPress={onSessions} /> : null}
      {!empty && fraction !== null ? (
        <View style={{ gap: spacing.xs, paddingTop: spacing.xs }}>
          <View style={styles.line}>
            <Text variant="callout" weight="600" style={styles.fill}>
              {countLine(plan)}
            </Text>
            <Text variant="footnote" tone="secondary">{`${Math.round(fraction * 100)}%`}</Text>
          </View>
          <SegmentBar
            segments={planSegments(plan, isLiveRunning)}
            fraction={fraction}
            blocked={blocker != null}
            height={6}
            label={countLine(plan)}
          />
        </View>
      ) : null}
    </View>
  );
}

/**
 * The session at work, one tap away: its title, when it last moved, Open session; beside it a visible Move… (a server
 * that keeps plans, a session it can move), which a long press on the line offers too. The picker leaves out this
 * page's task as well as the session's own.
 */
function SessionLine({ session, task }: { session: RunnerSession; task: number }) {
  const { colors, spacing } = useTheme();
  const navigation = useNavigation();
  const move = useMoveToTask();
  const moving = { ...session, tasks: session.tasks?.includes(task) ? session.tasks : [...(session.tasks ?? []), task] };
  const menu = useSessionMenu(moving, move);
  const at = parseInstant(session.updatedAt);
  const name = shortTitle(session.title);
  return (
    <View style={[styles.line, { gap: spacing.sm }]}>
      <Pressable
        {...menu.press}
        onPress={() => navigation.navigate("Session", { id: session.id, title: name, transcript: true })}
        accessibilityRole="button"
        accessibilityLabel={`Open session ${name}`}
        hitSlop={6}
        style={[styles.line, styles.shrink, { gap: spacing.xs }]}
      >
        <Icon name="terminal-outline" size={14} color={colors.textTertiary} />
        <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.shrink}>
          {[name, at ? `updated ${relative(at)}` : null].filter(Boolean).join(" · ")}
        </Text>
        <Text variant="footnote" tone="accent" weight="600">
          {" · Open session ›"}
        </Text>
      </Pressable>
      {move && isMovable(session.id) ? (
        <Pressable onPress={() => move(moving)} accessibilityRole="button" accessibilityLabel={`Move ${name} to another task`} hitSlop={6}>
          <Text variant="footnote" tone="accent" weight="600">
            Move…
          </Text>
        </Pressable>
      ) : null}
      {menu.sheet}
    </View>
  );
}

/** A live worker run at work, one tap from its transcript: "Ember's worker · started 5 min ago · Open session". */
function WorkerLine({ session, line, agentName }: { session: string; line: string; agentName: string }) {
  const { colors, spacing } = useTheme();
  const navigation = useNavigation();
  return (
    <Pressable
      onPress={() => navigation.navigate("Session", { id: session, title: `${agentName}'s worker`, transcript: true })}
      accessibilityRole="button"
      accessibilityLabel={`Open session: ${line}`}
      hitSlop={6}
      style={[styles.line, styles.shrink, { gap: spacing.xs }]}
    >
      <Icon name="terminal-outline" size={14} color={colors.textTertiary} />
      <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.shrink}>
        {line}
      </Text>
      <Text variant="footnote" tone="accent" weight="600">
        {" · Open session ›"}
      </Text>
    </Pressable>
  );
}

/**
 * Start it, on an open task with nothing behind it: sends the task "Start it", so its worker starts (or Emberhut carries
 * it on), and says where it went.
 */
function StartIt({ task, agentName }: { task: number; agentName: string }) {
  const { spacing } = useTheme();
  const start = useMutation({ mutationFn: () => api.tasks.message(task, { text: START_IT, files: [] }) });
  const said = start.isSuccess ? replyNote(start.data) : start.isError ? `Not sent: ${start.error.message}` : null;
  return (
    <View style={[styles.line, styles.shrink, { gap: spacing.sm, marginLeft: spacing.xl }]}>
      {said ? (
        <Text variant="footnote" tone="secondary" numberOfLines={2} style={styles.shrink}>
          {said}
        </Text>
      ) : (
        <Pressable
          onPress={() => start.mutate()}
          disabled={start.isPending}
          accessibilityRole="button"
          accessibilityLabel="Start it"
          accessibilityHint={`Asks ${agentName} to start on this task now`}
          accessibilityState={{ busy: start.isPending }}
          hitSlop={8}
        >
          <Text variant="footnote" tone="accent" weight="600">
            {start.isPending ? "Starting…" : `${START_IT} ›`}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** One line of the header: a label on the left, what it says on the right. */
function Fact({
  label,
  value,
  tone = "primary",
  weight,
  onPress,
  children,
}: {
  label: string;
  value?: string;
  tone?: TextTone;
  weight?: "600";
  onPress?: () => void;
  children?: ReactNode;
}) {
  const { spacing } = useTheme();
  const body = children ?? (
    <Text variant="callout" tone={tone} weight={weight} numberOfLines={2} style={styles.fill}>
      {value}
      {onPress ? " ↓" : ""}
    </Text>
  );
  const style = [styles.line, { gap: spacing.md, alignItems: "flex-start" as const }];
  const head = (
    <Text variant="callout" tone="secondary" style={styles.label}>
      {label}
    </Text>
  );
  if (onPress)
    return (
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value ?? ""}. Go to it`} style={style}>
        {head}
        {body}
      </Pressable>
    );
  return (
    <View
      style={style}
      accessible={children === undefined}
      accessibilityLabel={children === undefined ? `${label}: ${value ?? ""}` : undefined}
    >
      {head}
      <View style={styles.fill}>{body}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center" },
  label: { width: 84 },
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
});
