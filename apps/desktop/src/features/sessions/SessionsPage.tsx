import { useEffect, useMemo, useState } from "react";
import type { AgentNow, ExternalThread, ExternalThreadActivity, Issue, RunnerSession } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, EmptyState, Input, Section, SegmentedControl, Select, cn, Icon } from "@/design-system/index.ts";
import {
  PREVIEW_AGENTS_NOW,
  PREVIEW_EXTERNAL_ACTIVITY,
  PREVIEW_EXTERNAL_THREADS,
  PREVIEW_ISSUES,
  PREVIEW_SESSIONS,
  formatElapsedSince,
  formatRelativeTime,
  usePhase3Client,
} from "@/features/phase3Data.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { MoveToTaskDialog } from "./MoveToTaskDialog.tsx";
import { NewSessionDialog } from "./NewSessionDialog.tsx";
import { SESSION_MODEL_OPTIONS, sessionTone } from "./SessionTranscriptView.tsx";

const EMPTY_SESSIONS: readonly RunnerSession[] = [];
const EMPTY_AGENTS: readonly AgentNow[] = [];
const EMPTY_EXT: readonly ExternalThread[] = [];
const EMPTY_ISSUES: readonly Issue[] = [];

type ScopeFilter = "all" | "direct" | "task";
type StatusFilter = "all" | "running" | "waiting" | "idle";

export interface SessionsPageProps {
  isMac: boolean;
}

