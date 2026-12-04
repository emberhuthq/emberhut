import { useNavigation } from "@react-navigation/native";
import type { ReactNode } from "react";
import { ActivityIndicator, RefreshControl, SectionList, StyleSheet, View } from "react-native";
import type { EmberhutState, Issue, RunnerSession } from "@/api";
import { needsLineText, subtasksNote, type NeedsSummary } from "@/features/needsYou/model";
import { useMoveToTask } from "@/features/sessions/SessionMenu";
import { allSessions } from "@/features/sessions/sessionList";
import { useTheme } from "@/theme";
import { Button, Chip, SectionHeading, Text, type ChipTone } from "@/ui";
import { filterIssuesByLocus, taskLocusCounts, type TaskLocus } from "./locus";
import { AgentStatusBanner, NeedsSummaryRow } from "./LocusBar";
import { tasklessSessions } from "./plan";
import { liveRowWords } from "./liveWords";
import { planGroups, planLists, quietMinutes, sectionLists, sectionTitles, underLine, type PlanGroup } from "./planView";
import { PlanTaskRow } from "./PlanTaskRow";
import { SessionItemRow } from "./SessionItemRow";
import { useMinute } from "./useMinute";

type Entry = { kind: "task"; task: Issue } | { kind: "session"; session: RunnerSession };

const titles: Record<PlanGroup["key"], string> = {
  ...sectionTitles,
  sessions: "Sessions with no task",
};

const tones: Partial<Record<PlanGroup["key"], ChipTone>> = { needs_you: "needsYou", blocked: "danger", running: "running" };

interface Group {
  key: string;
  title: string;
  tone: ChipTone;
  /** The count beside the title; the group's rows when none. */
  count?: number;
  /** After the count, quieter: "+7 in subtasks". */
  note?: string;
  footer?: string;
  data: Entry[];
}

/** A filtered list (a view, the filter's pills, an order of its own): the server's answer to it. */
export interface NarrowedList {
  tasks: Issue[];
  /** How many the filter keeps in all (the list shows at most the query's limit). */
  total: number;
  /** Above the sections: how many it keeps, and in what order ("6 tasks · by last update"). */
  line: string;
  loading: boolean;
  error: string | null;
}

/**
 * The Tasks list while the server keeps plans, as a virtualized list (a couple of hundred tasks draw only what's on
 * screen): `header` (the title's line, the search, the views and the filter's pills), the row to what needs you (the
 * server's one count, the tab's badge), then the open tasks in their sections by where each stands (Needs you, Blocked,
 * Running, Waiting on others, Idle, Not started; each task in one), the sessions running with no task under Running and
 * the other sessions with no task after, so nothing that ran leaves the list; `footer` last (the archived tasks).
 * `narrowed`: a view or a filter's answer in place of the board. `found`: a search's results, in place of both.
 */
