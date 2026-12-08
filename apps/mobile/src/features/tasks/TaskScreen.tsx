import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View, type ScrollViewInstance } from "react-native";
import { type Issue, type Plan, type RoomRow, type TaskArtifact } from "@/api";
import { allSessions } from "@/features/sessions/sessionList";
import { mainRoom } from "@/config";
import { inBackground } from "@/log";
import { openRoom, resolveThreadRoom } from "@/navigation/openTask";
import type { RootScreenProps } from "@/navigation/types";
import { actionsStore, prefsStore } from "@/services";
import { useEmberhutState, useTask } from "@/state/queries";
import { useTheme } from "@/theme";
import { ActionSheet, Button, Card, Collapsible, EmptyState, Icon, Loading, Screen, SectionHeading, Text, usePullRefresh } from "@/ui";
import { Activity } from "./Activity";
import { taskCrumbs } from "./breadcrumb";
import { copyDraftFor } from "./copyDraft";
import { HandOffSheet } from "./HandOffSheet";
import { agentDisplayName, isOwnerTask } from "./owner";
import { isTaskLiveRunning, pagePlan, pageStamp, stepLink } from "./plan";
import { PlanChecklist } from "./PlanChecklist";
import { PlanHeader } from "./PlanHeader";
import { noOneOnIt } from "./runList";
import { stepResults } from "./planView";
import { DecisionBlock, DecisionContext } from "./Decision";
import { standing, timeline } from "./taskPage";
import { leaveSoon, TaskActionsBar } from "./TaskActionsBar";
import { LiveCard, Results } from "./TaskProgress";
import { TaskRuns } from "./TaskRuns";
import { TaskReply } from "./TaskReply";
import { useTaskPlans } from "./useTaskPlans";

import { Brief, Details, Finding, Findings, Folded, History, SinceAsked, StopWorker, Subtasks } from "./TaskSections";
/**
 * A task's page, laid out as the reference client's: what you have to do first (the action, what to know, the draft, the answers and
 * your own reply), then the work itself (where it stands, what it made, its subtasks, its runs and sessions), then the rest
 * folded (details, the brief, history). The answers and actions stay pinned at the bottom.
 *
 * While the server keeps task plans: under the title what's done, now, next and what needs you (PlanHeader), the plan as
 * a checklist its agent ticks, then what needs you, your reply, the files and results (each step's first), then one
 * activity feed (turns, history, files, with the sessions one tap away) and every run under Sessions (each opening its
 * transcript or its sheet) instead of where it stands, the runs, the sessions and the history.
 *
 * Above the title, where it sits (Room › Parent › Task), and Run on device, which starts a run attached to it (ADR 0038).
 * Its runs live in the Task Thread feed, never on a Sessions page of their own.
 *
 * The header's menu has Rename, which opens the title in a field of its own (RenameTaskScreen).
 */
