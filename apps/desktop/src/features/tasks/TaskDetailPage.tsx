import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/api/client.ts";
import type { ChatFile, ChatMsg, Issue, NodeCard, NodeLink, Project, RunnerSession, SessionStep, TaskPage } from "@/api/types.ts";
import type { Author } from "@/api/wire.ts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Input,
  Markdown,
  ProgressBar,
  Section,
  SegmentedControl,
  Select,
  Switch,
  Textarea,
  cn,
  useToast,
  Icon,
} from "@/design-system/index.ts";
import { XReplyCard } from "@/features/chat/XReplyCard.tsx";
import { DecisionCard } from "@/features/needsYou/DecisionCard.tsx";
import { NodeContextPanel } from "@/features/projects/NodeContextPanel.tsx";
import { CompactComposerBar } from "@/features/sessions/SessionTranscriptView.tsx";
import {
  PREVIEW_ISSUES,
  PREVIEW_SESSIONS,
  fireAndForget,
  formatDayLabel,
  formatRelativeTime,
  goalDotVar,
  resolvePreviewTaskPage,
  usePhase3Client,
} from "@/features/phase3Data.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { TaskPlanChecklist } from "./TaskPlanChecklist.tsx";
import { TaskThreadPanel } from "./TaskThreadPanel.tsx";
import {
  applyTaskLiveOverlay,
  deriveTaskIdleDiagnostic,
  getTaskLiveActivityLine,
  isTaskLiveRunning,
  isTaskStarting,
  type TaskIdleActionKind,
} from "./taskHierarchy.ts";

const EMPTY_ISSUES: readonly Issue[] = [];
const EMPTY_PROJECTS: readonly Project[] = [];
const EMPTY_SESSIONS: readonly RunnerSession[] = [];