export function PlanTaskList({
  state,
  gone,
  header,
  found,
  footer,
  needs,
  narrowed,
  locus = "all",
  agentName = "Ember",
  onResetLocus,
  refreshing,
  onRefresh,
}: {
  state: EmberhutState;
  gone: ReadonlySet<number>;
  header: ReactNode;
  found: ReactNode | null;
  footer: ReactNode;
  needs: NeedsSummary;
  narrowed: NarrowedList | null;
  locus?: TaskLocus;
  agentName?: string;
  onResetLocus?: () => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const navigation = useNavigation();
  // Moved on each minute: an unchanged state draws nothing again, and a quiet task is one whose state doesn't change.
  const now = useMinute();
  const sessions = tasklessSessions(state, now);
  const every = allSessions(state);
  const projects = new Map((state.ui?.hideProjects ? [] : (state.projects ?? [])).map((p) => [p.id, p.name]));
  const move = useMoveToTask();
  const shown = narrowed
    ? filterIssuesByLocus(
        narrowed.tasks.filter((t) => !gone.has(t.id)),
        locus,
      )
    : null;
  // A filtered list keeps the sections too (Done and Archived after them), in the server's order within each.
  const planned: PlanGroup[] = shown
    ? planGroups(sectionLists(shown, true), [])
    : planGroups(planLists(state, gone, locus), locus === "mine" ? [] : sessions);
  const locusCounts = taskLocusCounts(state, gone);
  const groups: Group[] = found
    ? []
    : planned.map((g) => ({
        key: g.key,
        title: titles[g.key],
        tone: tones[g.key] ?? "muted",
        note: g.key === "needs_you" && !narrowed ? (subtasksNote(needs) ?? undefined) : undefined,
        footer: g.key === "sessions" ? "Every session, with filters: More › Sessions." : undefined,
        data: [
          ...g.tasks.map((task): Entry => ({ kind: "task", task })),
          ...g.sessions.map((session): Entry => ({ kind: "session", session })),
        ],
      }));
  const empty = !found && groups.length === 0 && !narrowed?.loading;
  const needsLine = needsLineText(needs);
  return (
    <SectionList<Entry, Group>
      sections={groups}
      // Under the see-through bars iOS insets the list itself, so the large title shrinks as it scrolls.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xl }}
      stickySectionHeadersEnabled={false}
      keyExtractor={(e) => (e.kind === "task" ? `t${e.task.id}` : `s${e.session.id}`)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      ListHeaderComponent={
        <View style={{ gap: spacing.md, paddingBottom: groups.length > 0 ? 0 : spacing.md }}>
          {header}
          {!found && needsLine ? (
            <NeedsSummaryRow needs={needs} onPress={() => navigation.navigate("Tabs", { screen: "NeedsYou" })} />
          ) : null}
          {!found && locus === "agent" ? (
            <AgentStatusBanner
              agentName={agentName}
              openCount={locusCounts.agent}
              runningCount={locusCounts.runningAgent}
              needsCount={needs.total}
              onOpenNeeds={() => navigation.navigate("Tabs", { screen: "NeedsYou" })}
            />
          ) : null}
          {!found && narrowed && !narrowed.error ? (
            <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: spacing.xs }}>
              {narrowed.line}
            </Text>
          ) : null}
          {!found && narrowed?.error ? <Text tone="secondary">{`Can't filter here: ${narrowed.error}`}</Text> : null}
          {!found && narrowed?.loading && groups.length === 0 ? <ActivityIndicator accessibilityLabel="Filtering" /> : null}
        </View>
      }
      renderSectionHeader={({ section }) => (
        <View
          style={[styles.header, { gap: spacing.sm, paddingHorizontal: spacing.xs, paddingTop: spacing.lg, paddingBottom: spacing.sm }]}
        >
          <SectionHeading
            tone={section.tone === "danger" ? "danger" : section.tone === "needsYou" ? "needsYou" : "secondary"}
            style={styles.fill}
          >
            {section.title}
          </SectionHeading>
          {section.key === "sessions" ? null : (
            <Chip
              label={String(section.count ?? section.data.length)}
              tone={section.tone}
              accessibilityLabel={`${section.count ?? section.data.length} ${section.title}`}
            />
          )}
          {section.note ? (
            <Text variant="footnote" tone="secondary">
              {section.note}
            </Text>
          ) : null}
        </View>
      )}
      renderItem={({ item, index, section }) => {
        // One rounded group per section, a hairline between its rows, as the app's Section draws it.
        const first = index === 0;
        const last = index === section.data.length - 1;
        return (
          <View
            style={{
              backgroundColor: colors.surface,
              overflow: "hidden",
              borderTopLeftRadius: first ? radius.lg : 0,
              borderTopRightRadius: first ? radius.lg : 0,
              borderBottomLeftRadius: last ? radius.lg : 0,
              borderBottomRightRadius: last ? radius.lg : 0,
            }}
          >
            {first ? null : <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: spacing.lg }} />}
            {item.kind === "task" ? (
              <PlanTaskRow
                task={item.task}
                project={projects.get(item.task.pid ?? -1)}
                under={underLine(item.task, state)}
                quiet={quietMinutes(item.task, every, now)}
                live={liveRowWords(item.task, every, now)}
                agentName={agentName}
                showOwner={locus === "all"}
              />
            ) : (
              <SessionItemRow session={item.session} onMove={move} />
            )}
          </View>
        );
      }}
      renderSectionFooter={({ section }) =>
        section.footer ? (
          <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: spacing.xs, paddingTop: spacing.sm }}>
            {section.footer}
          </Text>
        ) : null
      }
      ListFooterComponent={
        <View style={{ gap: spacing.md, paddingTop: spacing.lg }}>
          {found}
          {empty ? (
            <View style={{ gap: spacing.xs, alignItems: "flex-start" }}>
              <Text tone="secondary">
                {narrowed
                  ? "No task matches."
                  : locus === "mine"
                    ? "No personal tasks open."
                    : locus === "agent"
                      ? `Nothing currently running with ${agentName}.`
                      : "Nothing open."}
              </Text>
              {locus !== "all" && onResetLocus ? <Button label="Show all tasks" variant="plain" onPress={onResetLocus} /> : null}
            </View>
          ) : null}
          {found ? null : footer}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center" },
  fill: { flex: 1 },
});