export function TaskScreen({ route, navigation }: RootScreenProps<"Task">) {
  const { id } = route.params;
  const { colors, spacing } = useTheme();
  const state = useEmberhutState();
  const fromState = state.data?.issues?.find((t) => t.id === id);
  const page = useTask(id);
  const pull = usePullRefresh(page.refetch);
  const scroll = useRef<ScrollViewInstance>(null);
  const askAt = useRef(0);
  const sessionsAt = useRef(0);
  const plans = useTaskPlans();
  const full = page.data;
  const plan = plans ? pagePlan(page.data) : null;
  const { refetch } = page;
  // Asked again when the state says the task changed (with plans, also when its plan or its run moved); the first value
  // seen is what the page's own fetch already has.
  const updated = plans ? pageStamp(fromState) : fromState?.updated;
  const seen = useRef(updated);
  useEffect(() => {
    if (!updated || updated === seen.current) return;
    const first = seen.current === undefined;
    seen.current = updated;
    if (!first) inBackground(refetch(), "TaskScreen: refetch");
  }, [updated, refetch]);
  // The state's live fields; the page's own (history, runs, subtasks), and its artifacts when the state has none. The
  // page is fetched again whenever the state says the task changed.
  const task: Issue | undefined = fromState ? { ...fromState, artifacts: fromState.artifacts ?? full?.artifacts } : full;
  const key = task?.key;
  const title = task?.title;
  const [menuOpen, setMenuOpen] = useState(false);
  const [handingOff, setHandingOff] = useState(false);
  // Back reads where the task lives: your own go back to Tasks, your ember's to their room.
  const backTo = task ? backLabel(task, state.data?.rooms ?? [], full?.thread?.parent ?? null) : undefined;
  useLayoutEffect(() => {
    navigation.setOptions({
      ...(key ? { title: key } : {}),
      ...(backTo ? { headerBackTitle: backTo } : {}),
      headerRight: title
        ? () => (
            <Pressable onPress={() => setMenuOpen(true)} accessibilityRole="button" accessibilityLabel="Task menu" hitSlop={8}>
              <Icon name="ellipsis-horizontal-circle-outline" color={colors.accent} />
            </Pressable>
          )
        : undefined,
    });
  }, [navigation, key, title, colors.accent, backTo]);

  if (!task) {
    if (page.isError) return <EmptyState icon="document-text-outline" title="Task not found" message={page.error.message} />;
    return <Loading />;
  }
  const decision = task.status === "waiting" ? (task.decision ?? null) : null;
  const runs = timeline(full ?? task);
  const claimed = new Set((decision?.choices ?? []).flatMap((c) => c.media ?? []));
  const results = (task.artifacts ?? []).filter((a) => !claimed.has(a.id));
  const history = full?.history ?? [];
  const where = standing(full ?? task, runs);
  const answersInPage = (decision?.options.length ?? 0) > 0;
  const answer = (choice: string) => {
    copyDraftFor(choice, decision);
    actionsStore.getState().decide(task.id, choice);
    leaveSoon(navigation);
  };
  const room = state.data?.rooms?.find((r) => r.project != null && r.project === task.pid)?.id ?? mainRoom;
  const threadRoom = resolveThreadRoom(state.data, id, full?.thread?.room ?? task.threadRoom);
  const openRelatedTask = (targetId: number) => {
    const targetRoom = resolveThreadRoom(state.data, targetId);
    if (targetRoom != null) openRoom(navigation, prefsStore.getState().setRoom, targetRoom);
    else navigation.push("Task", { id: targetId });
  };
  // The page's own summary goes with its steps; the state's until the page answers.
  const summary = plans ? (plan?.summary ?? task.plan ?? null) : null;
  const shown: Plan | null = summary ? (plan ?? { steps: [], summary }) : null;
  const sessions = full?.sessions ?? [];
  // Room › Parent › Task: where it sits in the conversation tree.
  const crumbs = taskCrumbs({ ...task, thread: full?.thread }, state.data?.issues ?? [], state.data?.rooms ?? []);
  const openCrumb = (i: number) => {
    const crumb = crumbs[i];
    if (crumb?.task != null) navigation.push("Task", { id: crumb.task });
    else if (crumb?.room != null) openRoom(navigation, prefsStore.getState().setRoom, crumb.room);
  };
  const toAsk = decision ? () => scroll.current?.scrollTo({ y: Math.max(askAt.current - spacing.md, 0), animated: true }) : undefined;
  // Each step's result first, then what the task produced.
  const fromSteps = stepResults(shown).flatMap(({ step, link }): TaskArtifact[] => {
    const read = stepLink(link);
    if (!read || read.kind === "text") return [];
    return [
      {
        id: -step.id,
        kind: read.kind === "web" ? "link" : "file",
        name: `From: ${step.title}`,
        caption: read.kind === "server" && step.note ? step.note : read.text,
        url: link,
        at: step.finished ?? step.updated,
      },
    ];
  });
  return (
    <View style={{ flex: 1 }}>
      <Screen scroll {...pull} scrollRef={scroll}>
        <View style={{ gap: spacing.sm, paddingHorizontal: spacing.xs }}>
          <View accessibilityRole="header" accessibilityLabel={crumbs.map((c) => c.label).join(", ")} style={styles.crumbs}>
            {crumbs.map((crumb, i) => (
              <Text
                key={`${crumb.label}-${i}`}
                variant="footnote"
                tone={i === crumbs.length - 1 ? "secondary" : "accent"}
                weight={i === crumbs.length - 1 ? "600" : undefined}
                onPress={crumb.task != null || crumb.room != null ? () => openCrumb(i) : undefined}
              >
                {i > 0 ? `› ${crumb.label}` : crumb.label}
              </Text>
            ))}
          </View>
          <Text variant="title" selectable>
            {task.title}
          </Text>
          <View style={[styles.crumbs, { gap: spacing.sm }]}>
            {threadRoom != null ? (
              <Button
                label="Open thread"
                icon="chatbubbles-outline"
                variant="secondary"
                onPress={() => openRoom(navigation, prefsStore.getState().setRoom, threadRoom)}
              />
            ) : null}
            {isOwnerTask(task) && task.status !== "done" && task.status !== "canceled" ? (
              <Button
                label={`Hand off to ${agentDisplayName(state.data)}`}
                icon="flame-outline"
                variant="secondary"
                onPress={() => setHandingOff(true)}
              />
            ) : null}
            {!isOwnerTask(task) && task.status !== "done" && task.status !== "canceled" ? (
              <Button
                label="Run on device"
                icon="laptop-outline"
                variant="secondary"
                onPress={() => navigation.navigate("RunOnDevice", { task: task.id, title: task.title })}
              />
            ) : null}
          </View>
          {shown ? (
            <PlanHeader
              task={task}
              plan={shown}
              sessions={sessions}
              runs={runs}
              watched={[...sessions, ...allSessions(state.data)]}
              agentName={agentDisplayName(state.data)}
              onAsk={toAsk}
              onSessions={() => scroll.current?.scrollTo({ y: Math.max(sessionsAt.current - spacing.md, 0), animated: true })}
            />
          ) : (
            <LiveCard task={task} runs={runs} />
          )}
          {decision && !shown ? <DecisionContext decision={decision} decideBy={task.decideBy} /> : null}
        </View>
        {shown ? <PlanChecklist plan={shown} running={isTaskLiveRunning(task)} onAnswer={toAsk} /> : null}
        {decision && shown ? (
          <View style={{ gap: spacing.md }} onLayout={(e) => (askAt.current = e.nativeEvent.layout.y)}>
            <View style={{ paddingHorizontal: spacing.xs }}>
              <DecisionContext decision={decision} decideBy={task.decideBy} />
            </View>
            <DecisionBlock decision={decision} updated={task.updated} artifacts={task.artifacts ?? []} onAnswer={answer} />
          </View>
        ) : decision ? (
          <DecisionBlock decision={decision} updated={task.updated} artifacts={task.artifacts ?? []} onAnswer={answer} />
        ) : null}
        {task.status !== "canceled" ? (
          <View style={{ gap: spacing.sm }}>
            <SectionHeading>
              {!decision ? "Message" : decision.options.length === 0 ? "Your answer" : "Or answer in your own words"}
            </SectionHeading>
            <TaskReply
              task={task}
              history={history}
              onSent={() => setTimeout(() => inBackground(page.refetch(), "TaskScreen: refetch"), 1_000)}
            />
          </View>
        ) : null}
        {shown ? <Results items={[...fromSteps, ...results]} title="Files and results" /> : null}
        {!shown && decision && results.length > 0 ? (
          <Folded title={`Files and results · ${results.length}`}>
            <Results items={results} title="Files and results" />
          </Folded>
        ) : null}
        {where && !plans ? (
          <View style={{ gap: spacing.sm }}>
            <SectionHeading>Where it stands</SectionHeading>
            <Card>
              <Collapsible text={where.line} lines={4} />
              {where.left ? (
                <Text>
                  <Text tone="secondary">Left: </Text>
                  {where.left}
                </Text>
              ) : null}
            </Card>
          </View>
        ) : null}
        {!shown && !decision ? <Results items={results} /> : null}
        <Subtasks task={task} full={full} navigate={openRelatedTask} />
        <Finding task={full ?? task} navigate={openRelatedTask} />
        <Findings full={full} navigate={openRelatedTask} />
        {/* One Task Thread: turns, runs, history, files and subtasks together; then every run on a device. */}
        <Activity
          runs={runs}
          sessions={sessions}
          history={history}
          artifacts={[...fromSteps, ...results]}
          subtasks={full?.subtasks ?? []}
        />
        <View onLayout={(e) => (sessionsAt.current = e.nativeEvent.layout.y)}>
          <TaskRuns task={task} runs={runs} sessions={sessions} />
        </View>
        {decision ? <SinceAsked history={history} asked={decision.asked} question={decision.question} /> : null}
        <Details task={task} full={full} state={state.data} navigate={navigation} />
        <Brief task={task} />
        {plans ? null : <History history={history} />}
        {task.status === "working" && !(plans && noOneOnIt(task)) ? <StopWorker task={task} /> : null}
      </Screen>
      <TaskActionsBar task={task} issues={state.data?.issues ?? []} decision={decision} answersInPage={answersInPage} room={room} />
      {menuOpen ? (
        <ActionSheet
          visible
          title={task.key}
          actions={[
            {
              label: "Rename",
              icon: "create-outline",
              onPress: () => navigation.navigate("RenameTask", { id: task.id, title: task.title }),
            },
          ]}
          onClose={() => setMenuOpen(false)}
        />
      ) : null}
      <HandOffSheet
        task={handingOff ? task : null}
        rooms={state.data?.rooms}
        ember={agentDisplayName(state.data)}
        onClose={() => setHandingOff(false)}
        onHandedOff={(to) => openRoom(navigation, prefsStore.getState().setRoom, to)}
      />
    </View>
  );
}

/** Where back goes, as its label says: Tasks for your own task; your ember's task, its room (a thread's parent, its project's room, else Main). */
export function backLabel(task: Issue, rooms: readonly RoomRow[], threadParent: number | null): string {
  if (isOwnerTask(task)) return "Tasks";
  const byId = (id: number | null | undefined) => (id == null ? undefined : rooms.find((r) => r.id === id));
  const thread = byId(task.threadRoom);
  const home =
    byId(threadParent) ??
    (thread?.parent != null ? byId(thread.parent) : thread) ??
    rooms.find((r) => r.project != null && r.project === task.pid && r.task == null) ??
    byId(mainRoom);
  return home?.name ?? "Main";
}

const styles = StyleSheet.create({
  crumbs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6 },
});
