import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatFile, ChatMsg, Live, MessageTrace, NodeCard, NodeLink, RunnerSession, SessionStep } from "@/api/types.ts";
import {
  ActivityLoader,
  Badge,
  Button,
  Card,
  CardBody,
  Icon,
  LivingEmberMark,
  Markdown,
  SegmentedControl,
  cn,
  useToast,
} from "@/design-system/index.ts";
import { LiveTurnView } from "@/features/chat/LiveTurnView.tsx";
import { TraceStepsList, formatTraceSummary } from "@/features/chat/TraceStepsList.tsx";
import { PREVIEW_SESSION_TRANSCRIPTS, fireAndForget, usePhase3Client } from "@/features/phase3Data.ts";
import { SessionTranscriptView, sessionTone } from "@/features/sessions/SessionTranscriptView.tsx";
import {
  createInitialSessionState,
  followSessionLive,
  reduceSessionStream,
  type LiveSessionState,
} from "@/features/sessions/sessionStream.ts";
import { createLiveStore } from "@/state/liveStore.ts";
import { PREVIEW_MESSAGES_BY_ROOM } from "@/state/previewFixtures.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

export interface TaskThreadPanelProps {
  taskKey: string;
  threadRoomId: number | null;
  linkedSessions: RunnerSession[];
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  mode: "thread" | "session";
  onModeChange: (mode: "thread" | "session") => void;
  localThreadMessages: ChatMsg[];
  localSessionSteps: SessionStep[];
  onTaskRefresh: () => void;
  onContextLoaded?: (card: NodeCard | null, links: NodeLink[]) => void;
  onOpenExternal: (url: string) => void;
}

function isRoomLiveTurn(v: unknown): v is Live {
  return Boolean(v && typeof v === "object" && typeof (v as Live).text === "string");
}

function mergeById(base: ChatMsg[], extra: ChatMsg[]): ChatMsg[] {
  const seen = new Set(base.map((m) => m.id));
  const out = [...base];
  for (const m of extra) {
    if (!seen.has(m.id)) {
      seen.add(m.id);
      out.push(m);
    }
  }
  return out;
}

function InlineTurnTrace({
  msg,
  isPreview,
  onOpenSession,
}: {
  msg: ChatMsg;
  isPreview: boolean;
  onOpenSession: (sessionId: string) => void;
}) {
  const client = usePhase3Client();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [trace, setTrace] = useState<MessageTrace | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!msg.trace) return null;

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next || trace || loading) return;
    if (!client || isPreview) {
      setTrace({
        message: msg.id,
        summary: msg.trace!,
        steps: [
          { id: `${msg.id}-1`, kind: "read", label: "Inspect active task thread context", status: "done" },
          { id: `${msg.id}-2`, kind: "edit", label: "Apply turn updates & verify checks", status: "done" },
        ],
      });
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const loaded = await client.messageTrace(msg.id);
      setTrace(loaded);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Could not load trace");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-2 border-t border-[var(--eh-border-subtle)] pt-1.5">
      <button
        type="button"
        data-testid={`inline-turn-trace-${msg.id}`}
        aria-expanded={open}
        onClick={() => fireAndForget(toggle())}
        className="inline-flex items-center gap-1.5 rounded-[var(--eh-radius-sm)] px-1.5 py-0.5 text-caption font-medium text-[var(--eh-text-muted)] transition-colors hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
      >
        <Icon name={open ? "chevron-down" : "chevron-right"} className="h-3 w-3 shrink-0" />
        <Icon name="activity" className="h-3 w-3 shrink-0 text-[var(--eh-accent)]" />
        <span>{formatTraceSummary(msg.trace)}</span>
      </button>
      {open && (
        <div className="mt-2">
          {loading && <p className="text-caption text-[var(--eh-text-muted)]">Loading turn trace…</p>}
          {err && <p className="text-caption text-[var(--eh-danger)]">{err}</p>}
          {trace && <TraceStepsList steps={trace.steps} cut={trace.cut} sessionId={trace.session} onOpenSession={onOpenSession} />}
        </div>
      )}
    </div>
  );
}

