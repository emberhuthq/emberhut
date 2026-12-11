import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import { taskKey, type ChatFile, type RunnerSession } from "@/api";
import { Composer, type SlashShortcut, type TurnSend } from "@/features/chat/Composer";
import { emberName } from "@/features/ember/name";
import { inBackground } from "@/log";
import { useOpenLink } from "@/navigation/links";
import { openChat } from "@/navigation/openChat";
import type { RootScreenProps } from "@/navigation/types";
import { api, prefsStore } from "@/services";
import { usePrefs } from "@/state/hooks";
import { useOpenSecondState, useTask } from "@/state/queries";
import { useTheme } from "@/theme";
import { ActionSheet, ErrorState, Icon, KeyboardAvoider, Loading, Markdown, Screen, Text, type SheetAction } from "@/ui";
import { LongText } from "./Blocks";
import { EndNote, GroupView, LiveLine, PinnedChecklist, Said } from "./Calm";
import { calmItems, planChecklist, presentWords, todoChecklist, type CalmItem } from "./fold";
import { LiveBar, ThinkingLive } from "./LiveParts";
import { isMovable } from "./moveToTask";
import { QuestionCard } from "./QuestionCard";
import { scrollPlan } from "./scroll";
import { SessionHeader } from "./SessionHeader";
import { useMoveToTask } from "./SessionMenu";
import { allSessions, isRunning, shortTitle } from "./sessionList";
import { TrackSessionSheet } from "./TrackSessionSheet";
import { isQueued, liveTodos, liveWord, runningTool, turns, type ToolCall } from "./transcript";
import { TurnView } from "./TurnView";
import { useSessionLive } from "./useSessionLive";

/** The steers a "/" offers: each writes its words into the box, to send as they are or change first. */
const shortcuts: readonly SlashShortcut[] = [
  { command: "/continue", label: "Carry on where it left off", text: "Carry on." },
  { command: "/status", label: "Where it is, in two lines", text: "Where are you? Two lines: what's done, what's next." },
  { command: "/test", label: "Run the tests, fix what fails", text: "Run the tests and fix what fails." },
  { command: "/plan", label: "Its plan before changing more", text: "Before you change more, show me your plan in a few lines." },
  { command: "/short", label: "Keep replies short", text: "Keep your replies short from here on." },
];

/** How close to the end still counts as at the end: following carries on from here. */
const nearEnd = 48;

/**
 * One session, live, read the way Claude Code reads: its words first, its tool work folded into a line per group, its
 * edits as a compact card, the checklist pinned at the top and one live line at the end. It follows the newest step
 * only while you're at the end; scroll up and it stays put, with "New activity" to jump back. "Show technical details"
 * (Settings, or the ··· menu) brings back every step with its timers and tokens.
 */
