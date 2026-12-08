import { useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Issue, RunInfo, RunnerSession } from "@/api";
import { useMoveToTask, useSessionMenu, type MoveTo } from "@/features/sessions/SessionMenu";
import { StatusMark } from "@/features/sessions/StatusMark";
import { sessionStatusText, shortTitle } from "@/features/sessions/sessionList";
import { useTheme, type Palette } from "@/theme";
import { Icon, ListRow, Section, Text } from "@/ui";
import { taskSessions } from "./plan";
import { runRows, sessionsLine, unlistedSessions, type RunPhase, type RunRow } from "./runList";
import { useMinute } from "./useMinute";

/** How many runs show before Show all. */
const shownRuns = 6;

const phaseColors: Record<RunPhase, keyof Palette> = {
  running: "warning",
  finished: "done",
  stopped: "textTertiary",
  failed: "danger",
  lost: "danger",
};

/**
 * Every run of work on the task while the server keeps plans, under Sessions, whether or not anything runs now: the
 * heading says how many and when the last one finished ("2 · last finished 27 Nov"), and each run its state, account,
 * start and end, and Open: its transcript (a worker's too), else its sheet with what it was asked and what it answered. A
 * long press on a runner session's run offers Move to task…. The task's sessions no run names follow, as before.
 */
export function TaskRuns({ task, runs, sessions }: { task: Issue; runs: RunInfo[]; sessions: RunnerSession[] }) {
  const move = useMoveToTask();
  const now = useMinute();
  const [all, setAll] = useState(false);
  const rows = runRows(task, runs, sessions, now);
  const shown = all ? rows : rows.slice(0, shownRuns);
  const line = sessionsLine(rows, now);
  return (
    <Section
      title="Runs on devices"
      action={
        line ? (
          <Text variant="footnote" tone="secondary">
            {line}
          </Text>
        ) : undefined
      }
    >
      {shown.map((row) => (
        <TaskRunRow key={`run-${row.run.id}`} row={row} task={task} sessions={sessions} move={move} />
      ))}
      {rows.length > shown.length ? (
        <ListRow key="all" title={`Show all ${rows.length}`} onPress={() => setAll(true)} opens={false} />
      ) : null}
      {taskSessions(unlistedSessions(rows, sessions)).map((s) => (
        <TaskSessionRow key={s.id} session={s} move={move} />
      ))}
    </Section>
  );
}

function TaskRunRow({ row, task, sessions, move }: { row: RunRow; task: Issue; sessions: RunnerSession[]; move: MoveTo | undefined }) {
  const { colors, spacing } = useTheme();
  const navigation = useNavigation();
  const id = row.opens.kind === "session" ? row.opens.id : "";
  const listed = sessions.find((s) => s.id === id);
  const menu = useSessionMenu(listed ?? { id, title: row.who, tasks: [task.id] }, row.movable ? move : undefined);
  const open = () =>
    row.opens.kind === "session"
      ? navigation.navigate("Session", { id: row.opens.id, title: row.who, transcript: true })
      : navigation.navigate("TaskRun", { task: task.id, run: row.run.id });
  return (
    <>
      <Pressable
        {...menu.press}
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`Open ${row.who}, ${row.line}`}
        accessibilityHint={row.opens.kind === "session" ? "Opens its transcript" : "Shows what it was asked and what it answered"}
        style={({ pressed }) => [
          styles.line,
          {
            gap: spacing.md,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
          },
        ]}
      >
        <View
          style={[
            styles.dot,
            { borderColor: colors[phaseColors[row.phase]] },
            row.phase === "running" ? { backgroundColor: colors.warning } : null,
          ]}
        />
        <View style={styles.fill}>
          <Text numberOfLines={1}>{row.who}</Text>
          <Text variant="footnote" tone="secondary" numberOfLines={2}>
            {row.line}
          </Text>
        </View>
        <Text variant="footnote" tone="accent" weight="600">
          Open
        </Text>
        <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
      </Pressable>
      {menu.sheet}
    </>
  );
}

function TaskSessionRow({ session: s, move }: { session: RunnerSession; move: MoveTo | undefined }) {
  const { colors, spacing } = useTheme();
  const navigation = useNavigation();
  const menu = useSessionMenu(s, move);
  return (
    <>
      <Pressable
        {...menu.press}
        onPress={() => navigation.navigate("Session", { id: s.id, title: shortTitle(s.title), transcript: true })}
        accessibilityRole="button"
        accessibilityLabel={`Open session ${shortTitle(s.title)}, ${sessionStatusText(s.status)}`}
        style={({ pressed }) => [
          styles.line,
          {
            gap: spacing.md,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
          },
        ]}
      >
        <StatusMark status={s.status} />
        <View style={styles.fill}>
          <Text numberOfLines={1}>{shortTitle(s.title)}</Text>
          <Text variant="footnote" tone="secondary" numberOfLines={1}>
            {[s.doing ?? sessionStatusText(s.status), s.place].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <Text variant="footnote" tone="accent" weight="600">
          Open session
        </Text>
        <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
      </Pressable>
      {menu.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center" },
  fill: { flex: 1, gap: 2 },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
});
