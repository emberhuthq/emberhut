import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { useLayoutEffect } from "react";
import { Pressable, RefreshControl, SectionList, StyleSheet, View } from "react-native";
import type { AgentNow, RunnerSession, ExternalThread } from "@/api";
import { machineLabel } from "@/features/machines/machineNames";
import { useMachineNames } from "@/features/machines/useMachineNames";
import { usePrefs } from "@/state/hooks";
import { useEmberhutState } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, EmptyState, Icon, Loading, Screen, Text, usePullRefresh } from "@/ui";
import { SessionFilterBar } from "./SessionFilterBar";
import { isFiltered } from "./sessionFilters";
import { agentsByTask, groupSessions, isRunning, shortTitle } from "./sessionList";
import { useMoveToTask } from "./SessionMenu";
import { AgentRow, RecentRow, RunningRow, ExternalThreadRow } from "./SessionRows";

type Entry =
  | { kind: "agent"; agent: AgentNow; alone: boolean }
  | { kind: "running"; session: RunnerSession; noTask: boolean }
  | { kind: "external"; thread: ExternalThread }
  | { kind: "recent"; session: RunnerSession; noTask: boolean };

interface Group {
  key: string;
  title: string;
  /** A green count: what runs in it. */
  count: number;
  /** A task's group: its header opens the task. */
  task?: number;
  data: Entry[];
}

/**
 * Every room's sessions: the agents working on your tasks, then the sessions (yours and Emberhut's) by the task they work on
 * (a task's header opens it; a task with something running first), then those on no task, each marked "No task" with Move
 * to task…, then external threads still running. New session at the top. A tab of its own, or a page from More while
 * the server keeps task plans: only its header comes from where it's shown.
 */