export interface TaskDetailPageProps {
  taskId: number;
  isMac: boolean;
  onOpenExternal: (url: string) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function landedTone(landed?: string | null): "success" | "warn" | "danger" | "neutral" {
  switch (landed) {
    case "landed":
      return "success";
    case "partly":
      return "warn";
    case "not_landed":
      return "danger";
    default:
      return "neutral";
  }
}

function formatTaskStatusLabel(task: TaskPage, isLiveRunning: boolean, starting: boolean): string {
  if (isLiveRunning) return starting ? "Starting…" : "Working";
  if (task.status === "waiting") return "Needs you";
  if (task.status === "working") return "Not running";
  if (task.status === "done") return "Done";
  if (task.status === "canceled") return "Archived";
  return "To do";
}

/** Case-file detail view for a single task: header controls, Decision card, Plan checklist, findings, runs, history & reply composer. */
export function TaskDetailPage({ taskId, isMac, onOpenExternal }: TaskDetailPageProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const connectionMode = useWorkspace((s) => s.connectionMode);
  const emberName = useWorkspace((s) => s.state?.emberName?.name?.trim() || "Ember");
  const taskLive = useWorkspace((s) => s.taskLiveById[taskId]);
  const storeIssues = useWorkspace((s) => s.state?.issues ?? EMPTY_ISSUES);
  const storeProjects = useWorkspace((s) => s.state?.projects ?? EMPTY_PROJECTS);
  const storeSessions = useWorkspace((s) => s.state?.sessions ?? EMPTY_SESSIONS);
  const storeMySessions = useWorkspace((s) => s.state?.mySessions ?? EMPTY_SESSIONS);

  const isPreview = connectionMode === "preview";

  const [fetchedPage, setFetchedPage] = useState<TaskPage | null>(null);
  const [fetchedSessions, setFetchedSessions] = useState<RunnerSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [threadMode, setThreadMode] = useState<"thread" | "session">("thread");
  const [localThreadMsgs, setLocalThreadMsgs] = useState<ChatMsg[]>([]);
  const [localSessionSteps, setLocalSessionSteps] = useState<SessionStep[]>([]);
  const [nodeContextSeed, setNodeContextSeed] = useState<{ card?: NodeCard | null; links?: NodeLink[] }>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [editingBody, setEditingBody] = useState(false);
  const [bodyDraft, setBodyDraft] = useState("");
  const [confirmStop, setConfirmStop] = useState(false);

  const [replyText, setReplyText] = useState("");
  const [replyFiles, setReplyFiles] = useState<ChatFile[]>([]);
  const [sendingReply, setSendingReply] = useState(false);
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const briefSectionRef = useRef<HTMLDivElement | null>(null);
  const lastLiveUpdatedRef = useRef<string | null>(null);

  const refreshTaskAndSessions = useCallback(() => {
    if (!client) return;
    client
      .getTask(taskId)
      .then((fresh) => setFetchedPage(fresh))
      .catch(() => undefined);
    if (typeof client.listSessions === "function") {
      client
        .listSessions({ task: taskId })
        .then((list) => setFetchedSessions(Array.isArray(list) ? list : []))
        .catch(() => undefined);
    }
  }, [client, taskId]);

  useEffect(() => {
    setRenaming(false);
    setEditingBody(false);
    setConfirmStop(false);
    setReplyFiles([]);
    setLoadError(null);
    setFetchedSessions([]);
    setSelectedSessionId(null);
    setThreadMode("thread");
    setLocalThreadMsgs([]);
    setLocalSessionSteps([]);
    setNodeContextSeed({});
    if (!client) {
      setFetchedPage(null);
      return undefined;
    }
    const ctrl = new AbortController();
    setLoading(true);
    client
      .getTask(taskId, ctrl.signal)
      .then((page) => {
        if (!ctrl.signal.aborted) {
          setFetchedPage(page);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) {
          // A task that isn't there (a mention of a number that was never a task) is "not found", not a failure.
          if (err instanceof ApiError && err.status === 404) setFetchedPage(null);
          else setLoadError(err instanceof Error ? err.message : "Could not load task");
          setLoading(false);
        }
      });
    if (typeof client.listSessions === "function") {
      client
        .listSessions({ task: taskId })
        .then((list) => {
          if (!ctrl.signal.aborted) setFetchedSessions(Array.isArray(list) ? list : []);
        })
        .catch(() => undefined);
    }
    return () => ctrl.abort();
  }, [client, taskId]);

  useEffect(() => {
    if (!client || !taskLive?.updatedAt) return undefined;
    if (lastLiveUpdatedRef.current === taskLive.updatedAt) return undefined;
    lastLiveUpdatedRef.current = taskLive.updatedAt;
    const timer = setTimeout(refreshTaskAndSessions, 300);
    return () => clearTimeout(timer);
  }, [client, refreshTaskAndSessions, taskLive?.updatedAt]);

  const previewFallback = useMemo(
    () =>
      resolvePreviewTaskPage(
        taskId,
        isPreview ? [...storeIssues, ...PREVIEW_ISSUES] : storeIssues,
        isPreview && storeSessions.length <= 1 ? PREVIEW_SESSIONS : storeSessions,
      ),
    [isPreview, storeIssues, storeSessions, taskId],
  );

  const rawTask: TaskPage | null = fetchedPage ?? previewFallback;
  const task: TaskPage | null = rawTask ? applyTaskLiveOverlay(rawTask, taskLive) : null;

  const linkedSessions = useMemo(() => {
    const candidates: RunnerSession[] = [
      ...fetchedSessions,
      ...(task?.sessions ?? []),
      ...storeSessions.filter((s) => s.tasks.includes(taskId)),
      ...storeMySessions.filter((s) => s.tasks.includes(taskId)),
      ...(isPreview ? PREVIEW_SESSIONS.filter((s) => s.tasks.includes(taskId)) : []),
    ];
    const byId = new Map<string, RunnerSession>();
    for (const s of candidates) {
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
    const stubSession = (sid: string, running: boolean, title?: string | null, place?: string | null, since?: string | null) => {
      if (byId.has(sid)) return;
      byId.set(sid, {
        id: sid,
        machine: place ?? "hut",
        place: place ?? "Workstation",
        title: title ?? sid,
        project: task?.project ?? "Workspace",
        status: running ? "running" : "idle",
        updatedAt: task?.updated ?? new Date().toISOString(),
        doing: null,
        account: null,
        accountName: null,
        cwd: null,
        branch: null,
        ask: null,
        last: null,
        statusLine: null,
        since: since ?? null,
        direct: false,
        model: null,
        effort: null,
        question: null,
        tasks: [taskId],
        room: task?.threadRoom ?? task?.thread?.room ?? 0,
      });
    };
    if (task?.live?.run?.session) {
      stubSession(
        task.live.run.session,
        task.live.state === "running",
        task.live.run.title ?? undefined,
        task.live.run.place ?? task.live.run.machine ?? undefined,
        task.live.since,
      );
    }
    for (const run of task?.runs ?? []) {
      if (run.session) {
        stubSession(run.session, run.status === "running", run.title, run.machine, run.started);
      }
    }
    return [...byId.values()];
  }, [fetchedSessions, isPreview, storeMySessions, storeSessions, task, taskId]);

  const threadRoomId = task ? (task.threadRoom ?? task.thread?.room ?? null) : null;
  const effectiveSessionId =
    selectedSessionId && linkedSessions.some((s) => s.id === selectedSessionId) ? selectedSessionId : (linkedSessions[0]?.id ?? null);
  const effectiveMode: "thread" | "session" =
    threadRoomId === null && effectiveSessionId !== null ? "session" : linkedSessions.length === 0 ? "thread" : threadMode;

  const patchLocalTask = (patch: Partial<TaskPage>) => {
    setFetchedPage((prev) => {
      const base = prev ?? task;
      return base ? { ...base, ...patch } : null;
    });
  };

  const clearLive = (): Partial<TaskPage> => (task?.live ? { live: { ...task.live, state: "idle", run: null, doing: null } } : {});

  const handleToggleDone = async () => {
    if (!task) return;
    const nextDone = task.status !== "done";
    patchLocalTask({
      status: nextDone ? "done" : "todo",
      section: nextDone ? "done" : "not_started",
      ...(nextDone ? clearLive() : {}),
    });
    try {
      if (client) {
        await client.applySettings({ todoDone: task.id, done: nextDone });
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "success", title: nextDone ? "Task completed" : "Task reopened", description: task.key });
    } catch (err: unknown) {
      pushToast({ tone: "danger", title: "Update failed", description: err instanceof Error ? err.message : "Error" });
    }
  };

  const handlePark = async () => {
    if (!task) return;
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
    patchLocalTask({ status: "waiting", section: "idle", ...clearLive() });
    try {
      if (client) {
        await client.applySettings({ todoPark: task.id, until });
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "info", title: "Parked for 3 days", description: task.key });
    } catch (err: unknown) {
      pushToast({ tone: "danger", title: "Could not park task", description: err instanceof Error ? err.message : "Error" });
    }
  };

