import { useEffect, useMemo, useState } from "react";
import type {
  AnchorThread,
  AreaTree,
  FacetPick,
  Goal,
  Issue,
  Project,
  RunnerSession,
  TaskFilter,
  TaskState,
  TaskStatus,
  TaskView,
} from "@/api/types.ts";
import {
  Badge,
  Button,
  Chip,
  EmptyState,
  IconButton,
  Input,
  Section,
  SegmentedControl,
  Select,
  cn,
  useToast,
  Icon,
} from "@/design-system/index.ts";
import {
  PREVIEW_AREAS,
  PREVIEW_ISSUES,
  PREVIEW_SESSIONS,
  PREVIEW_TASK_VIEWS,
  fireAndForget,
  formatDayLabel,
  goalDotVar,
  usePhase3Client,
} from "@/features/phase3Data.ts";
import { MoveToTaskDialog } from "@/features/sessions/MoveToTaskDialog.tsx";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { CreateTaskDialog } from "./CreateTaskDialog.tsx";
import { SaveViewDialog } from "./SaveViewDialog.tsx";
import {
  applyLocalTaskFilter,
  applyTaskLiveOverlay,
  buildProjectAreaHierarchy,
  deriveTaskIdleDiagnostic,
  deriveTaskState,
  filterWantsClosedTasks,
  getTaskLiveActivityLine,
  groupTasksBySection,
  isTaskLiveRunning,
  isTaskStarting,
  type TaskHierarchyItem,
  type TaskIdleActionKind,
} from "./taskHierarchy.ts";

const EMPTY_ISSUES: readonly Issue[] = [];
const EMPTY_AREAS: readonly AreaTree[] = [];
const EMPTY_PROJECTS: readonly Project[] = [];
const EMPTY_GOALS: readonly Goal[] = [];
const EMPTY_VIEWS: readonly TaskView[] = [];
const EMPTY_SESSIONS: readonly RunnerSession[] = [];

/** The statuses of a task that isn't finished: the list the page opens on. */
const OPEN_TASK_STATUSES: TaskStatus[] = ["todo", "working", "waiting"];
/** The server's most per request. */
const TASKS_PAGE_LIMIT = 200;

type ViewLayout = "hierarchy" | "sections";
type OwnerFilter = "all" | "owner" | "assistant";

export interface TasksPageProps {
  initialViewId?: string;
  initialOwner?: "owner" | "assistant";
}

function StatusGlyph({ state }: { state: TaskState }) {
  switch (state) {
    case "done":
      return <Icon name="check-circle" className="h-4 w-4 shrink-0 text-[var(--eh-success)]" aria-hidden="true" />;
    case "running":
      return <Icon name="loader" className="h-4 w-4 shrink-0 animate-spin text-[var(--eh-accent)]" aria-hidden="true" />;
    case "blocked":
      return <Icon name="alert-triangle" className="h-4 w-4 shrink-0 text-[var(--eh-danger)]" aria-hidden="true" />;
    case "needs_you":
      return <Icon name="pause-circle" className="h-4 w-4 shrink-0 text-[var(--eh-accent)]" aria-hidden="true" />;
    case "archived":
      return <Icon name="archive" className="h-4 w-4 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />;
    default:
      return <Icon name="circle" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />;
  }
}

function parseKeywordsPreview(raw: string): { facets: FacetPick[]; rest: string } {
  const facets: FacetPick[] = [];
  const restTokens: string[] = [];
  for (const token of raw.split(/\s+/).filter(Boolean)) {
    const low = token.toLowerCase();
    if (low === "owner:me" || low === "mine" || low === "@owner") {
      facets.push({ facet: "owner", values: ["owner"] });
    } else if (low === "owner:assistant" || low === "@assistant") {
      facets.push({ facet: "owner", values: ["assistant"] });
    } else if (low === "needs" || low === "waiting") {
      facets.push({ facet: "state", values: ["needs_you", "blocked"] });
    } else if (low === "working" || low === "running") {
      facets.push({ facet: "state", values: ["running"] });
    } else if (low === "done" || low === "completed") {
      facets.push({ facet: "state", values: ["done"] });
    } else {
      restTokens.push(token);
    }
  }
  return { facets, rest: restTokens.join(" ") };
}