export function SessionScreen({ route, navigation }: RootScreenProps<"Session">) {
  const { id, agent, title, transcript } = route.params;
  const { colors, spacing } = useTheme();
  const room = usePrefs((s) => s.room);
  const details = usePrefs((s) => s.sessionDetails);
  const thinkingShown = usePrefs((s) => s.sessionThinking);
  const state = useOpenSecondState(room);
  const info: RunnerSession | undefined = useMemo(() => allSessions(state.data).find((s) => s.id === id), [state.data, id]);
  const helper = agent ? state.data?.agentsNow?.find((a) => a.viewer === id && a.parent === agent) : undefined;
  const { view, ready, connected, failed, retry } = useSessionLive(id, agent);
  const head = view.head;
  const openLink = useOpenLink();

  const status = agent ? (helper ? "running" : "completed") : (head?.status ?? info?.status ?? "");
  const running = agent ? helper !== undefined : (head?.running ?? isRunning(status));
  const direct = !agent && (head?.meta?.direct ?? info?.direct ?? false);
  const since = agent ? (helper?.started ?? null) : (head?.since ?? info?.since ?? null);
  const all = useMemo(() => turns(view.steps), [view.steps]);
  const liveTurn = head?.turn ?? all.at(-1)?.id ?? null;
  const asking = status === "waiting" ? (view.steps.findLast((s) => s.kind === "question")?.seq ?? null) : null;
  const todos = running && !agent ? liveTodos(view.steps, head?.turn) : null;
  const tool = runningTool(view.steps);
  const tokens = agent ? (helper?.tokens ?? null) : (view.tokens ?? head?.tokens ?? null);

  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState(false);

  const name = title ?? (info ? shortTitle(info.title) : head ? shortTitle(head.title) : "Session");
  const sessionTasks = info?.tasks ?? head?.tasks ?? [];
  const tasks = sessionTasks.map((t) => {
    const task = state.data?.issues?.find((i) => i.id === t);
    return { id: t, title: task ? `${task.key} ${task.title}` : taskKey(t) };
  });
  // The checklist: its task's plan when it keeps one, else the session's own to-do list.
  const taskPage = useTask(sessionTasks[0] ?? 0, running);
  const checklist = useMemo(
    () => (agent ? null : (planChecklist(sessionTasks.length > 0 ? taskPage.data?.fullPlan?.steps : null) ?? todoChecklist(view.steps))),
    [agent, sessionTasks.length, taskPage.data?.fullPlan?.steps, view.steps],
  );

  const moveTo = useMoveToTask();
  const onMove = moveTo && !agent && isMovable(id) ? () => moveTo({ id, title: name, tasks: sessionTasks }) : undefined;
  const [tracking, setTracking] = useState(false);
  const onTrack = !agent && sessionTasks.length === 0 ? () => setTracking(true) : undefined;
  // An old link to a run that belongs to a task opens the task in its place: the task's page is where its runs show.
  const linkedTask = !agent && !transcript ? sessionTasks[0] : undefined;
  useEffect(() => {
    if (linkedTask != null) navigation.replace("Task", { id: linkedTask });
  }, [linkedTask, navigation]);

  // ---- Scrolling: follow only at the end; anything you do up the page stays where you put it. ----
  const scroll = useRef<ScrollViewInstance>(null);
  const following = useRef(true);
  const [followingShown, setFollowingShown] = useState(true);
  const metrics = useRef({ offset: 0, content: 0, height: 0 });
  const landed = useRef(false);
  const lastWordsY = useRef<{ seq: number; y: number } | null>(null);
  // How many steps there were when you left the end: more than that, and there's new activity below.
  const [stepsWhenLeft, setStepsWhenLeft] = useState(0);
  const stepsNow = useRef(0);
  useEffect(() => {
    stepsNow.current = view.steps.length;
  }, [view.steps.length]);
  const follow = useCallback((on: boolean) => {
    following.current = on;
    setFollowingShown(on);
  }, []);
  const leave = useCallback(() => {
    if (!following.current) return;
    setStepsWhenLeft(stepsNow.current);
    follow(false);
  }, [follow]);
  const toEnd = useCallback(
    (animated: boolean) => {
      follow(true);
      scroll.current?.scrollToEnd({ animated });
    },
    [follow],
  );
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    metrics.current = { offset: contentOffset.y, content: contentSize.height, height: layoutMeasurement.height };
  };
  // Your scroll is over: back at the end, it follows again; anywhere else, it stays where you left it.
  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    onScroll(e);
    const { offset, content, height } = metrics.current;
    if (offset + height >= content - nearEnd) follow(true);
  };
  const onContentSize = (_w: number, h: number) => {
    metrics.current.content = h;
    if (!landed.current) return;
    if (following.current) scroll.current?.scrollToEnd({ animated: false });
  };
  const onLayout = (e: LayoutChangeEvent) => {
    metrics.current.height = e.nativeEvent.layout.height;
    // The keyboard came up (or went): the end stays in sight while following.
    if (following.current && landed.current) scroll.current?.scrollToEnd({ animated: false });
  };
  // Opening a session lands on its latest message (its words, or one to it): its top in sight, not the middle of tool output.
  useEffect(() => {
    if (!ready || landed.current) return;
    const timer = setTimeout(() => {
      const plan = scrollPlan({
        content: metrics.current.content,
        height: metrics.current.height,
        lastWords: lastWordsY.current?.y ?? null,
      });
      if (plan.follow) scroll.current?.scrollToEnd({ animated: false });
      else {
        scroll.current?.scrollTo({ y: plan.y, animated: false });
        setStepsWhenLeft(stepsNow.current);
        follow(false);
      }
      landed.current = true;
    }, 60);
    return () => clearTimeout(timer);
  }, [ready, follow]);
  const fresh = !followingShown && view.steps.length > stepsWhenLeft;

  const sendNow = useCallback(
    async (text: string, files: ChatFile[], how: "send" | "now"): Promise<boolean> => {
      if (sending) return false;
      setSending(true);
      try {
        // Send now stops the turn first; the server then runs what's queued, yours included, next.
        if (how === "now") await api.sessions.interrupt(id);
        await api.sessions.send(id, text, files);
        setProblem(null);
        toEnd(true);
        return true;
      } catch (cause) {
        setProblem(`Not sent: ${cause instanceof Error ? cause.message : "unknown"}`);
        return false;
      } finally {
        setSending(false);
      }
    },
    [id, sending, toEnd],
  );
  const send = useCallback((text: string, files: ChatFile[] = []) => sendNow(text, files, "send"), [sendNow]);
  const interrupt = useCallback(() => {
    api.sessions.interrupt(id).catch((cause: unknown) => setProblem(`Not stopped: ${cause instanceof Error ? cause.message : "unknown"}`));
  }, [id]);
  const stopAll = useCallback(() => {
    Alert.alert("Stop this session?", "The step it's on ends now and nothing queued after it runs. A reply later carries it on.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Stop it",
        style: "destructive",
        onPress: () =>
          void api.sessions
            .stop(id)
            .catch((cause: unknown) => setProblem(`Not stopped: ${cause instanceof Error ? cause.message : "unknown"}`)),
      },
    ]);
  }, [id]);
  const openAgent = useCallback(
    (call: ToolCall, agentName?: string) =>
      call.call.id && navigation.push("Session", { id, agent: call.call.id, title: agentName ?? call.call.summary ?? "Helper agent" }),
    [navigation, id],
  );
  const turnSend: TurnSend | null =
    running && !agent
      ? {
          onQueue: (text, files) => sendNow(text, files, "send"),
          onSendNow: (text, files) => sendNow(text, files, "now"),
          onStop: interrupt,
        }
      : null;

  useLayoutEffect(() => {
    navigation.setOptions({
      title: name,
      headerRight: () => (
        <Pressable onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel="Session options" hitSlop={8}>
          <Icon name="ellipsis-horizontal-circle-outline" color={colors.text} />
        </Pressable>
      ),
    });
  }, [navigation, name, colors.text]);

  const menuActions: SheetAction[] = [
    {
      label: "Show technical details",
      icon: details ? "checkmark-circle" : "ellipse-outline",
      onPress: () => prefsStore.getState().setSessionDetails(!details),
    },
    {
      label: "Show thinking",
      icon: thinkingShown ? "checkmark-circle" : "ellipse-outline",
      onPress: () => prefsStore.getState().setSessionThinking(!thinkingShown),
    },
    ...(running && !agent && !direct
      ? [{ label: "Stop the session and what's queued", icon: "stop-circle-outline" as const, destructive: true, onPress: stopAll }]
      : []),
  ];

  if (failed && !ready) return <ErrorState message="The session didn't load." onRetry={retry} />;
  if (!ready) return <Loading label="Opening the session" />;

  // ---- What it's doing now, in words: the live line's. ----
  const nowWords =
    view.thinking !== null
      ? "Thinking"
      : view.typing !== ""
        ? "Writing"
        : tool
          ? presentWords(tool)
          : (todos?.find((t) => t.status === "in_progress")?.activeForm ?? "Working");

  const header = (
    <SessionHeader
      title={name}
      lead={agent ? (head?.title ?? info?.title ?? "its lead") : null}
      status={status}
      running={running}
      since={since}
      connected={connected}
      head={head}
      direct={direct}
      tasks={tasks}
      problem={problem}
      onMove={onMove}
      onTrack={onTrack}
    />
  );

  return (
    <Screen padded={false} edges={["bottom"]}>
      <KeyboardAvoider>
        {checklist && <PinnedChecklist list={checklist} running={running} onToggle={leave} />}
        <View style={styles.fill}>
          <ScrollView
            ref={scroll}
            onScrollBeginDrag={() => {
              // Your finger on the page stops the following at once, so a fast flick isn't pulled back to the end.
              leave();
            }}
            onMomentumScrollEnd={settle}
            onScrollEndDrag={(e) => {
              // A drag with no fling ends here; with one, the momentum's end does.
              if ((e.nativeEvent.velocity?.y ?? 0) === 0) settle(e);
              else onScroll(e);
            }}
            onScroll={onScroll}
            scrollEventThrottle={32}
            onContentSizeChange={onContentSize}
            onLayout={onLayout}
            contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          >
            {header}
            {view.earlier && (
              <Text variant="footnote" tone="secondary">
                {"Older steps aren't shown here."}
              </Text>
            )}
            {details
              ? all.map((turn) => (
                  <TurnView
                    key={turn.id}
                    turn={turn}
                    live={running && turn.id === liveTurn}
                    queued={running && isQueued(turn.id, head?.turn)}
                    asking={asking}
                    onAnswer={(text) => inBackground(send(text), "SessionScreen: send")}
                    agents={head?.agents ?? []}
                    onAgent={openAgent}
                    onLink={openLink}
                  />
                ))
              : all.flatMap((turn, n) => {
                  const live = running && turn.id === liveTurn;
                  const queued = running && isQueued(turn.id, head?.turn);
                  const items = calmItems(turn.steps, live);
                  // Rows straight in the page (no box per turn), so each one's place is its place in the page.
                  return [
                    ...(n > 0 ? [<View key={`rule-${turn.id}`} style={[styles.rule, { backgroundColor: colors.border }]} />] : []),
                    ...items.map((item) => (
                      <CalmRow
                        key={rowKey(item)}
                        item={item}
                        queued={queued}
                        thinking={thinkingShown}
                        asking={asking}
                        onAnswer={(text) => inBackground(send(text), "SessionScreen: answer")}
                        onSendNow={queued ? interrupt : undefined}
                        onToggle={leave}
                        onAgent={openAgent}
                        onLink={openLink}
                        onWordsAt={(seq, y) => {
                          if (seq >= (lastWordsY.current?.seq ?? 0)) lastWordsY.current = { seq, y };
                        }}
                      />
                    )),
                  ];
                })}
            {details && running && !agent && view.thinking !== null && <ThinkingLive text={view.thinking} since={view.thinkingSince} />}
            {view.typing !== "" && <Markdown text={view.typing} taskRefs onLink={openLink} selectable />}
            {!details && running && <LiveLine word={nowWords} since={since} tokens={tokens} />}
          </ScrollView>
          {!followingShown && (
            <Pressable
              onPress={() => toEnd(true)}
              accessibilityRole="button"
              accessibilityLabel={fresh ? "New activity: go to the latest" : "Go to the latest"}
              style={[styles.pill, { bottom: spacing.md, backgroundColor: colors.text, gap: spacing.xs }]}
            >
              <Icon name="arrow-down" size={14} color={colors.background} />
              <Text variant="footnote" weight="600" style={{ color: colors.background }}>
                {fresh ? "New activity" : "Latest"}
              </Text>
            </Pressable>
          )}
        </View>
        {details && running && (
          <LiveBar
            word={(tick) =>
              liveWord(
                {
                  thinking: view.thinking !== null,
                  typing: view.typing !== "",
                  tool: tool?.name ?? null,
                  todo: todos?.find((t) => t.status === "in_progress")?.activeForm ?? null,
                },
                tick,
              )
            }
            detail={agent ? (helper?.line ?? null) : null}
            since={since}
            tokens={tokens}
          />
        )}
        {!agent && (
          <Composer
            text={draft}
            setText={setDraft}
            placeholder={asking !== null ? "Answer, or write your own" : "Message the agent"}
            dictation={state.data?.voice === true}
            turn={turnSend}
            slash={shortcuts}
            onSend={send}
            disabled={sending}
          />
        )}
      </KeyboardAvoider>
      <ActionSheet visible={menu} actions={menuActions} onClose={() => setMenu(false)} />
      <TrackSessionSheet
        target={tracking ? { id, title: name } : null}
        rooms={state.data?.rooms ?? []}
        emberName={emberName(state.data)}
        onClose={() => setTracking(false)}
        onTracked={(targetRoom) => {
          prefsStore.getState().setRoom(targetRoom);
          openChat(navigation, { room: targetRoom });
        }}
      />
    </Screen>
  );
}