  const handleArchive = async () => {
    if (!task) return;
    patchLocalTask({ section: "archived", ...clearLive() });
    try {
      if (client) {
        await client.applySettings({ taskArchive: task.id });
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "info", title: "Task archived", description: task.key });
    } catch (err: unknown) {
      pushToast({ tone: "danger", title: "Could not archive task", description: err instanceof Error ? err.message : "Error" });
    }
  };

  // Task keyboard shortcuts (`Cmd/Ctrl+D`, `Cmd/Ctrl+L`, `Ctrl+Cmd+A` / `Ctrl+Alt+A`).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const lower = e.key.toLowerCase();
      if (mod && !e.shiftKey && lower === "d") {
        e.preventDefault();
        fireAndForget(handleToggleDone());
      } else if (mod && !e.shiftKey && lower === "l") {
        e.preventDefault();
        fireAndForget(handlePark());
      } else if ((isMac ? e.ctrlKey && e.metaKey : e.ctrlKey && e.altKey) && lower === "a") {
        e.preventDefault();
        fireAndForget(handleArchive());
      }
    };
    const onMenuTaskShortcut = (e: Event) => {
      const detail = (e as CustomEvent<{ kind?: string }>).detail;
      if (detail?.kind === "taskMainAction") fireAndForget(handleToggleDone());
      else if (detail?.kind === "taskNotNow") fireAndForget(handlePark());
      else if (detail?.kind === "taskArchive") fireAndForget(handleArchive());
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("emberhut:task-shortcut", onMenuTaskShortcut);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("emberhut:task-shortcut", onMenuTaskShortcut);
    };
  });

  if (!task) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--eh-surface)] p-8">
        <EmptyState
          title={loading ? "Loading task…" : loadError ? "Could not load task" : `Task #${taskId} not found`}
          description={loadError ?? "Select another task from Tasks or return to the previous page."}
          action={
            <Button size="sm" variant="secondary" onClick={() => store.getState().goBack()}>
              Back
            </Button>
          }
        />
      </div>
    );
  }

  const isLiveRunning = isTaskLiveRunning(task);
  const isRunning = task.status === "working" || isLiveRunning;
  const isStarting = isTaskStarting(task);
  const activityLine = getTaskLiveActivityLine(task);
  const idleDiagnostic = !isLiveRunning ? deriveTaskIdleDiagnostic(task, emberName) : null;
  const modLabel = isMac ? "⌘" : "Ctrl+";

  const handleSaveRename = async () => {
    const next = titleDraft.trim();
    if (!next || next === task.title) {
      setRenaming(false);
      return;
    }
    patchLocalTask({ title: next });
    setRenaming(false);
    if (client) {
      await client.renameTask(task.id, next).catch(() => undefined);
    }
    pushToast({ tone: "success", title: "Title updated", description: task.key });
  };

  const handleSaveBody = async () => {
    patchLocalTask({ body: bodyDraft });
    setEditingBody(false);
    if (client) {
      await client.applySettings({ taskSet: { id: task.id, body: bodyDraft } }).catch(() => undefined);
      const fresh = await client.getTask(task.id).catch(() => null);
      if (fresh) setFetchedPage(fresh);
      await store.getState().refreshRoomState();
    }
    pushToast({ tone: "success", title: "Brief saved" });
  };

  const handleTaskSet = async (patch: {
    size?: string | null;
    deadline?: string | null;
    decideBy?: string | null;
    project?: number;
    ultra?: boolean;
    owner?: Author;
  }) => {
    const projectObj = patch.project !== undefined ? storeProjects.find((p) => p.id === patch.project) : undefined;
    patchLocalTask({
      ...(patch.size !== undefined ? { size: patch.size } : {}),
      ...(patch.deadline !== undefined ? { deadline: patch.deadline } : {}),
      ...(patch.decideBy !== undefined ? { decideBy: patch.decideBy } : {}),
      ...(patch.ultra !== undefined ? { ultra: patch.ultra } : {}),
      ...(patch.owner !== undefined ? { owner: patch.owner } : {}),
      ...(patch.project !== undefined ? { pid: patch.project, project: projectObj?.name ?? task.project } : {}),
    });
    if (client) {
      await client.applySettings({ taskSet: { id: task.id, ...patch } }).catch(() => undefined);
      const fresh = await client.getTask(task.id).catch(() => null);
      if (fresh) setFetchedPage(fresh);
      await store.getState().refreshRoomState();
    }
  };

  const handleStartWorker = async () => {
    if (task.owner !== "assistant") return;
    patchLocalTask({
      status: "working",
      section: "running",
      live: { ...(task.live ?? { alarm: false }), state: "running", doing: "Starting worker…", idle: null },
    });
    try {
      if (client) {
        await client.applySettings({ taskStart: task.id });
        const fresh = await client.getTask(task.id).catch(() => null);
        if (fresh) setFetchedPage(fresh);
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "success", title: "Worker started", description: task.key });
    } catch (err: unknown) {
      if (client) {
        const fresh = await client.getTask(task.id).catch(() => null);
        if (fresh) setFetchedPage(fresh);
      }
      pushToast({
        tone: "danger",
        title: "Could not start worker",
        description: err instanceof Error ? err.message : "Worker could not start.",
      });
    }
  };

  const handleIdleAction = (actionKind: TaskIdleActionKind) => {
    switch (actionKind) {
      case "add_brief":
        setBodyDraft(task.body ?? "");
        setEditingBody(true);
        briefSectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        break;
      case "start_now":
        fireAndForget(handleStartWorker());
        break;
      case "open_setup":
        store.getState().navigate({ kind: "onboarding" });
        break;
      case "check_claude":
        store.getState().navigate({ kind: "settings", pane: "credentials" });
        break;
      case "open_huts":
        store.getState().navigate({ kind: "machines" });
        break;
      case "open_agents":
        store.getState().navigate({ kind: "settings", pane: "agents" });
        break;
    }
  };

  const handleStopWorker = async () => {
    setConfirmStop(false);
    patchLocalTask({ status: "waiting", section: "idle", ...clearLive() });
    if (client) {
      await client.applySettings({ taskStop: task.id }).catch(() => undefined);
    }
    pushToast({ tone: "info", title: "Stopped active worker", description: task.key });
  };

  const handleSubmitDecision = async (choice: string) => {
    setSubmittingDecision(true);
    try {
      if (client) {
        await client.applySettings({ taskDecide: task.id, choice });
        const fresh = await client.getTask(task.id).catch(() => null);
        if (fresh) setFetchedPage(fresh);
      } else {
        patchLocalTask({
          status: "working",
          section: "running",
          decision: null,
          history: [...(task.history ?? []), { at: new Date().toISOString(), who: "owner", text: `Decided: ${choice}` }],
        });
      }
      pushToast({ tone: "success", title: "Decision sent", description: task.key });
    } catch (err: unknown) {
      pushToast({ tone: "danger", title: "Failed to decide", description: err instanceof Error ? err.message : "Error" });
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleMarkXPosted = async (artifactId: number, optionIndex: number) => {
    if (client) {
      await client.applySettings({ xPosted: artifactId, option: optionIndex });
      const fresh = await client.getTask(task.id).catch(() => null);
      if (fresh) setFetchedPage(fresh);
      await store.getState().refreshRoomState();
      return;
    }
    patchLocalTask({
      artifacts: (task.artifacts ?? []).map((art) =>
        art.id === artifactId && art.x
          ? {
              ...art,
              x: {
                ...art.x,
                posted: {
                  option: optionIndex,
                  text: art.x.replies[optionIndex]?.text ?? "",
                  at: new Date().toISOString(),
                },
              },
            }
          : art,
      ),
    });
  };

  const handleSendReply = async () => {
    const text = replyText.trim();
    if (!text && replyFiles.length === 0) return;
    setSendingReply(true);
    try {
      if (effectiveMode === "session" && effectiveSessionId) {
        if (client) {
          await client.sendToSession(effectiveSessionId, text, replyFiles);
        } else {
          setLocalSessionSteps((prev) => [
            ...prev,
            {
              seq: Math.max(9000, prev.length + 9000),
              turn: `local-${Date.now()}`,
              at: new Date().toISOString(),
              kind: "user",
              text,
              files: replyFiles,
            },
          ]);
        }
        pushToast({ tone: "success", title: "Sent to session" });
      } else if (threadRoomId !== null) {
        let msgId = -Date.now();
        if (client) {
          const reply = await client.steerThread(threadRoomId, { text, files: replyFiles });
          if (reply?.message) msgId = reply.message;
        }
        setLocalThreadMsgs((prev) => [
          ...prev,
          { id: msgId, mine: true, text, time: "Just now", at: new Date().toISOString(), files: replyFiles },
        ]);
        pushToast({ tone: "success", title: "Steered task thread", description: task.key });
      } else {
        if (client) {
          await client.messageTask(task.id, { text, files: replyFiles });
        }
        patchLocalTask({
          history: [...(task.history ?? []), { at: new Date().toISOString(), who: "owner", text }],
        });
        pushToast({ tone: "success", title: "Message sent to task", description: task.key });
      }
      setReplyText("");
      setReplyFiles([]);
    } catch (err: unknown) {
      pushToast({ tone: "danger", title: "Could not message task", description: err instanceof Error ? err.message : "Error" });
    } finally {
      setSendingReply(false);
    }
  };

  const handleAttachFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    for (const file of Array.from(fileList)) {
      if (client) {
        try {
          const uploaded = await client.uploadFile(file, file.name, file.type || "application/octet-stream");
          setReplyFiles((prev) => [...prev, uploaded]);
        } catch {
          pushToast({ tone: "danger", title: "Upload failed", description: file.name });
        }
      } else {
        setReplyFiles((prev) => [...prev, { name: file.name, kind: "file", url: "", path: file.name }]);
      }
    }
  };

  return (
    <div data-testid={`task-detail-${task.id}`} className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]">
      {/* Pinned Task Header */}
      <div className="shrink-0 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-6 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Button
              size="sm"
              variant="ghost"
              iconLeft={<Icon name="arrow-left" className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => store.getState().navigate({ kind: "tasks" })}
            >
              Tasks
            </Button>

            <Badge tone="neutral" className="font-mono">
              {task.key}
            </Badge>

            {task.project && (
              <span className="inline-flex items-center gap-1.5 text-caption font-medium text-[var(--eh-text-muted)]">
                <span aria-hidden="true" style={{ backgroundColor: goalDotVar(task.goal) }} className="h-2 w-2 rounded-full" />
                {task.project}
              </span>
            )}

            <Badge
              tone={
                task.status === "done"
                  ? "success"
                  : isLiveRunning
                    ? "info"
                    : idleDiagnostic &&
                        (idleDiagnostic.code === "no_brief" ||
                          idleDiagnostic.code === "no_agent" ||
                          idleDiagnostic.code === "provider_not_ready")
                      ? "warn"
                      : task.status === "waiting"
                        ? "accent"
                        : "neutral"
              }
              dot={isLiveRunning}
            >
              {formatTaskStatusLabel(task, isLiveRunning, isStarting)}
            </Badge>
            <PluginSlot slot="task.badge" inline context={{ taskId: task.id, task }} />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {task.thread?.parent && (
              <Button
                size="sm"
                variant="secondary"
                data-testid="task-parent-room-pill"
                iconLeft={<Icon name="git-branch" className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => {
                  if (task.thread?.anchor) fireAndForget(store.getState().jumpToMessage(task.thread.parent, task.thread.anchor));
                  else store.getState().selectRoom(task.thread!.parent);
                }}
              >
                ↳ {task.thread.parentName}
              </Button>
            )}

            {isRunning &&
              (confirmStop ? (
                <div className="inline-flex items-center gap-1 rounded-full border border-[var(--eh-danger)]/40 bg-[var(--eh-danger-soft)] px-2 py-1">
                  <span className="text-caption font-medium text-[var(--eh-danger-text)]">Stop worker?</span>
                  <Button size="sm" variant="danger" onClick={() => fireAndForget(handleStopWorker())}>
                    Stop
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmStop(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  iconLeft={<Icon name="square" className="h-3 w-3" aria-hidden="true" />}
                  onClick={() => setConfirmStop(true)}
                >
                  Stop worker
                </Button>
              ))}

            <Button
              size="sm"
              variant={task.status === "done" ? "secondary" : "primary"}
              shortcut={`${modLabel}D`}
              iconLeft={
                task.status === "done" ? <Icon name="play" className="h-3.5 w-3.5" /> : <Icon name="check-circle" className="h-3.5 w-3.5" />
              }
              onClick={() => fireAndForget(handleToggleDone())}
            >
              {task.status === "done" ? "Reopen" : "Done"}
            </Button>

            <Button
              size="sm"
              variant="secondary"
              shortcut={`${modLabel}L`}
              iconLeft={<Icon name="pause-circle" className="h-3.5 w-3.5" />}
              onClick={() => fireAndForget(handlePark())}
            >
              Not now
            </Button>

            <Button
              size="sm"
              variant="ghost"
              iconLeft={<Icon name="archive" className="h-3.5 w-3.5" />}
              onClick={() => fireAndForget(handleArchive())}
            >
              Archive
            </Button>
          </div>
        </div>

        {/* Editable Task Title */}
        <div className="mt-2.5">
          {renaming ? (
            <div className="flex items-center gap-2">
              <Input
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") fireAndForget(handleSaveRename());
                  if (e.key === "Escape") setRenaming(false);
                }}
                autoFocus
              />
              <Button
                size="sm"
                variant="primary"
                onClick={() => fireAndForget(handleSaveRename())}
                iconLeft={<Icon name="check" className="h-3.5 w-3.5" />}
              >
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRenaming(false)} iconLeft={<Icon name="x" className="h-3.5 w-3.5" />} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setTitleDraft(task.title);
                setRenaming(true);
              }}
              className="group/title inline-flex items-center gap-2 text-left text-section-title font-semibold leading-snug tracking-[-0.02em] text-[var(--eh-text)] hover:text-[var(--eh-accent)] focus-visible:outline-none focus-visible:underline"
            >
              <span>{task.title}</span>
              <Icon
                name="edit"
                className="h-3.5 w-3.5 text-[var(--eh-text-faint)] opacity-0 transition-opacity group-hover/title:opacity-100"
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Case File */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[960px] flex-col gap-5">
          {/* Live Working Status Banner */}
          {isLiveRunning && (
            <Card data-testid="task-live-working-banner" elevated>
              <CardBody className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Icon name="loader" className="mt-0.5 h-4.5 w-4.5 shrink-0 animate-spin text-[var(--eh-accent)]" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-list font-semibold text-[var(--eh-text)]">
                        {isStarting ? `Starting ${emberName}…` : `${emberName} is working`}
                      </span>
                      {(task.live?.since || task.live?.run?.started) && (
                        <span className="text-caption text-[var(--eh-text-muted)]">
                          started {formatRelativeTime(task.live?.since ?? task.live?.run?.started)}
                        </span>
                      )}
                    </div>
                    {(activityLine || task.plan?.current?.title) && (
                      <p className="mt-0.5 truncate text-caption text-[var(--eh-text-muted)]">
                        {activityLine ?? task.plan?.current?.title}
                        {task.plan?.current?.title && activityLine && task.plan.current.title !== activityLine
                          ? ` · Step: ${task.plan.current.title}`
                          : ""}
                      </p>
                    )}
                  </div>
                </div>
                {task.live?.run?.session && (
                  <Button
                    size="sm"
                    variant="secondary"
                    iconLeft={<Icon name="terminal" className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => store.getState().navigate({ kind: "session", sessionId: task.live!.run!.session! })}
                  >
                    Open session
                  </Button>
                )}
              </CardBody>
            </Card>
          )}

          {/* Idle / Blocked Diagnostic Banner */}
          {idleDiagnostic && (
            <Card data-testid="task-idle-diagnostic">
              <CardBody className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <Icon
                    name={
                      idleDiagnostic.code === "no_brief" ||
                      idleDiagnostic.code === "no_agent" ||
                      idleDiagnostic.code === "provider_not_ready"
                        ? "alert-triangle"
                        : "info"
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eh-warn)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-list font-semibold text-[var(--eh-text)]">{idleDiagnostic.title}</div>
                    <p className="mt-0.5 text-caption text-[var(--eh-text-muted)]">{idleDiagnostic.message}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {(idleDiagnostic.code === "no_agent" || idleDiagnostic.code === "provider_not_ready") && (
                    <Button size="sm" variant="secondary" onClick={() => handleIdleAction("check_claude")}>
                      Check Claude
                    </Button>
                  )}
                  {idleDiagnostic.actionLabel && idleDiagnostic.actionKind && (
                    <Button size="sm" variant="primary" onClick={() => handleIdleAction(idleDiagnostic.actionKind!)}>
                      {idleDiagnostic.actionLabel}
                    </Button>
                  )}
                </div>
              </CardBody>
            </Card>
          )}

          {/* Active Decision Card */}
          {task.decision && task.status === "waiting" && (
            <DecisionCard
              taskId={task.id}
              taskKey={task.key}
              title={task.title}
              projectName={task.project}
              goalId={task.goal}
              decideBy={task.decideBy}
              hardBy={task.hardDeadline}
              decision={task.decision}
              artifacts={task.artifacts}
              submitting={submittingDecision}
              onOpenExternal={onOpenExternal}
              onOpenFile={(file) =>
                store.getState().openFileViewer({ name: file.name, url: file.url, kind: "file", path: file.url }, "modal")
              }
              onSubmitChoice={handleSubmitDecision}
              onMarkXPosted={handleMarkXPosted}
            />
          )}

          {/* Interactive Plan Checklist (compact on top) */}
          <TaskPlanChecklist
            plan={task.fullPlan}
            summary={task.plan ?? task.fullPlan?.summary}
            isRunning={isLiveRunning}
            onOpenExternal={onOpenExternal}
          />

          {/* Metadata Controls Grid */}
          <Card>
            <CardBody className="grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-2 lg:grid-cols-5">
              <div className="flex flex-col gap-1.5">
                <span className="text-caption font-medium text-[var(--eh-text)]">Assigned to</span>
                <SegmentedControl
                  size="sm"
                  fullWidth
                  aria-label="Assigned to"
                  value={task.owner === "owner" ? "owner" : "assistant"}
                  onChange={(v) => fireAndForget(handleTaskSet({ owner: v }))}
                  options={[
                    { value: "assistant", label: emberName },
                    { value: "owner", label: "Me" },
                  ]}
                />
              </div>

              <Select
                label="Project"
                value={task.pid ? String(task.pid) : "none"}
                onChange={(v) => fireAndForget(handleTaskSet({ project: v === "none" ? undefined : Number.parseInt(v, 10) }))}
                options={[{ value: "none", label: "No project" }, ...storeProjects.map((p) => ({ value: String(p.id), label: p.name }))]}
              />

              <div className="flex flex-col gap-1.5">
                <span className="text-caption font-medium text-[var(--eh-text)]">Size</span>
                <SegmentedControl
                  size="sm"
                  fullWidth
                  aria-label="Task size"
                  value={task.size ?? "none"}
                  onChange={(v) => fireAndForget(handleTaskSet({ size: v === "none" ? null : v }))}
                  options={[
                    { value: "none", label: "—" },
                    { value: "S", label: "S" },
                    { value: "M", label: "M" },
                    { value: "L", label: "L" },
                  ]}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="task-deadline-input" className="text-caption font-medium text-[var(--eh-text)]">
                  Deadline {task.deadline ? `(${formatDayLabel(task.deadline)})` : ""}
                </label>
                <input
                  id="task-deadline-input"
                  type="date"
                  value={task.deadline ?? ""}
                  onChange={(e) => fireAndForget(handleTaskSet({ deadline: e.target.value || null }))}
                  className="h-9 rounded-[var(--eh-radius-md)] border border-[var(--eh-border)] bg-[var(--eh-surface)] px-2.5 text-list text-[var(--eh-text)] focus:border-[var(--eh-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--eh-focus-ring)]"
                />
              </div>

              <div className="flex items-end pb-1">
                <Switch
                  checked={Boolean(task.ultra)}
                  onCheckedChange={(checked) => fireAndForget(handleTaskSet({ ultra: checked }))}
                  label="Ultra swarm"
                  description={task.model ?? undefined}
                />
              </div>
            </CardBody>
          </Card>

          {/* Unified Slack-style Task Thread & Embedded Runner Session */}
          <TaskThreadPanel
            taskKey={task.key}
            threadRoomId={threadRoomId}
            linkedSessions={linkedSessions}
            selectedSessionId={effectiveSessionId}
            onSelectSession={(sid) => setSelectedSessionId(sid)}
            mode={effectiveMode}
            onModeChange={setThreadMode}
            localThreadMessages={localThreadMsgs}
            localSessionSteps={localSessionSteps}
            onTaskRefresh={refreshTaskAndSessions}
            onContextLoaded={(card, links) => setNodeContextSeed({ card, links })}
            onOpenExternal={onOpenExternal}
          />

          {/* ADR 0038 Node Summary Card & Sideways Links */}
          {threadRoomId !== null && (
            <Section title="Node summary & links" count={nodeContextSeed.links?.length ?? 0} collapsible defaultExpanded>
              <NodeContextPanel roomId={threadRoomId} compact initialCard={nodeContextSeed.card} initialLinks={nodeContextSeed.links} />
            </Section>
          )}

          {/* Active Ultra Swarm Banner */}
          {task.ultraRun?.on && (
            <Card elevated>
              <CardBody className="flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon name="sparkles" className="h-4 w-4 text-[var(--eh-accent)]" aria-hidden="true" />
                    <span className="text-list font-semibold text-[var(--eh-text)]">Ultra Parallel Run</span>
                    <Badge tone="info" dot>
                      {task.ultraRun.running} running · {task.ultraRun.done}/{task.ultraRun.total} complete
                    </Badge>
                  </div>
                  <span className="text-caption tabular-nums text-[var(--eh-text-muted)]">
                    {task.ultraRun.spent.toLocaleString()} / {task.ultraRun.budget.toLocaleString()} tokens
                  </span>
                </div>
                <ProgressBar
                  value={Math.min(100, Math.round((task.ultraRun.spent / Math.max(1, task.ultraRun.budget)) * 100))}
                  tone="accent"
                  size="sm"
                />
                {task.ultraRun.agents.length > 0 && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {task.ultraRun.agents.map((ag) => (
                      <button
                        key={ag.id}
                        type="button"
                        onClick={() => {
                          if (ag.viewer) store.getState().navigate({ kind: "session", sessionId: ag.viewer });
                        }}
                        className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-3 py-2 text-left transition-colors hover:bg-[var(--eh-hover)]"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-caption font-semibold text-[var(--eh-text)]">{ag.name ?? "Agent"}</div>
                          <div className="truncate text-caption text-[var(--eh-text-muted)]">{ag.last ?? ag.state}</div>
                        </div>
                        <Badge tone={ag.state === "running" ? "info" : "neutral"}>{ag.state ?? "idle"}</Badge>
                      </button>
                    ))}
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {/* Brief & Notes */}
          <div ref={briefSectionRef}>
            <Section
              title="Brief"
              action={
                !editingBody && (
                  <Button
                    size="sm"
                    variant="ghost"
                    iconLeft={<Icon name="edit" className="h-3 w-3" aria-hidden="true" />}
                    onClick={() => {
                      setBodyDraft(task.body ?? "");
                      setEditingBody(true);
                    }}
                  >
                    Edit
                  </Button>
                )
              }
            >
              <Card>
                <CardBody className="p-4">
                  {editingBody ? (
                    <div className="flex flex-col gap-2.5">
                      <Textarea
                        aria-label="Task brief"
                        value={bodyDraft}
                        onChange={(e) => setBodyDraft(e.target.value)}
                        rows={5}
                        maxRows={12}
                        autoFocus
                      />
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setEditingBody(false)}>
                          Cancel
                        </Button>
                        <Button size="sm" variant="primary" onClick={() => fireAndForget(handleSaveBody())}>
                          Save brief
                        </Button>
                      </div>
                    </div>
                  ) : task.body ? (
                    <Markdown source={task.body} onOpenLink={onOpenExternal} />
                  ) : (
                    <p className="text-caption text-[var(--eh-text-faint)]">No brief written yet.</p>
                  )}
                </CardBody>
              </Card>
            </Section>
          </div>

          {/* Subtasks */}
          {task.subtasks && task.subtasks.length > 0 && (
            <Section title="Subtasks" count={task.subtasks.length} collapsible defaultExpanded>
              <Card>
                <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)]">
                  {task.subtasks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => store.getState().navigate({ kind: "task", taskId: sub.id })}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--eh-hover)]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="font-mono text-caption text-[var(--eh-text-faint)]">{sub.key}</span>
                        <span
                          className={cn(
                            "truncate text-list font-medium",
                            sub.status === "done" && "line-through text-[var(--eh-text-muted)]",
                          )}
                        >
                          {sub.title}
                        </span>
                      </div>
                      <Badge tone={sub.status === "done" ? "success" : sub.status === "working" ? "info" : "neutral"}>{sub.status}</Badge>
                    </button>
                  ))}
                </div>
              </Card>
            </Section>
          )}

          {/* Findings Table */}
          {task.findings && task.findings.length > 0 && (
            <Section title="Findings" count={task.findings.length} collapsible defaultExpanded>
              <div className="overflow-x-auto rounded-[12px] border border-[var(--eh-border)]">
                <table className="w-full border-collapse text-left text-caption">
                  <thead className="bg-[var(--eh-surface-raised)] text-caption font-semibold uppercase tracking-[0.04em] text-[var(--eh-text-muted)]">
                    <tr>
                      <th className="border-b border-[var(--eh-border)] px-3.5 py-2">Finding</th>
                      <th className="border-b border-[var(--eh-border)] px-3.5 py-2">Status</th>
                      <th className="border-b border-[var(--eh-border)] px-3.5 py-2">Fix</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--eh-border-subtle)] bg-[var(--eh-surface)]">
                    {task.findings.map((finding) => (
                      <tr key={finding.id} className="hover:bg-[var(--eh-hover)]/45">
                        <td className="px-3.5 py-2.5">
                          <span className="mr-2 font-mono text-micro text-[var(--eh-text-faint)]">{finding.key}</span>
                          <span className="font-medium text-[var(--eh-text)]">{finding.title}</span>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <Badge tone={landedTone(finding.landed)}>{finding.landed ?? finding.status}</Badge>
                        </td>
                        <td className="px-3.5 py-2.5">
                          {finding.fixedBy ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => store.getState().navigate({ kind: "task", taskId: finding.fixedBy! })}
                              iconRight={<Icon name="arrow-up-right" className="h-3 w-3" aria-hidden="true" />}
                            >
                              #{finding.fixedBy}
                            </Button>
                          ) : (
                            <span className="text-[var(--eh-text-faint)]">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}

          {/* Artifacts */}
          {task.artifacts && task.artifacts.length > 0 && (
            <Section title="Artifacts" count={task.artifacts.length} collapsible defaultExpanded>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {task.artifacts.map((art) => (
                  <Card key={art.id} interactive>
                    <CardBody className="flex items-start justify-between gap-3 p-3.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <Icon name="file-code" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eh-accent)]" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="truncate text-list font-semibold text-[var(--eh-text)]">{art.name}</div>
                          {art.caption && <p className="mt-0.5 text-caption text-[var(--eh-text-muted)]">{art.caption}</p>}
                          <span className="text-micro text-[var(--eh-text-faint)]">{formatRelativeTime(art.at)}</span>
                        </div>
                      </div>
                      {art.url && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            const isWeb = /^https?:\/\//i.test(art.url) && !art.url.includes("/uploads/");
                            if (isWeb) {
                              onOpenExternal(art.url);
                            } else {
                              store.getState().openFileViewer({ name: art.name, url: art.url, kind: "file", path: art.url }, "modal");
                            }
                          }}
                          iconRight={<Icon name="external-link" className="h-3 w-3" aria-hidden="true" />}
                        >
                          Open
                        </Button>
                      )}
                    </CardBody>
                  </Card>
                ))}
              </div>
              {!(task.decision && task.status === "waiting") &&
                task.artifacts
                  .filter((art) => Boolean(art.x))
                  .map((art) => (
                    <div key={`task-x-${art.id}`} className="mt-3">
                      <XReplyCard artifact={art} compact={false} onOpenExternal={onOpenExternal} onMarkPosted={handleMarkXPosted} />
                    </div>
                  ))}
            </Section>
          )}

          {/* External Non-Session Runs */}
          {task.runs && task.runs.some((r) => !r.session) && (
            <Section title="Runs" count={task.runs.filter((r) => !r.session).length} collapsible defaultExpanded>
              <div className="flex flex-col gap-2">
                {task.runs
                  .filter((r) => !r.session)
                  .map((run) => (
                    <div
                      key={run.id}
                      className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--eh-border)] bg-[var(--eh-surface)] px-3.5 py-2.5 text-caption"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[var(--eh-text)]">{run.title}</div>
                        <div className="truncate text-caption text-[var(--eh-text-muted)]">{run.machine}</div>
                      </div>
                      <Badge tone={run.status === "running" ? "info" : "neutral"} dot={run.status === "running"}>
                        {run.status}
                      </Badge>
                    </div>
                  ))}
              </div>
            </Section>
          )}

          {/* History Timeline */}
          {task.history && task.history.length > 0 && (
            <Section title="History" count={task.history.length} collapsible defaultExpanded>
              <Card>
                <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)]">
                  {task.history.map((moment, idx) => (
                    <div key={`${moment.at}-${idx}`} className="flex items-start justify-between gap-3 px-4 py-2.5 text-caption">
                      <div className="flex min-w-0 items-baseline gap-2">
                        <Badge tone={moment.who === "owner" ? "accent" : "neutral"}>{moment.who}</Badge>
                        <span className="text-[var(--eh-text)]">{moment.text}</span>
                      </div>
                      <span className="shrink-0 text-micro text-[var(--eh-text-faint)]">{formatRelativeTime(moment.at)}</span>
                    </div>
                  ))}
                </div>
              </Card>
            </Section>
          )}
        </div>
      </div>

      <CompactComposerBar
        ariaLabel="Message or steer task"
        attachAriaLabel="Attach file"
        placeholder={
          effectiveMode === "session" && effectiveSessionId
            ? "Steer or queue follow-up for selected session…"
            : `Reply or steer ${task.key} (Enter to send, Shift+Enter for newline)…`
        }
        text={replyText}
        onTextChange={setReplyText}
        files={replyFiles}
        onRemoveFile={(idx) => setReplyFiles((prev) => prev.filter((_, i) => i !== idx))}
        onAttachFiles={handleAttachFiles}
        sending={sendingReply}
        onSend={handleSendReply}
        hint={
          effectiveMode === "session" && effectiveSessionId
            ? "Steers selected session"
            : threadRoomId !== null
              ? "Steers task thread"
              : null
        }
      />
    </div>
  );
}