export function SessionsScreen({
  navigation: header,
}: {
  navigation: { setOptions: (options: Partial<NativeStackNavigationOptions>) => void };
}) {
  const navigation = useNavigation();
  const { colors, spacing } = useTheme();
  const room = usePrefs((s) => s.room);
  const filter = usePrefs((s) => s.sessionFilter);
  const setFilter = usePrefs((s) => s.setSessionFilter);
  const state = useEmberhutState(room);
  const names = useMachineNames();
  const { refreshing, onRefresh } = usePullRefresh(state.refetch);
  const move = useMoveToTask();

  useLayoutEffect(() => {
    header.setOptions({
      headerRight: () => (
        <Pressable
          onPress={() => navigation.navigate("NewSession")}
          accessibilityRole="button"
          accessibilityLabel="New session"
          hitSlop={8}
          style={{ marginRight: spacing.lg }}
        >
          <Icon name="add" size={26} color={colors.text} />
        </Pressable>
      ),
    });
  }, [header, navigation, colors.text, spacing.lg]);

  if (state.data === undefined) return <Loading label="Reaching Emberhut" />;
  const groups = groupSessions(state.data, filter, names);
  const external = groups.external;
  const filtered = isFiltered(filter);
  const rows = (running: RunnerSession[], rest: RunnerSession[], noTask: boolean): Entry[] => [
    ...running.map((session): Entry => ({ kind: "running", session, noTask })),
    ...rest.map((session): Entry => ({ kind: "recent", session, noTask })),
  ];
  const noTaskRunning = groups.noTask.filter((s) => isRunning(s.status));
  const sections: Group[] = [
    {
      key: "agents",
      title: "Working now",
      count: groups.agents.length,
      data: agentsByTask(groups.agents).flatMap((group) =>
        group.map((agent): Entry => ({ kind: "agent", agent, alone: !group.some((a) => a.lead) })),
      ),
    },
    ...groups.byTask.map((g): Group => ({
      key: `task-${g.task}`,
      title: g.title ? `${g.key} ${g.title}` : g.key,
      count: g.running.length,
      task: g.task,
      data: rows(g.running, g.rest, false),
    })),
    {
      key: "no-task",
      title: "No task",
      count: noTaskRunning.length,
      data: rows(
        noTaskRunning,
        groups.noTask.filter((s) => !isRunning(s.status)),
        true,
      ),
    },
    { key: "external", title: "External threads", count: 0, data: external.map((thread): Entry => ({ kind: "external", thread })) },
  ].filter((s) => s.data.length > 0);

  const open = (s: RunnerSession) => navigation.navigate("Session", { id: s.id, title: shortTitle(s.title) });

  return (
    <Screen padded={false} underBars>
      <SectionList
        // Under the see-through bars iOS insets the list itself, so the large title shrinks as it scrolls.
        contentInsetAdjustmentBehavior="automatic"
        sections={sections}
        keyExtractor={(e) => (e.kind === "agent" ? e.agent.id : e.kind === "external" ? `external-${e.thread.id}` : e.session.id)}
        renderItem={({ item }) => {
          switch (item.kind) {
            case "agent":
              return (
                <AgentRow
                  agent={item.agent}
                  alone={item.alone}
                  onOpen={
                    item.agent.viewer
                      ? () => navigation.navigate("Session", { id: item.agent.viewer!, title: item.agent.title ?? item.agent.key })
                      : undefined
                  }
                />
              );
            case "running":
              return <RunningRow session={item.session} onOpen={() => open(item.session)} onMove={move} noTask={item.noTask} />;
            case "external":
              return <ExternalThreadRow thread={item.thread} place={machineLabel(names, item.thread.machine)} />;
            case "recent":
              return <RecentRow session={item.session} onOpen={() => open(item.session)} onMove={move} noTask={item.noTask} />;
          }
        }}
        renderSectionHeader={({ section }) => {
          const task = section.task;
          return (
            <Pressable
              onPress={task !== undefined ? () => navigation.navigate("Task", { id: task }) : undefined}
              disabled={task === undefined}
              accessibilityRole={task !== undefined ? "button" : "header"}
              accessibilityLabel={`${section.title}${section.count > 0 ? `, ${section.count} running` : ""}`}
              accessibilityHint={task !== undefined ? "Opens the task" : undefined}
              style={({ pressed }) => [
                styles.header,
                {
                  gap: spacing.sm,
                  paddingHorizontal: spacing.lg,
                  paddingTop: spacing.lg,
                  paddingBottom: spacing.sm,
                  backgroundColor: colors.background,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <Text
                variant="footnote"
                tone={section.key === "no-task" ? "warning" : "secondary"}
                weight="600"
                numberOfLines={1}
                style={task !== undefined ? styles.shrink : undefined}
              >
                {section.title}
              </Text>
              {section.count > 0 && (
                <Text variant="caption" weight="700" tone="done">
                  {section.count}
                </Text>
              )}
              {task !== undefined ? <Icon name="chevron-forward" size={13} color={colors.textTertiary} /> : null}
            </Pressable>
          );
        }}
        renderSectionFooter={({ section }) =>
          section.key === "external" ? (
            <Text variant="caption" tone="tertiary" style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.xs }}>
              {"Read only: these finish in the app that started them. New work runs on Emberhut's runner."}
            </Text>
          ) : null
        }
        ItemSeparatorComponent={() => <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
        ListHeaderComponent={
          filtered || sections.length > 0 ? <SessionFilterBar filter={filter} picks={groups.picks} onChange={setFilter} /> : undefined
        }
        ListFooterComponent={
          filtered && groups.hidden > 0 && sections.length > 0 ? (
            <Pressable onPress={() => setFilter({})} accessibilityRole="button" style={{ padding: spacing.lg }}>
              <Text variant="footnote" tone="secondary">{`${groups.hidden} more hidden by the filter · Show all`}</Text>
            </Pressable>
          ) : undefined
        }
        ListEmptyComponent={
          filtered ? (
            <EmptyState
              icon="funnel-outline"
              title="Nothing matches the filter"
              message={`${groups.hidden} hidden by it.`}
              action={<Button label="Show all" onPress={() => setFilter({})} />}
            />
          ) : (
            <EmptyState
              icon="terminal-outline"
              title="No sessions yet"
              message="Open Claude Code on one of your machines and talk to it yourself. Emberhut's project work shows here too."
              action={<Button label="New session" onPress={() => navigation.navigate("NewSession")} />}
            />
          )
        }
        contentContainerStyle={{ paddingBottom: spacing.xl }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ header: { flexDirection: "row", alignItems: "center" }, shrink: { flexShrink: 1 } });