const rowKey = (item: CalmItem): string => (item.kind === "group" ? `g${item.key}` : `${item.kind}${item.step.seq}`);

/** One item of the calm view. Messages and the agent's words report where they sit, so opening lands on the latest. */
function CalmRow({
  item,
  queued,
  thinking,
  asking,
  onAnswer,
  onSendNow,
  onToggle,
  onAgent,
  onLink,
  onWordsAt,
}: {
  item: CalmItem;
  queued: boolean;
  thinking: boolean;
  asking: number | null;
  onAnswer: (text: string) => void;
  onSendNow?: () => void;
  onToggle: () => void;
  onAgent: (call: ToolCall) => void;
  onLink: (url: string) => void;
  onWordsAt: (seq: number, y: number) => void;
}) {
  switch (item.kind) {
    case "said":
      return (
        <View onLayout={(e) => onWordsAt(item.step.seq, e.nativeEvent.layout.y)}>
          <Said step={item.step} queued={queued} onSendNow={onSendNow} />
        </View>
      );
    case "text":
      return (
        <View onLayout={(e) => onWordsAt(item.step.seq, e.nativeEvent.layout.y)}>
          <LongText text={item.step.text ?? ""} onLink={onLink} />
        </View>
      );
    case "group":
      return thinking || item.calls.length > 0 ? (
        <GroupView group={item} thinking={thinking} onToggle={onToggle} onAgent={onAgent} />
      ) : null;
    case "question":
      return <QuestionCard step={item.step} answer={item.step.seq === asking ? onAnswer : null} />;
    case "note":
      return <EndNote step={item.step} />;
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  pill: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
});