/** Unified Slack-style task thread conversation + embedded live runner session panel. */
export function TaskThreadPanel({
  taskKey,
  threadRoomId,
  linkedSessions,
  selectedSessionId,
  onSelectSession,
  mode,
  onModeChange,
  localThreadMessages,
  localSessionSteps,
  onTaskRefresh,
  onContextLoaded,
  onOpenExternal,
}: TaskThreadPanelProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const activeUrl = useWorkspace((s) => s.activeUrl);
  const accessToken = useWorkspace((s) => s.session?.accessToken ?? null);
  const emberName = useWorkspace((s) => s.state?.emberName?.name?.trim() || "Ember");
  const isPreview = connectionMode === "preview";

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [earlier, setEarlier] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [threadSse, setThreadSse] = useState(false);
  const [liveTurn, setLiveTurn] = useState<Live | null>(null);

  const [sessionState, setSessionState] = useState<LiveSessionState>(() => createInitialSessionState(null, []));
  const [sessionSse, setSessionSse] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const onTaskRefreshRef = useRef(onTaskRefresh);
  onTaskRefreshRef.current = onTaskRefresh;
  const onContextLoadedRef = useRef(onContextLoaded);
  onContextLoadedRef.current = onContextLoaded;
  const linkedSessionsRef = useRef(linkedSessions);
  linkedSessionsRef.current = linkedSessions;

  useEffect(() => {
    setMessages([]);
    setEarlier(false);
    setLiveTurn(null);
    setThreadSse(false);
    if (threadRoomId === null) return undefined;
    if (!client || isPreview) {
      setMessages([...(PREVIEW_MESSAGES_BY_ROOM[threadRoomId] ?? [])]);
      return undefined;
    }
    const ctrl = new AbortController();
    const liveStore = createLiveStore();
    const unsub = liveStore.subscribe((s) => setLiveTurn(s.byRoom[threadRoomId] ?? null));
    setLoadingThread(true);

    client
      .getState({ room: threadRoomId, looking: true, signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted || res.notModified) return;
        setMessages(Array.isArray(res.state.chat) ? res.state.chat : []);
        setEarlier(Boolean(res.state.earlier));
        liveStore.getState().set(threadRoomId, isRoomLiveTurn(res.state.live) ? res.state.live : null);
        if (res.state.nodeCard?.summary !== undefined || Array.isArray(res.state.nodeLinks)) {
          onContextLoadedRef.current?.(res.state.nodeCard ?? null, Array.isArray(res.state.nodeLinks) ? res.state.nodeLinks : []);
        }
        setLoadingThread(false);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLoadingThread(false);
      });

    if (typeof client.followRoomLive === "function") {
      fireAndForget(
        client.followRoomLive({
          room: threadRoomId,
          signal: ctrl.signal,
          onConnection: setThreadSse,
          onLegacyLive: (live) => liveStore.getState().set(threadRoomId, isRoomLiveTurn(live) ? live : null),
          onStreamEvent: (evt) => {
            const ls = liveStore.getState();
            switch (evt.kind) {
              case "snapshot":
                ls.applySnapshot(threadRoomId, evt.payload);
                break;
              case "delta":
                ls.applyDelta(threadRoomId, evt.payload);
                break;
              case "think":
                ls.applyThink(threadRoomId, evt.payload);
                break;
              case "step":
                ls.applyStep(threadRoomId, evt.payload);
                break;
              case "plan":
                ls.applyPlan(threadRoomId, evt.payload);
                break;
              case "subagent":
                ls.applySubagent(threadRoomId, evt.payload);
                break;
              case "chat_message":
                ls.handOff(threadRoomId, evt.payload.turn, evt.payload.message.id);
                setMessages((prev) => mergeById(prev, [evt.payload.message]));
                break;
              case "turn_end":
                ls.endTurn(threadRoomId, evt.payload.turn);
                onTaskRefreshRef.current();
                break;
            }
          },
        }),
      );
    }

    return () => {
      ctrl.abort();
      unsub();
    };
  }, [client, isPreview, threadRoomId]);

  useEffect(() => {
    setSessionSse(false);
    if (!selectedSessionId) {
      setSessionState(createInitialSessionState(null, []));
      return undefined;
    }
    const seed = PREVIEW_SESSION_TRANSCRIPTS[selectedSessionId];
    if (!client || isPreview || !activeUrl) {
      const fallbackHead = linkedSessionsRef.current.find((s) => s.id === selectedSessionId) ?? seed?.session ?? null;
      setSessionState(createInitialSessionState(fallbackHead, seed?.events ?? []));
      return undefined;
    }
    const ctrl = new AbortController();
    client
      .sessionTranscript(selectedSessionId, { after: 0 })
      .then((tr) => {
        if (ctrl.signal.aborted || !tr || !Array.isArray(tr.events)) return;
        setSessionState(createInitialSessionState(tr.session ?? null, tr.events));
        const maxSeq = tr.events.reduce((m, e) => Math.max(m, e.seq), 0);
        fireAndForget(
          followSessionLive({
            baseUrl: activeUrl,
            accessToken,
            sessionId: selectedSessionId,
            after: maxSeq,
            signal: ctrl.signal,
            onConnection: setSessionSse,
            onEvent: (evt) => setSessionState((prev) => reduceSessionStream(prev, evt)),
          }),
        );
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [accessToken, activeUrl, client, isPreview, selectedSessionId]);

  const activeSessionHead = sessionState.head ?? linkedSessions.find((s) => s.id === selectedSessionId) ?? null;
  const sessionRunning = Boolean(
    (activeSessionHead && "running" in activeSessionHead && activeSessionHead.running) ||
    activeSessionHead?.status?.toLowerCase() === "running",
  );

  useEffect(() => {
    if (!sessionRunning && !sessionState.thinkSince) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sessionRunning, sessionState.thinkSince]);

  const handleLoadEarlier = async () => {
    if (!client || threadRoomId === null || messages.length === 0) return;
    setLoadingEarlier(true);
    try {
      const page = await client.history(threadRoomId, { before: messages[0]!.id });
      const older = page.chat ?? [];
      setMessages((prev) => mergeById(older, prev));
      if (older.length === 0) setEarlier(false);
    } finally {
      setLoadingEarlier(false);
    }
  };

  const handleInterruptSession = async () => {
    if (!selectedSessionId) return;
    setSessionState((prev) => ({
      ...prev,
      head: prev.head ? { ...prev.head, running: false, status: "interrupted", doing: null } : prev.head,
      streamingText: "",
      thinkingText: "",
    }));
    if (client) await client.interruptSession(selectedSessionId).catch(() => undefined);
    pushToast({ tone: "info", title: "Session interrupted" });
  };

  const mergedMessages = useMemo(() => mergeById(messages, localThreadMessages), [messages, localThreadMessages]);
  const mergedSteps = useMemo(() => {
    const seen = new Set(sessionState.steps.map((s) => s.seq));
    return [...sessionState.steps, ...localSessionSteps.filter((s) => !seen.has(s.seq))];
  }, [localSessionSteps, sessionState.steps]);

  const openFile = (file: ChatFile) => store.getState().openFileViewer(file, "modal");

  return (
    <Card data-testid="task-unified-thread">
      <CardBody className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--eh-border-subtle)] pb-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Icon name="message" className="h-4 w-4 text-[var(--eh-accent)]" aria-hidden="true" />
            <span className="text-list font-semibold text-[var(--eh-text)]">Task Thread · {taskKey}</span>
            {mode === "thread" && threadSse && <Badge tone="success">Live</Badge>}
            {mode === "session" && sessionSse && <Badge tone="success">SSE Live</Badge>}
          </div>

          {threadRoomId !== null && linkedSessions.length > 0 && (
            <SegmentedControl
              size="sm"
              aria-label="Task thread view mode"
              value={mode}
              onChange={onModeChange}
              options={[
                { value: "thread", label: "Thread" },
                { value: "session", label: `Session (${linkedSessions.length})` },
              ]}
            />
          )}
        </div>

        {linkedSessions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {linkedSessions.map((sess) => {
              const selected = mode === "session" && selectedSessionId === sess.id;
              const running = sess.status?.toLowerCase() === "running";
              return (
                <div
                  key={sess.id}
                  data-testid={`task-linked-session-${sess.id}`}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-caption",
                    selected
                      ? "border-[var(--eh-accent)] bg-[var(--eh-accent-soft)]/50"
                      : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/60",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(sess.id);
                      onModeChange("session");
                    }}
                    className="inline-flex min-w-0 items-center gap-1.5 text-left"
                  >
                    <Icon name="terminal" className="h-3 w-3 shrink-0 text-[var(--eh-accent)]" />
                    <span className="max-w-[180px] truncate font-medium text-[var(--eh-text)]">{sess.title}</span>
                    <Badge tone={sessionTone(sess.status)} dot={running}>
                      {sess.status}
                    </Badge>
                    {sess.branch && <span className="font-mono text-micro text-[var(--eh-text-faint)]">{sess.branch}</span>}
                  </button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Open full session ${sess.title}`}
                    iconLeft={<Icon name="external-link" className="h-3 w-3" />}
                    onClick={() => store.getState().navigate({ kind: "session", sessionId: sess.id })}
                  />
                </div>
              );
            })}
          </div>
        )}

        {mode === "session" && selectedSessionId ? (
          <div className="flex flex-col gap-3">
            {activeSessionHead && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-[var(--eh-text-muted)]">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={sessionTone(activeSessionHead.status)} dot={sessionRunning}>
                    {activeSessionHead.status}
                  </Badge>
                  {activeSessionHead.place && <span>{activeSessionHead.place}</span>}
                  {activeSessionHead.cwd && <span className="font-mono text-micro">{activeSessionHead.cwd}</span>}
                </div>
                {sessionRunning && (
                  <Button
                    size="sm"
                    variant="secondary"
                    iconLeft={<Icon name="pause-octagon" className="h-3.5 w-3.5" />}
                    onClick={() => fireAndForget(handleInterruptSession())}
                  >
                    Interrupt
                  </Button>
                )}
              </div>
            )}

            <SessionTranscriptView
              steps={mergedSteps}
              thinkingText={sessionState.thinkingText}
              thinkSince={sessionState.thinkSince}
              streamingText={sessionState.streamingText}
              isRunning={sessionRunning}
              activeLabel={activeSessionHead?.doing ?? "Running session…"}
              headSince={activeSessionHead?.since}
              nowMs={nowMs}
              collapseToolGroups
              emptyText="No runner transcript events yet. Send an instruction below."
              onOpenFile={openFile}
              onOpenExternal={onOpenExternal}
            />
          </div>
        ) : threadRoomId !== null ? (
          <div className="flex flex-col gap-3">
            {earlier && (
              <div className="flex justify-center">
                <Button size="sm" variant="ghost" loading={loadingEarlier} onClick={() => fireAndForget(handleLoadEarlier())}>
                  Load earlier messages
                </Button>
              </div>
            )}

            {loadingThread && mergedMessages.length === 0 ? (
              <ActivityLoader size="sm" label="Loading task thread…" />
            ) : mergedMessages.length === 0 && !liveTurn ? (
              <p className="text-caption text-[var(--eh-text-muted)]">
                No messages in this task thread yet. Send an instruction below to start or steer {taskKey}.
              </p>
            ) : (
              mergedMessages.map((msg) =>
                msg.mine ? (
                  <div
                    key={msg.id}
                    data-testid={`task-thread-msg-${msg.id}`}
                    className="ml-auto flex max-w-[82%] flex-col gap-1 rounded-[var(--eh-radius-card)] rounded-br-[6px] border border-[var(--eh-bubble-mine-edge)] bg-[var(--eh-bubble-mine)] px-3.5 py-2.5 text-list text-[var(--eh-on-bubble-mine)]"
                  >
                    <Markdown source={msg.text} onOpenLink={onOpenExternal} />
                    <span className="text-right text-micro opacity-70">{msg.time}</span>
                  </div>
                ) : (
                  <div
                    key={msg.id}
                    data-testid={`task-thread-msg-${msg.id}`}
                    className="rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/40 px-3.5 py-2.5"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-micro text-[var(--eh-text-faint)]">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--eh-text)]">
                        <LivingEmberMark size={13} state="idle" />
                        {emberName}
                      </span>
                      <span>{msg.time}</span>
                    </div>
                    <Markdown source={msg.text} onOpenLink={onOpenExternal} />
                    <InlineTurnTrace
                      msg={msg}
                      isPreview={isPreview}
                      onOpenSession={(sessionId) => store.getState().navigate({ kind: "session", sessionId })}
                    />
                  </div>
                ),
              )
            )}

            {liveTurn && typeof liveTurn.text === "string" && <LiveTurnView live={liveTurn} onOpenLink={onOpenExternal} />}
          </div>
        ) : (
          <p className="text-caption text-[var(--eh-text-muted)]">
            No thread room or runner session attached yet. Send a message below to kick off {taskKey}.
          </p>
        )}
      </CardBody>
    </Card>
  );
}