/** Hierarchical Project > Area > Task > Subtask view with saved views, smart filter parsing, and quick triage actions. */
export function TasksPage({ initialViewId, initialOwner }: TasksPageProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const connectionMode = useWorkspace((s) => s.connectionMode);
  const emberName = useWorkspace((s) => s.state?.emberName?.name?.trim() || "Ember");
  const needsTotal = useWorkspace((s) => s.state?.needs?.total ?? 0);
  const storeIssues = useWorkspace((s) => s.state?.issues ?? EMPTY_ISSUES);
  const storeAreas = useWorkspace((s) => s.state?.areas ?? EMPTY_AREAS);
  const storeProjects = useWorkspace((s) => s.state?.projects ?? EMPTY_PROJECTS);
  const storeGoals = useWorkspace((s) => s.state?.goals ?? EMPTY_GOALS);
  const storeViews = useWorkspace((s) => s.state?.taskViews ?? EMPTY_VIEWS);
  const storeSessions = useWorkspace((s) => s.state?.sessions ?? EMPTY_SESSIONS);
  const storeMySessions = useWorkspace((s) => s.state?.mySessions ?? EMPTY_SESSIONS);
  const storeTaskThreads = useWorkspace((s) => s.state?.taskThreads);
  const taskLiveById = useWorkspace((s) => s.taskLiveById);

  const isPreview = connectionMode === "preview";

  const [remoteIssues, setRemoteIssues] = useState<Issue[] | null>(null);
  const [remoteClosedIssues, setRemoteClosedIssues] = useState<Issue[] | null>(null);
  const [localIssueOverrides, setLocalIssueOverrides] = useState<Record<number, Partial<Issue>>>({});
  const [createdPreviewIssues, setCreatedPreviewIssues] = useState<Issue[]>([]);
  const [savedViewsOverride, setSavedViewsOverride] = useState<TaskView[] | null>(null);
  const [trackTargetSession, setTrackTargetSession] = useState<RunnerSession | null>(null);

  const [layout, setLayout] = useState<ViewLayout>("hierarchy");
  const [activeViewId, setActiveViewId] = useState<string>(initialViewId ?? "builtin-open");
  const [searchText, setSearchText] = useState("");
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>(initialOwner ?? "all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [ultraOnly, setUltraOnly] = useState(false);
  const [customFacets, setCustomFacets] = useState<FacetPick[]>([]);
  const [parsingFilter, setParsingFilter] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [saveViewOpen, setSaveViewOpen] = useState(false);

  // Hydrate saved views & the open tasks when connected live; closed ones load only when the filter asks for them.
  useEffect(() => {
    if (!client) return undefined;
    const ctrl = new AbortController();
    Promise.all([
      client.listTaskViews(ctrl.signal).catch(() => null),
      client.listTasks({ status: OPEN_TASK_STATUSES, limit: TASKS_PAGE_LIMIT }).catch(() => null),
    ])
      .then(([views, tasks]) => {
        if (ctrl.signal.aborted) return;
        if (views) setSavedViewsOverride(views);
        if (tasks) setRemoteIssues(tasks);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [client]);

  useEffect(() => {
    if (initialViewId) setActiveViewId(initialViewId);
  }, [initialViewId]);

  useEffect(() => {
    setOwnerFilter(initialOwner ?? "all");
  }, [initialOwner]);

  const baseViews = useMemo(() => {
    if (savedViewsOverride) return savedViewsOverride;
    if (storeViews.length > 0) return storeViews;
    if (isPreview) return PREVIEW_TASK_VIEWS;
    return PREVIEW_TASK_VIEWS.slice(0, 5).map((v) => ({ ...v, count: 0 }));
  }, [isPreview, savedViewsOverride, storeViews]);

  const allAreas = useMemo(() => (storeAreas.length > 0 ? storeAreas : isPreview ? PREVIEW_AREAS : []), [isPreview, storeAreas]);

  const allSessions = useMemo(() => {
    const merged = [...storeSessions, ...storeMySessions];
    if (merged.length === 0) return isPreview ? PREVIEW_SESSIONS : [];
    const seen = new Set<string>();
    const out: RunnerSession[] = [];
    for (const s of merged) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
    }
    return out;
  }, [isPreview, storeMySessions, storeSessions]);

  const sessionsByTaskId = useMemo(() => {
    const map = new Map<number, RunnerSession[]>();
    for (const s of allSessions) {
      for (const tid of s.tasks) {
        const list = map.get(tid);
        if (list) list.push(s);
        else map.set(tid, [s]);
      }
    }
    return map;
  }, [allSessions]);

  const threadByTaskId = useMemo(() => {
    const map = new Map<number, AnchorThread>();
    for (const t of storeTaskThreads ?? []) map.set(t.task, t);
    return map;
  }, [storeTaskThreads]);

  const activeView = baseViews.find((v) => v.id === activeViewId) ?? baseViews[0] ?? null;

  const effectiveFilter: TaskFilter = useMemo(() => {
    const facets: FacetPick[] = [...customFacets];
    if (customFacets.length === 0 && activeView) {
      facets.push(...activeView.filter.facets);
    }
    if (ownerFilter !== "all") {
      facets.push({ facet: "owner", values: [ownerFilter] });
    }
    if (projectFilter !== "all") {
      facets.push({ facet: "project", values: [projectFilter] });
    }
    if (areaFilter !== "all") {
      facets.push({ facet: "area", values: [areaFilter] });
    }
    return {
      text: searchText,
      facets,
    };
  }, [activeView, areaFilter, customFacets, ownerFilter, projectFilter, searchText]);

  const wantsClosed = filterWantsClosedTasks(effectiveFilter);

  useEffect(() => {
    if (!client || !wantsClosed) return undefined;
    const ctrl = new AbortController();
    client
      .listTasks({ closed: true, limit: TASKS_PAGE_LIMIT })
      .then((tasks) => {
        if (!ctrl.signal.aborted) setRemoteClosedIssues(tasks);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [client, wantsClosed]);

  const allIssues = useMemo(() => {
    const storeById = new Map<number, Issue>();
    for (const iss of storeIssues) storeById.set(iss.id, iss);
    const base = remoteIssues
      ? remoteIssues.map((iss) => {
          const fresh = storeById.get(iss.id);
          if (!fresh) return iss;
          const remoteUpdated = Date.parse(iss.updated);
          const storeUpdated = Date.parse(fresh.updated);
          return Number.isFinite(storeUpdated) && (!Number.isFinite(remoteUpdated) || storeUpdated >= remoteUpdated) ? fresh : iss;
        })
      : isPreview && storeIssues.length <= 2
        ? PREVIEW_ISSUES
        : storeIssues;
    // The closed list is fetched after the open one, so its copy of a task just finished wins.
    const merged = [...(wantsClosed && remoteClosedIssues ? remoteClosedIssues : []), ...createdPreviewIssues, ...base];
    const seen = new Set<number>();
    const deduped: Issue[] = [];
    for (const raw of merged) {
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);
      const iss = applyTaskLiveOverlay(raw, taskLiveById[raw.id]);
      const ov = localIssueOverrides[iss.id];
      deduped.push(ov ? { ...iss, ...ov } : iss);
    }
    return deduped;
  }, [createdPreviewIssues, isPreview, localIssueOverrides, remoteClosedIssues, remoteIssues, storeIssues, taskLiveById, wantsClosed]);

  const filteredIssues = useMemo(
    () => applyLocalTaskFilter(allIssues, effectiveFilter, { ultraOnly }),
    [allIssues, effectiveFilter, ultraOnly],
  );

  const hierarchy = useMemo(
    () => buildProjectAreaHierarchy(storeProjects, allAreas, filteredIssues),
    [allAreas, filteredIssues, storeProjects],
  );

  const stateSections = useMemo(() => groupTasksBySection(filteredIssues), [filteredIssues]);
  const orphanSessions = useMemo(() => allSessions.filter((s) => s.tasks.length === 0), [allSessions]);

  const handleSelectView = (view: TaskView) => {
    setActiveViewId(view.id);
    setCustomFacets([]);
    const hasOwnerFacet = view.filter.facets.some((f) => f.facet === "owner");
    setOwnerFilter(hasOwnerFacet ? "all" : (initialOwner ?? "all"));
    setProjectFilter("all");
    setAreaFilter("all");
    setSearchText(view.filter.text);
  };

  const handleSmartParse = async () => {
    const raw = searchText.trim();
    if (!raw) return;
    setParsingFilter(true);
    try {
      if (client) {
        const parsed = await client.parseTaskFilter(raw, true);
        setCustomFacets(parsed.filter.facets);
        setSearchText(parsed.rest);
        if (parsed.chips.length > 0) {
          pushToast({
            tone: "info",
            title: "Applied smart filter",
            description: parsed.chips.map((c) => c.label).join(", "),
          });
        }
      } else {
        const parsed = parseKeywordsPreview(raw);
        if (parsed.facets.length > 0) {
          setCustomFacets(parsed.facets);
          setSearchText(parsed.rest);
          pushToast({
            tone: "info",
            title: "Parsed filter tokens",
            description: parsed.facets.map((f) => `${f.facet}: ${f.values.join(",")}`).join(" · "),
          });
        }
      }
    } catch {
      // Keep raw text search seamlessly
    } finally {
      setParsingFilter(false);
    }
  };

  const handleToggleDone = async (iss: Issue) => {
    const nextDone = iss.status !== "done";
    setLocalIssueOverrides((prev) => ({
      ...prev,
      [iss.id]: {
        status: nextDone ? "done" : "todo",
        section: nextDone ? "done" : "not_started",
      },
    }));
    try {
      if (client) {
        await client.applySettings({ todoDone: iss.id, done: nextDone });
        await store.getState().refreshRoomState();
      }
      pushToast({
        tone: "success",
        title: nextDone ? "Marked done" : "Reopened task",
        description: `${iss.key} · ${iss.title}`,
      });
    } catch (err: unknown) {
      setLocalIssueOverrides((prev) => {
        const next = { ...prev };
        delete next[iss.id];
        return next;
      });
      pushToast({
        tone: "danger",
        title: "Could not update task",
        description: err instanceof Error ? err.message : "Server error.",
      });
    }
  };

  const handleParkTask = async (iss: Issue) => {
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
    setLocalIssueOverrides((prev) => ({
      ...prev,
      [iss.id]: { status: "waiting", section: "idle" },
    }));
    try {
      if (client) {
        await client.applySettings({ todoPark: iss.id, until });
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "info", title: "Parked for 3 days", description: `${iss.key} · ${iss.title}` });
    } catch (err: unknown) {
      setLocalIssueOverrides((prev) => {
        const next = { ...prev };
        delete next[iss.id];
        return next;
      });
      pushToast({
        tone: "danger",
        title: "Could not park task",
        description: err instanceof Error ? err.message : "Server error.",
      });
    }
  };

  const handleArchiveTask = async (iss: Issue) => {
    setLocalIssueOverrides((prev) => ({
      ...prev,
      [iss.id]: { section: "archived" },
    }));
    try {
      if (client) {
        await client.applySettings({ taskArchive: iss.id });
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "info", title: "Archived task", description: `${iss.key} · ${iss.title}` });
    } catch (err: unknown) {
      setLocalIssueOverrides((prev) => {
        const next = { ...prev };
        delete next[iss.id];
        return next;
      });
      pushToast({
        tone: "danger",
        title: "Could not archive task",
        description: err instanceof Error ? err.message : "Server error.",
      });
    }
  };

  const handleTogglePinView = async (view: TaskView) => {
    const nextPinned = !view.pinned;
    setSavedViewsOverride(baseViews.map((v) => (v.id === view.id ? { ...v, pinned: nextPinned } : v)));
    if (client) {
      await client.updateTaskView(view.id, { pinned: nextPinned }).catch(() => undefined);
    }
  };

  const handleDeleteView = async (view: TaskView) => {
    setSavedViewsOverride(baseViews.filter((v) => v.id !== view.id));
    if (activeViewId === view.id) setActiveViewId("builtin-open");
    if (client) {
      await client.deleteTaskView(view.id).catch(() => undefined);
    }
  };

  const handleStartWorker = async (iss: Issue) => {
    if (iss.owner !== "assistant") return;
    setLocalIssueOverrides((prev) => ({
      ...prev,
      [iss.id]: {
        status: "working",
        section: "running",
        live: { ...(iss.live ?? { alarm: false }), state: "running", doing: "Starting worker…", idle: null },
      },
    }));
    try {
      if (client) {
        await client.applySettings({ taskStart: iss.id });
        await store.getState().refreshRoomState();
        setLocalIssueOverrides((prev) => {
          const next = { ...prev };
          delete next[iss.id];
          return next;
        });
      }
      pushToast({ tone: "success", title: "Worker started", description: `${iss.key} · ${iss.title}` });
    } catch (err: unknown) {
      setLocalIssueOverrides((prev) => {
        const next = { ...prev };
        delete next[iss.id];
        return next;
      });
      pushToast({
        tone: "danger",
        title: "Could not start worker",
        description: err instanceof Error ? err.message : "Worker could not start.",
      });
    }
  };

  const handleIdleAction = (issue: Issue, actionKind: TaskIdleActionKind) => {
    switch (actionKind) {
      case "add_brief":
        store.getState().navigate({ kind: "task", taskId: issue.id });
        break;
      case "start_now":
        fireAndForget(handleStartWorker(issue));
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

  const renderTaskItem = ({ issue, subtasks }: TaskHierarchyItem) => {
    const state = deriveTaskState(issue);
    const liveRunning = isTaskLiveRunning(issue);
    const starting = isTaskStarting(issue);
    const activityLine = getTaskLiveActivityLine(issue);
    const diagnostic = deriveTaskIdleDiagnostic(issue, emberName);
    const planLabel = issue.plan && issue.plan.total > 0 ? `${issue.plan.done}/${issue.plan.total}` : null;
    const dueLabel = formatDayLabel(issue.decideBy ?? issue.deadline ?? issue.due);
    const linkedTaskSessions = sessionsByTaskId.get(issue.id) ?? [];
    const runningSession = linkedTaskSessions.find((s) => s.status.toLowerCase() === "running");
    const threadSummary = threadByTaskId.get(issue.id);

    return (
      <div key={issue.id} className="flex flex-col">
        <div
          data-testid={`task-row-${issue.id}`}
          className={cn(
            "group flex flex-col gap-1 rounded-[var(--eh-radius-md)] border border-transparent px-3 py-2 transition-colors",
            "hover:border-[var(--eh-border-subtle)] hover:bg-[var(--eh-hover)]/65",
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <button
                type="button"
                aria-label={issue.status === "done" ? `Reopen ${issue.key}` : `Mark ${issue.key} done`}
                onClick={() => fireAndForget(handleToggleDone(issue))}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-[var(--eh-accent)]"
              >
                <StatusGlyph state={liveRunning ? "running" : state} />
              </button>

              <span className="shrink-0 font-mono text-caption font-medium text-[var(--eh-text-faint)]">{issue.key}</span>

              <button
                type="button"
                onClick={() => store.getState().navigate({ kind: "task", taskId: issue.id })}
                className={cn(
                  "min-w-0 flex-1 truncate text-left text-list font-medium transition-colors hover:text-[var(--eh-accent)] focus-visible:outline-none focus-visible:underline",
                  issue.status === "done" ? "text-[var(--eh-text-muted)] line-through" : "text-[var(--eh-text)]",
                )}
              >
                {issue.title}
              </button>
            </div>

            {/* Right badges + quick hover actions */}
            <div className="flex shrink-0 items-center gap-1.5">
              {liveRunning ? (
                <Badge data-testid={`task-live-badge-${issue.id}`} tone="info" dot>
                  {starting ? "Starting…" : "Working"}
                </Badge>
              ) : diagnostic ? (
                <Badge
                  data-testid={`task-idle-badge-${issue.id}`}
                  tone={
                    diagnostic.code === "no_brief" || diagnostic.code === "no_agent" || diagnostic.code === "provider_not_ready"
                      ? "warn"
                      : "neutral"
                  }
                >
                  {diagnostic.title}
                </Badge>
              ) : null}
              {(runningSession || (liveRunning && issue.live?.run?.session)) && (
                <Badge
                  data-testid={`task-running-session-${issue.id}`}
                  tone="info"
                  dot
                  icon={<Icon name="terminal" className="h-2.5 w-2.5" aria-hidden="true" />}
                >
                  {runningSession?.title ?? "Session"}
                </Badge>
              )}
              {threadSummary && threadSummary.replies > 0 && (
                <Badge tone="neutral" icon={<Icon name="message" className="h-2.5 w-2.5" aria-hidden="true" />}>
                  {threadSummary.replies}
                </Badge>
              )}
              {issue.ultra && (
                <Badge tone="accent" icon={<Icon name="sparkles" className="h-2.5 w-2.5" aria-hidden="true" />}>
                  Ultra
                </Badge>
              )}
              {planLabel && <Badge tone="info">{planLabel} plan</Badge>}
              {dueLabel && (
                <Badge
                  tone={issue.hardDeadline ? "warn" : "neutral"}
                  icon={<Icon name="clock" className="h-2.5 w-2.5" aria-hidden="true" />}
                >
                  {dueLabel}
                </Badge>
              )}
              {issue.size && <Badge tone="neutral">{issue.size}</Badge>}
              <Badge tone={issue.owner === "owner" ? "accent" : "neutral"}>{issue.owner === "owner" ? "You" : emberName}</Badge>
              <PluginSlot slot="task.badge" inline context={{ taskId: issue.id, task: issue }} />

              <div className="ml-1 hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label={issue.status === "done" ? "Reopen task" : "Mark done"}
                  tooltip={issue.status === "done" ? "Reopen" : "Done"}
                  icon={<Icon name="check" className="h-3.5 w-3.5" />}
                  onClick={() => fireAndForget(handleToggleDone(issue))}
                />
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label="Park until later"
                  tooltip="Not now"
                  icon={<Icon name="pause-circle" className="h-3.5 w-3.5" />}
                  onClick={() => fireAndForget(handleParkTask(issue))}
                />
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label="Archive task"
                  tooltip="Archive"
                  icon={<Icon name="archive" className="h-3.5 w-3.5" />}
                  onClick={() => fireAndForget(handleArchiveTask(issue))}
                />
              </div>
            </div>
          </div>

          {liveRunning && (activityLine || issue.plan?.current?.title) && (
            <div
              data-testid={`task-live-activity-${issue.id}`}
              className="flex items-center gap-1.5 pl-7 text-caption text-[var(--eh-accent)]"
            >
              <Icon name="loader" className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              <span className="truncate font-medium">{activityLine ?? issue.plan?.current?.title}</span>
              {issue.plan?.current?.title && activityLine && issue.plan.current.title !== activityLine && (
                <span className="truncate text-[var(--eh-text-faint)]">· {issue.plan.current.title}</span>
              )}
            </div>
          )}

          {!liveRunning && (issue.plan?.blocker || issue.plan?.current?.title) && (
            <div
              data-testid={`task-plan-step-${issue.id}`}
              className="flex items-center gap-1.5 pl-7 text-caption text-[var(--eh-text-muted)]"
            >
              <Icon name="list-checks" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />
              <span className="truncate">
                {issue.plan.blocker ? `Blocked: ${issue.plan.blocker}` : `Step: ${issue.plan.current?.title}`}
              </span>
            </div>
          )}

          {!liveRunning && diagnostic && (
            <div
              data-testid={`task-idle-reason-${issue.id}`}
              className="flex flex-wrap items-center justify-between gap-2 pl-7 text-caption text-[var(--eh-text-muted)]"
            >
              <span className="truncate">{diagnostic.message}</span>
              {diagnostic.actionLabel && diagnostic.actionKind && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleIdleAction(issue, diagnostic.actionKind!);
                  }}
                >
                  {diagnostic.actionLabel}
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Nested Subtasks */}
        {subtasks.length > 0 && (
          <div className="ml-8 flex flex-col border-l border-[var(--eh-border-subtle)] pl-2">
            {subtasks.map((sub) => (
              <div
                key={sub.id}
                data-testid={`subtask-row-${sub.id}`}
                className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-row)] px-2.5 py-1.5 text-caption transition-colors hover:bg-[var(--eh-hover)]/50"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <StatusGlyph state={deriveTaskState(sub)} />
                  <span className="shrink-0 font-mono text-micro text-[var(--eh-text-faint)]">{sub.key}</span>
                  <button
                    type="button"
                    onClick={() => store.getState().navigate({ kind: "task", taskId: sub.id })}
                    className={cn(
                      "min-w-0 flex-1 truncate text-left font-medium hover:text-[var(--eh-accent)] focus-visible:underline focus-visible:outline-none",
                      sub.status === "done" ? "text-[var(--eh-text-muted)] line-through" : "text-[var(--eh-text)]",
                    )}
                  >
                    {sub.title}
                  </button>
                </div>
                <Badge tone="neutral">{sub.owner === "owner" ? "You" : emberName}</Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const runningCount = useMemo(() => filteredIssues.filter((iss) => deriveTaskState(iss) === "running").length, [filteredIssues]);
  const pageTitle = ownerFilter === "assistant" ? `With ${emberName}` : ownerFilter === "owner" ? "My Tasks" : "Tasks";

  return (
    <div
      data-testid="tasks-page"
      data-owner-scope={ownerFilter}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]"
    >
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          {ownerFilter === "assistant" && (
            <Icon name="flame" weight="duotone" className="h-4.5 w-4.5 text-[var(--eh-warn)]" aria-hidden="true" />
          )}
          <h1 className="text-chat font-semibold tracking-[-0.02em] text-[var(--eh-text)]">{pageTitle}</h1>
          <Badge tone={ownerFilter === "assistant" && runningCount > 0 ? "warn" : "neutral"}>
            {ownerFilter === "assistant"
              ? runningCount > 0
                ? `${runningCount} active · ${filteredIssues.length} total`
                : `${filteredIssues.length} delegated`
              : filteredIssues.length}
          </Badge>
          {ownerFilter === "assistant" && needsTotal > 0 && (
            <Button
              size="sm"
              variant="subtle"
              onClick={() => store.getState().navigate({ kind: "needs" })}
              iconRight={<Icon name="arrow-right" className="h-3 w-3" aria-hidden="true" />}
            >
              View paused asks ({needsTotal})
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            size="sm"
            aria-label="Locus of control"
            value={ownerFilter}
            onChange={setOwnerFilter}
            options={[
              { value: "all", label: "All" },
              { value: "owner", label: "My Tasks" },
              { value: "assistant", label: `With ${emberName}` },
            ]}
          />

          <SegmentedControl
            size="sm"
            aria-label="Task organization"
            value={layout}
            onChange={setLayout}
            options={[
              { value: "hierarchy", label: "Hierarchy", icon: <Icon name="folder-tree" className="h-3 w-3" aria-hidden="true" /> },
              { value: "sections", label: "Sections", icon: <Icon name="layers" className="h-3 w-3" aria-hidden="true" /> },
            ]}
          />

          <Button
            size="sm"
            variant="secondary"
            iconLeft={<Icon name="bookmark" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => setSaveViewOpen(true)}
          >
            Save view
          </Button>

          <Button
            size="sm"
            variant="secondary"
            data-testid="tasks-run-on-device"
            iconLeft={<Icon name="laptop" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => store.getState().openTaskLauncher({ mode: "run" })}
          >
            Run on device
          </Button>

          <Button
            size="sm"
            variant="primary"
            iconLeft={<Icon name="plus" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => setCreateOpen(true)}
          >
            New task
          </Button>
        </div>
      </div>

      {/* Saved Views Strip */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/40 px-6 py-2">
        {baseViews.map((view) => {
          const isSelected = activeViewId === view.id && customFacets.length === 0;
          return (
            <div key={view.id} className="group/view inline-flex items-center gap-0.5">
              <Chip
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <span>{view.name}</span>
                    {view.pinned && <Icon name="pin" className="h-2.5 w-2.5 opacity-60" aria-hidden="true" />}
                  </span>
                }
                selected={isSelected}
                onClick={() => handleSelectView(view)}
              />
              {!view.builtin && (
                <div className="hidden items-center group-hover/view:inline-flex">
                  <IconButton
                    size="sm"
                    variant="ghost"
                    aria-label={view.pinned ? `Unpin ${view.name}` : `Pin ${view.name}`}
                    icon={view.pinned ? <Icon name="pin-off" className="h-3 w-3" /> : <Icon name="pin" className="h-3 w-3" />}
                    onClick={() => fireAndForget(handleTogglePinView(view))}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete view ${view.name}`}
                    icon={<Icon name="trash" className="h-3 w-3 text-[var(--eh-danger)]" />}
                    onClick={() => fireAndForget(handleDeleteView(view))}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Search + Facet Filters */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--eh-border-subtle)] px-6 py-2.5">
        <div className="min-w-[220px] flex-1 max-w-[360px]">
          <Input
            inputSize="sm"
            aria-label="Search tasks"
            placeholder="Search key, title, brief, or try owner:me…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onClear={() => setSearchText("")}
            leading={<Icon name="search" className="h-3.5 w-3.5" aria-hidden="true" />}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchText.includes(":")) {
                fireAndForget(handleSmartParse());
              }
            }}
          />
        </div>

        <Button
          size="sm"
          variant="ghost"
          loading={parsingFilter}
          disabled={!searchText.trim() || parsingFilter}
          iconLeft={<Icon name="wand" className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => fireAndForget(handleSmartParse())}
        >
          Smart filter
        </Button>

        <div className="w-36">
          <Select
            aria-label="Filter by owner"
            value={ownerFilter}
            onChange={setOwnerFilter}
            options={[
              { value: "all", label: "All owners" },
              { value: "owner", label: "My Tasks" },
              { value: "assistant", label: `With ${emberName}` },
            ]}
          />
        </div>

        <div className="w-44">
          <Select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(v) => {
              setProjectFilter(v);
              setAreaFilter("all");
            }}
            options={[{ value: "all", label: "All projects" }, ...storeProjects.map((p) => ({ value: String(p.id), label: p.name }))]}
          />
        </div>

        <Chip
          label="Ultra only"
          selected={ultraOnly}
          leading={<Icon name="sparkles" className="h-3 w-3" aria-hidden="true" />}
          onClick={() => setUltraOnly((prev) => !prev)}
        />

        {(customFacets.length > 0 ||
          ownerFilter !== "all" ||
          projectFilter !== "all" ||
          areaFilter !== "all" ||
          ultraOnly ||
          searchText) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setCustomFacets([]);
              setOwnerFilter("all");
              setProjectFilter("all");
              setAreaFilter("all");
              setUltraOnly(false);
              setSearchText("");
            }}
          >
            Reset filters
          </Button>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-5">
          {filteredIssues.length === 0 ? (
            <EmptyState
              icon={<Icon name="folder-tree" className="h-5 w-5" />}
              title="No tasks match this view"
              description="Try switching saved views, clearing active filters, or creating a new task."
              action={
                <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                  New task
                </Button>
              }
            />
          ) : layout === "hierarchy" ? (
            hierarchy.map((proj) => (
              <div
                key={proj.projectId ?? "unassigned"}
                data-testid={`task-project-${proj.projectId ?? "none"}`}
                className="flex flex-col gap-3 rounded-[var(--eh-radius-card)] border border-[var(--eh-border-default)] bg-[var(--eh-card-bg)] p-4 eh-plane-1"
              >
                {/* Project Header with Rollups */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--eh-border-subtle)] pb-2.5">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" style={{ backgroundColor: goalDotVar(proj.goalId) }} className="h-2.5 w-2.5 rounded-full" />
                    <h2 className="text-body font-semibold tracking-[-0.01em] text-[var(--eh-text)]">{proj.name}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-caption">
                    {proj.counts.needsYou > 0 && <Badge tone="focal">{proj.counts.needsYou} needs you</Badge>}
                    {proj.counts.working > 0 && <Badge tone="info">{proj.counts.working} active</Badge>}
                    {proj.counts.done > 0 && <Badge tone="success">{proj.counts.done} done</Badge>}
                    {proj.counts.openFindings > 0 && <Badge tone="warn">{proj.counts.openFindings} open findings</Badge>}
                  </div>
                </div>

                {/* Areas */}
                <div className="flex flex-col gap-3">
                  {proj.areas.map((area) => (
                    <div
                      key={`${proj.projectId ?? "none"}-${area.areaId ?? "general"}`}
                      data-testid={`task-area-${area.areaId ?? "general"}`}
                      className="flex flex-col gap-1.5 rounded-[var(--eh-radius-md)] bg-[var(--eh-surface)] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                        <div className="flex min-w-0 flex-col">
                          <span className="text-caption font-semibold text-[var(--eh-text)]">{area.name}</span>
                          {area.goal && <span className="truncate text-caption text-[var(--eh-text-faint)]">{area.goal}</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {area.counts.openFindings > 0 && (
                            <Badge tone="warn" icon={<Icon name="alert-triangle" className="h-2.5 w-2.5" aria-hidden="true" />}>
                              {area.counts.openFindings} findings
                            </Badge>
                          )}
                          <Badge tone="neutral">
                            {area.counts.done}/{area.counts.done + area.counts.working + area.counts.needsYou + area.counts.notStarted}
                          </Badge>
                        </div>
                      </div>

                      <div className="flex flex-col gap-0.5">{area.tasks.map(renderTaskItem)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          ) : (
            stateSections.map((sec) => (
              <Section
                key={sec.key}
                data-testid={`task-section-${sec.key}`}
                title={sec.label}
                count={sec.items.length}
                collapsible
                defaultExpanded
              >
                <div className="flex flex-col gap-0.5 rounded-[12px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] p-1.5">
                  {sec.items.map(renderTaskItem)}
                </div>
              </Section>
            ))
          )}

          {/* Orphan Taskless Sessions Footer (hidden when empty) */}
          {orphanSessions.length > 0 && (
            <div
              data-testid="tasks-orphan-sessions"
              className="rounded-[12px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/35 p-3"
            >
              <Section title="Orphan Sessions" count={orphanSessions.length} collapsible defaultExpanded>
                <div className="flex flex-col gap-1 pt-1">
                  {orphanSessions.map((sess) => (
                    <div
                      key={sess.id}
                      className="flex items-center justify-between gap-3 rounded-[var(--eh-radius-row)] px-3 py-2 transition-colors hover:bg-[var(--eh-hover)]"
                    >
                      <button
                        type="button"
                        onClick={() => store.getState().navigate({ kind: "session", sessionId: sess.id })}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--eh-accent)]"
                      >
                        <Icon name="terminal" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />
                        <span className="truncate text-list font-medium text-[var(--eh-text)]">{sess.title}</span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {sess.branch && (
                          <Badge tone="neutral" icon={<Icon name="folder-git" className="h-2.5 w-2.5" aria-hidden="true" />}>
                            {sess.branch}
                          </Badge>
                        )}
                        <Badge tone="neutral">{sess.place}</Badge>
                        <Button size="sm" variant="secondary" onClick={() => setTrackTargetSession(sess)}>
                          Track as task
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            </div>
          )}
        </div>
      </div>

      <CreateTaskDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        projects={storeProjects}
        goals={storeGoals}
        defaultOwner={ownerFilter === "owner" ? "owner" : "assistant"}
        onCreated={(created) => {
          if (created) {
            if (isPreview) {
              setCreatedPreviewIssues((prev) => [created, ...prev]);
            } else {
              setRemoteIssues((prev) => (prev ? [created, ...prev.filter((i) => i.id !== created.id)] : [created]));
            }
            store.getState().navigate({ kind: "task", taskId: created.id });
          }
        }}
      />

      <SaveViewDialog
        open={saveViewOpen}
        onOpenChange={setSaveViewOpen}
        filter={effectiveFilter}
        onSaved={(view) => {
          setSavedViewsOverride([...baseViews, view]);
          setActiveViewId(view.id);
        }}
      />

      {trackTargetSession && (
        <MoveToTaskDialog
          open={Boolean(trackTargetSession)}
          onOpenChange={(open) => {
            if (!open) setTrackTargetSession(null);
          }}
          sessionId={trackTargetSession.id}
          sessionTitle={trackTargetSession.title}
          tasks={allIssues}
          onLinked={(taskId) => {
            setTrackTargetSession(null);
            store.getState().navigate({ kind: "task", taskId });
          }}
        />
      )}
    </div>
  );
}