function SessionCard({
  session,
  taskById,
  onOpen,
  onOpenTask,
  onMoveToTask,
}: {
  session: RunnerSession;
  taskById: Map<number, Issue>;
  onOpen: () => void;
  onOpenTask: (taskId: number) => void;
  onMoveToTask: () => void;
}) {
  const isRunning = session.status.toLowerCase() === "running";

  return (
    <Card interactive data-testid={`session-card-${session.id}`}>
      <CardBody className="flex flex-wrap items-center justify-between gap-3 p-3.5">
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 flex-col gap-1 text-left focus-visible:outline-none focus-visible:underline"
        >
          <div className="flex flex-wrap items-center gap-2">
            {isRunning ? (
              <Icon name="loader" className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--eh-info)]" aria-hidden="true" />
            ) : (
              <Icon name="terminal" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />
            )}
            <span className="truncate text-list font-semibold text-[var(--eh-text)]">{session.title}</span>
            <Badge tone={sessionTone(session.status)} dot={isRunning}>
              {session.status}
            </Badge>
            {session.direct && <Badge tone="neutral">Direct</Badge>}
            {session.model && <Badge tone="neutral">{session.model}</Badge>}
            {session.effort && <Badge tone="neutral">{session.effort}</Badge>}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-[var(--eh-text-muted)]">
            <span className="inline-flex items-center gap-1">
              <Icon name="cpu" className="h-3 w-3 text-[var(--eh-text-faint)]" aria-hidden="true" />
              {session.place || session.machine}
            </span>
            {session.accountName && <span>{session.accountName}</span>}
            {session.cwd && (
              <span className="inline-flex items-center gap-1 font-mono text-micro">
                <Icon name="folder-git" className="h-3 w-3 text-[var(--eh-text-faint)]" aria-hidden="true" />
                {session.cwd}
              </span>
            )}
            {session.branch && (
              <span className="inline-flex items-center gap-1 font-mono text-micro">
                <Icon name="git-branch" className="h-3 w-3 text-[var(--eh-text-faint)]" aria-hidden="true" />
                {session.branch}
              </span>
            )}
            <span>
              {session.since && isRunning ? `active ${formatElapsedSince(session.since)}` : formatRelativeTime(session.updatedAt)}
            </span>
          </div>

          {(session.ask || session.doing || session.statusLine || session.last) && (
            <p className={cn("truncate text-caption", session.ask ? "font-medium text-[var(--eh-accent)]" : "text-[var(--eh-text-muted)]")}>
              {session.ask ?? session.doing ?? session.statusLine ?? session.last}
            </p>
          )}
        </button>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {session.tasks.map((taskId) => {
            const linked = taskById.get(taskId);
            return (
              <button
                key={taskId}
                type="button"
                data-testid={`session-parent-task-${session.id}-${taskId}`}
                onClick={() => onOpenTask(taskId)}
                className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eh-accent)]"
              >
                <Badge tone="accent" icon={<Icon name="link-simple" className="h-2.5 w-2.5" aria-hidden="true" />}>
                  {linked ? linked.key : `#${taskId}`}
                </Badge>
              </button>
            );
          })}
          {session.tasks.length > 0 && (
            <Button size="sm" variant="secondary" onClick={() => onOpenTask(session.tasks[0]!)}>
              Task thread
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={onMoveToTask}>
            {session.tasks.length > 0 ? "Move task" : "Track task"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onOpen}>
            Open
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

/** Sessions Explorer across runner machines showing active agents, direct/task coding sessions, and external threads. */
export function SessionsPage({ isMac }: SessionsPageProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();

  const connectionMode = useWorkspace((s) => s.connectionMode);
  const storeSessions = useWorkspace((s) => s.state?.sessions ?? EMPTY_SESSIONS);
  const storeMySessions = useWorkspace((s) => s.state?.mySessions ?? EMPTY_SESSIONS);
  const storeAgentsNow = useWorkspace((s) => s.state?.agentsNow ?? EMPTY_AGENTS);
  const storeExtThreads = useWorkspace((s) => s.state?.t3Running ?? EMPTY_EXT);
  const storeIssues = useWorkspace((s) => s.state?.issues ?? EMPTY_ISSUES);

  const isPreview = connectionMode === "preview";

  const [fetchedSessions, setFetchedSessions] = useState<RunnerSession[] | null>(null);
  const [createdPreviewSessions, setCreatedPreviewSessions] = useState<RunnerSession[]>([]);
  const [search, setSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [machineFilter, setMachineFilter] = useState<string>("all");

  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [moveTargetSession, setMoveTargetSession] = useState<RunnerSession | null>(null);
  const [expandedExtId, setExpandedExtId] = useState<string | null>(null);
  const [extActivities, setExtActivities] = useState<Record<string, ExternalThreadActivity>>({});

  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    client
      .listSessions()
      .then((sessions) => {
        if (!cancelled) setFetchedSessions(sessions);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client]);

  // Scoped shortcut Shift+Cmd/Ctrl+N opens New Session modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (mod && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setNewDialogOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMac]);

  const allSessions = useMemo(() => {
    const base = fetchedSessions ?? (isPreview && storeSessions.length <= 1 ? PREVIEW_SESSIONS : [...storeSessions, ...storeMySessions]);
    const merged = [...createdPreviewSessions, ...base];
    const seen = new Set<string>();
    return merged.filter((s) => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, [createdPreviewSessions, fetchedSessions, isPreview, storeMySessions, storeSessions]);

  const agentsNow = useMemo(
    () => (storeAgentsNow.length > 0 ? storeAgentsNow : isPreview ? PREVIEW_AGENTS_NOW : []),
    [isPreview, storeAgentsNow],
  );

  const externalThreads = useMemo(
    () => (storeExtThreads.length > 0 ? storeExtThreads : isPreview ? PREVIEW_EXTERNAL_THREADS : []),
    [isPreview, storeExtThreads],
  );

  const tasksList = useMemo(() => (isPreview && storeIssues.length <= 2 ? PREVIEW_ISSUES : storeIssues), [isPreview, storeIssues]);
  const taskById = useMemo(() => new Map(tasksList.map((t) => [t.id, t])), [tasksList]);

  const machines = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of allSessions) {
      map.set(s.machine, s.place || s.machine);
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [allSessions]);

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSessions.filter((s) => {
      if (scopeFilter === "direct" && !s.direct) return false;
      if (scopeFilter === "task" && (s.direct || s.tasks.length === 0)) return false;
      if (statusFilter !== "all" && s.status.toLowerCase() !== statusFilter) return false;
      if (machineFilter !== "all" && s.machine !== machineFilter) return false;
      if (!q) return true;
      const hay = `${s.title} ${s.project} ${s.branch ?? ""} ${s.cwd ?? ""} ${s.place} ${s.doing ?? ""} ${s.ask ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allSessions, machineFilter, scopeFilter, search, statusFilter]);

  const directSessions = useMemo(() => filteredSessions.filter((s) => s.direct || s.tasks.length === 0), [filteredSessions]);
  const taskSessions = useMemo(() => filteredSessions.filter((s) => !s.direct && s.tasks.length > 0), [filteredSessions]);
  const runningCount = allSessions.filter((s) => s.status.toLowerCase() === "running").length;

  const toggleExternalThread = (thread: ExternalThread) => {
    if (expandedExtId === thread.id) {
      setExpandedExtId(null);
      return;
    }
    setExpandedExtId(thread.id);
    if (extActivities[thread.id]) return;
    if (client) {
      client
        .externalThreadActivity(thread.machine, thread.id)
        .then((act) => setExtActivities((prev) => ({ ...prev, [thread.id]: act })))
        .catch(() => undefined);
    } else if (isPreview && PREVIEW_EXTERNAL_ACTIVITY[thread.id]) {
      setExtActivities((prev) => ({ ...prev, [thread.id]: PREVIEW_EXTERNAL_ACTIVITY[thread.id]! }));
    }
  };

  return (
    <div data-testid="sessions-page" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <h1 className="text-chat font-semibold tracking-[-0.02em] text-[var(--eh-text)]">Sessions</h1>
          <Badge tone={runningCount > 0 ? "info" : "neutral"} dot={runningCount > 0}>
            {runningCount > 0 ? `${runningCount} running` : `${allSessions.length} total`}
          </Badge>
        </div>

        <Button
          size="sm"
          variant="primary"
          shortcut={isMac ? "⇧⌘N" : "Ctrl+Shift+N"}
          iconLeft={<Icon name="plus" className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => setNewDialogOpen(true)}
        >
          New session
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/35 px-6 py-2.5">
        <div className="min-w-[200px] flex-1 max-w-[320px]">
          <Input
            inputSize="sm"
            aria-label="Search sessions"
            placeholder="Filter by title, branch, folder, or machine…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch("")}
            leading={<Icon name="search" className="h-3.5 w-3.5" aria-hidden="true" />}
          />
        </div>

        <SegmentedControl
          size="sm"
          aria-label="Session kind"
          value={scopeFilter}
          onChange={setScopeFilter}
          options={[
            { value: "all", label: "All" },
            { value: "direct", label: "Direct" },
            { value: "task", label: "Task" },
          ]}
        />

        <SegmentedControl
          size="sm"
          aria-label="Session status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "all", label: "Any" },
            { value: "running", label: "Running" },
            { value: "waiting", label: "Waiting" },
            { value: "idle", label: "Idle" },
          ]}
        />

        <div className="w-40">
          <Select
            aria-label="Filter by machine"
            value={machineFilter}
            onChange={setMachineFilter}
            options={[{ value: "all", label: "All machines" }, ...machines.map((m) => ({ value: m.id, label: m.label }))]}
          />
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[1080px] flex-col gap-6">
          {/* Active Agents Strip */}
          {agentsNow.length > 0 && (
            <Section title="Running Agents" count={agentsNow.length} collapsible defaultExpanded>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {agentsNow.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() =>
                      store
                        .getState()
                        .navigate(agent.viewer ? { kind: "session", sessionId: agent.viewer } : { kind: "task", taskId: agent.task })
                    }
                    className="flex items-start justify-between gap-3 rounded-[var(--eh-radius-md)] border border-[var(--eh-info)]/35 bg-[var(--eh-info-soft)]/35 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--eh-hover)]"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Icon name="bot" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eh-info)]" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-list font-semibold text-[var(--eh-text)]">{agent.name ?? "Agent"}</span>
                          <Badge tone="accent">{agent.key}</Badge>
                          {agent.lead && <Badge tone="info">Lead</Badge>}
                        </div>
                        {agent.line && <p className="mt-0.5 truncate text-caption text-[var(--eh-text-muted)]">{agent.line}</p>}
                        <div className="mt-1 flex items-center gap-2 text-micro text-[var(--eh-text-faint)]">
                          <span>{agent.place ?? agent.machine}</span>
                          {agent.tokens !== null && <span>{agent.tokens.toLocaleString()} tok</span>}
                          {agent.started && <span>{formatElapsedSince(agent.started)}</span>}
                        </div>
                      </div>
                    </div>
                    <Icon name="sparkles" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-info)]" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </Section>
          )}

          {filteredSessions.length === 0 ? (
            <EmptyState
              icon={<Icon name="terminal" className="h-5 w-5" />}
              title="No sessions match these filters"
              description="Clear search or launch a new coding session on an online runner."
              action={
                <Button size="sm" variant="primary" onClick={() => setNewDialogOpen(true)}>
                  Start new session
                </Button>
              }
            />
          ) : (
            <>
              {directSessions.length > 0 && (
                <Section title="Direct Sessions" count={directSessions.length} collapsible defaultExpanded>
                  <div className="flex flex-col gap-2.5 pt-1">
                    {directSessions.map((sess) => (
                      <SessionCard
                        key={sess.id}
                        session={sess}
                        taskById={taskById}
                        onOpen={() => store.getState().navigate({ kind: "session", sessionId: sess.id })}
                        onOpenTask={(taskId) => store.getState().navigate({ kind: "task", taskId })}
                        onMoveToTask={() => setMoveTargetSession(sess)}
                      />
                    ))}
                  </div>
                </Section>
              )}

              {taskSessions.length > 0 && (
                <Section title="Task Sessions" count={taskSessions.length} collapsible defaultExpanded>
                  <div className="flex flex-col gap-2.5 pt-1">
                    {taskSessions.map((sess) => (
                      <SessionCard
                        key={sess.id}
                        session={sess}
                        taskById={taskById}
                        onOpen={() => store.getState().navigate({ kind: "session", sessionId: sess.id })}
                        onOpenTask={(taskId) => store.getState().navigate({ kind: "task", taskId })}
                        onMoveToTask={() => setMoveTargetSession(sess)}
                      />
                    ))}
                  </div>
                </Section>
              )}
            </>
          )}

          {/* Read-only External Threads */}
          {externalThreads.length > 0 && (
            <Section title="External Runner Threads" count={externalThreads.length} collapsible defaultExpanded>
              <div className="flex flex-col gap-2 pt-1">
                {externalThreads.map((thread) => {
                  const open = expandedExtId === thread.id;
                  const activity = extActivities[thread.id];
                  return (
                    <Card key={thread.id}>
                      <CardBody className="flex flex-col gap-2 p-3.5">
                        <button
                          type="button"
                          onClick={() => toggleExternalThread(thread)}
                          className="flex items-center justify-between gap-3 text-left"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {open ? (
                              <Icon name="chevron-down" className="h-4 w-4 shrink-0 text-[var(--eh-text-faint)]" />
                            ) : (
                              <Icon name="chevron-right" className="h-4 w-4 shrink-0 text-[var(--eh-text-faint)]" />
                            )}
                            <Icon name="activity" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-info)]" aria-hidden="true" />
                            <span className="truncate text-list font-semibold text-[var(--eh-text)]">{thread.title}</span>
                            <Badge tone="neutral">{thread.machine}</Badge>
                          </div>
                          <Badge tone={sessionTone(thread.status)}>{thread.status}</Badge>
                        </button>
                        {open && activity && (
                          <div className="ml-6 flex flex-col gap-1 border-l border-[var(--eh-border-subtle)] pl-3 text-caption">
                            {activity.items.map((item, idx) => (
                              <div key={`${thread.id}-act-${idx}`} className="flex items-baseline justify-between gap-2">
                                <span className="text-[var(--eh-text)]">
                                  {item.title ? <strong className="font-semibold">{item.title}: </strong> : null}
                                  {item.text}
                                </span>
                                {item.at && (
                                  <span className="shrink-0 text-micro text-[var(--eh-text-faint)]">{formatRelativeTime(item.at)}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </CardBody>
                    </Card>
                  );
                })}
              </div>
            </Section>
          )}
        </div>
      </div>

      <NewSessionDialog
        open={newDialogOpen}
        onOpenChange={setNewDialogOpen}
        machines={machines}
        models={SESSION_MODEL_OPTIONS}
        onStarted={(sessionId, meta) => {
          if (isPreview) {
            setCreatedPreviewSessions((prev) => [
              {
                id: sessionId,
                machine: meta.machine,
                place: meta.machine,
                title: meta.title,
                project: "Workspace",
                status: "running",
                updatedAt: new Date().toISOString(),
                doing: "Starting session…",
                account: null,
                accountName: null,
                cwd: meta.cwd,
                branch: meta.branch,
                ask: null,
                last: null,
                statusLine: "Starting",
                since: new Date().toISOString(),
                direct: true,
                model: meta.model,
                effort: meta.effort,
                question: null,
                tasks: [],
                room: 1,
              },
              ...prev,
            ]);
          }
          store.getState().navigate({ kind: "session", sessionId });
        }}
      />

      {moveTargetSession && (
        <MoveToTaskDialog
          open={Boolean(moveTargetSession)}
          onOpenChange={(open) => {
            if (!open) setMoveTargetSession(null);
          }}
          sessionId={moveTargetSession.id}
          sessionTitle={moveTargetSession.title}
          tasks={tasksList}
          onLinked={(taskId) => {
            const targetId = moveTargetSession.id;
            setMoveTargetSession(null);
            store.getState().navigate({ kind: "task", taskId });
            setCreatedPreviewSessions((prev) =>
              prev.map((s) => (s.id === targetId ? { ...s, direct: false, tasks: [...s.tasks, taskId] } : s)),
            );
          }}
        />
      )}
    </div>
  );
}
