import { useEffect, useMemo, useState } from "react";
import type { ChatFile, ClaudeAccount, Effort, Issue, UsageRow } from "@/api/types.ts";
import { Badge, Button, Chip, Icon, Popover, ProgressBar, Select, cn, useToast } from "@/design-system/index.ts";
import { PREVIEW_ISSUES, PREVIEW_SESSION_TRANSCRIPTS, fireAndForget, formatElapsedSince, usePhase3Client } from "@/features/phase3Data.ts";
import { PREVIEW_ROOM_ACCOUNT } from "@/state/previewFixtures.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { MoveToTaskDialog } from "./MoveToTaskDialog.tsx";
import { CompactComposerBar, SessionTranscriptView } from "./SessionTranscriptView.tsx";
import { loadPicker, usePicker } from "@/features/providers/pickerStore.ts";
import { findModel, modelChoices, reasoningOf } from "@/features/providers/providerModel.ts";
import { createInitialSessionState, followSessionLive, reduceSessionStream, type LiveSessionState } from "./sessionStream.ts";

const EMPTY_ACCOUNTS: readonly ClaudeAccount[] = [];
const EMPTY_USAGE: readonly UsageRow[] = [];
const EMPTY_ISSUES: readonly Issue[] = [];

export interface SessionDetailPageProps {
  sessionId: string;
  agentId?: string;
  /** Show the transcript even when the run belongs to a task (opened from inside the task). */
  transcript?: boolean;
  isMac: boolean;
  onOpenExternal: (url: string) => void;
}

/**
 * A run on a device, reached by an old link or from inside its task. A run that belongs to a task opens that task (ADR
 * 0038: the task thread is where its activity shows); one that doesn't shows its live transcript under a banner offering
 * to attach it to a task.
 */
export function SessionDetailPage({ sessionId, agentId, transcript, isMac, onOpenExternal }: SessionDetailPageProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const connectionMode = useWorkspace((s) => s.connectionMode);
  const activeUrl = useWorkspace((s) => s.activeUrl);
  const accessToken = useWorkspace((s) => s.session?.accessToken ?? null);
  const storeAccounts = useWorkspace((s) => s.state?.accounts ?? EMPTY_ACCOUNTS);
  const storeUsage = useWorkspace((s) => s.state?.usage ?? EMPTY_USAGE);
  const storeIssues = useWorkspace((s) => s.state?.issues ?? EMPTY_ISSUES);
  const knownTask = useWorkspace(
    (s) => [...(s.state?.sessions ?? []), ...(s.state?.mySessions ?? [])].find((x) => x.id === sessionId)?.tasks?.[0] ?? null,
  );

  const isPreview = connectionMode === "preview";
  const activeRoom = useWorkspace((s) => s.activeRoom);
  const pickerSrc = useMemo(() => ({ client, preview: isPreview }), [client, isPreview]);
  const picker = usePicker(pickerSrc, activeRoom);
  useEffect(() => loadPicker(pickerSrc, activeRoom), [activeRoom, pickerSrc]);

  const initialSeed = useMemo(() => {
    const fallback = PREVIEW_SESSION_TRANSCRIPTS[sessionId] ?? PREVIEW_SESSION_TRANSCRIPTS["r-demo01"]!;
    if (isPreview) return createInitialSessionState(fallback.session, fallback.events);
    return createInitialSessionState(null, []);
  }, [isPreview, sessionId]);

  const [liveState, setLiveState] = useState<LiveSessionState>(initialSeed);
  const [sseConnected, setSseConnected] = useState(false);
  const [composerText, setComposerText] = useState("");
  const [composerFiles, setComposerFiles] = useState<ChatFile[]>([]);
  const [sending, setSending] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setLiveState(initialSeed);
    setComposerFiles([]);
    if (!client || !activeUrl) return undefined;

    const ctrl = new AbortController();
    client
      .sessionTranscript(sessionId, { after: 0, agent: agentId })
      .then((transcript) => {
        if (ctrl.signal.aborted) return;
        setLiveState(createInitialSessionState(transcript.session, transcript.events));
        const maxSeq = transcript.events.reduce((max, e) => Math.max(max, e.seq), 0);
        fireAndForget(
          followSessionLive({
            baseUrl: activeUrl,
            accessToken,
            sessionId,
            after: maxSeq,
            agentId,
            signal: ctrl.signal,
            onConnection: setSseConnected,
            onEvent: (evt) => {
              setLiveState((prev) => reduceSessionStream(prev, evt));
            },
          }),
        );
      })
      .catch(() => {
        // Keep available seed if transcript fetch failed cleanly
      });

    return () => ctrl.abort();
  }, [accessToken, activeUrl, agentId, client, initialSeed, sessionId]);

  const head = liveState.head;
  const models = modelChoices(picker);
  const effortSpec = reasoningOf(findModel(picker, head?.model ?? ""));
  const linkedTask = head?.tasks?.[0] ?? knownTask;
  const redirect = !transcript && !agentId && linkedTask != null;

  // A legacy link to a run that belongs to a task: open the task, with no history entry for the old page.
  useEffect(() => {
    if (redirect && linkedTask != null) store.getState().replaceRoute({ kind: "task", taskId: linkedTask });
  }, [linkedTask, redirect, store]);
  const isRunning = Boolean(head?.running || head?.status?.toLowerCase() === "running");

  useEffect(() => {
    if (!isRunning && !liveState.thinkSince) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isRunning, liveState.thinkSince]);

  const activeStep = useMemo(() => {
    for (let i = liveState.steps.length - 1; i >= 0; i -= 1) {
      const candidate = liveState.steps[i];
      if (candidate?.doing?.trim()) return candidate.doing.trim();
      if (candidate?.summary?.trim()) return candidate.summary.trim();
    }
    return null;
  }, [liveState.steps]);
  const activeLabel = head?.doing?.trim() || activeStep || "Working…";

  const handleInterrupt = async () => {
    setLiveState((prev) => ({
      ...prev,
      head: prev.head ? { ...prev.head, running: false, status: "interrupted", doing: null } : prev.head,
      streamingText: "",
      thinkingText: "",
    }));
    if (client) {
      await client.interruptSession(sessionId).catch(() => undefined);
    }
    pushToast({ tone: "info", title: "Session interrupted" });
  };

  const handleStop = async () => {
    setLiveState((prev) => ({
      ...prev,
      head: prev.head ? { ...prev.head, running: false, status: "stopped", doing: null } : prev.head,
      streamingText: "",
      thinkingText: "",
    }));
    if (client) {
      await client.stopSession(sessionId).catch(() => undefined);
    }
    pushToast({ tone: "info", title: "Session stopped" });
  };

  // Capture Cmd/Ctrl+. to interrupt an active runner turn before global RuntimePopover runs.
  useEffect(() => {
    if (!isRunning) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (mod && e.key === ".") {
        e.preventDefault();
        e.stopPropagation();
        fireAndForget(handleInterrupt());
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  const handleSettingsChange = async (patch: { model?: string; effort?: Effort }) => {
    setLiveState((prev) => ({
      ...prev,
      head: prev.head ? { ...prev.head, ...patch } : prev.head,
    }));
    if (client) {
      await client.sessionSettings(sessionId, patch).catch(() => undefined);
    }
    pushToast({ tone: "success", title: "Updated session settings" });
  };

  const handleUseAccount = async (accountId: string, label: string, close: () => void) => {
    close();
    setLiveState((prev) => ({
      ...prev,
      head: prev.head ? { ...prev.head, account: accountId, accountName: label } : prev.head,
    }));
    if (client) {
      await client.useAccount(accountId).catch(() => undefined);
    }
    pushToast({ tone: "info", title: "Switched active account", description: label });
  };

  const handleSend = async () => {
    const text = composerText.trim();
    if (!text && composerFiles.length === 0) return;
    setSending(true);
    try {
      if (client) {
        await client.sendToSession(sessionId, text, composerFiles);
      } else {
        setLiveState((prev) => {
          const nextSeq = (prev.steps[prev.steps.length - 1]?.seq ?? 0) + 1;
          return {
            ...prev,
            steps: [
              ...prev.steps,
              {
                seq: nextSeq,
                turn: `local-${nextSeq}`,
                at: new Date().toISOString(),
                kind: "user",
                text,
                files: composerFiles,
              },
            ],
          };
        });
      }
      setComposerText("");
      setComposerFiles([]);
    } catch (err: unknown) {
      pushToast({
        tone: "danger",
        title: "Failed to send message",
        description: err instanceof Error ? err.message : "Error sending to session.",
      });
    } finally {
      setSending(false);
    }
  };

  const handleAttach = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    for (const file of Array.from(fileList)) {
      if (client) {
        try {
          const uploaded = await client.uploadFile(file, file.name, file.type || "application/octet-stream");
          setComposerFiles((prev) => [...prev, uploaded]);
        } catch {
          pushToast({ tone: "danger", title: "Upload failed", description: file.name });
        }
      } else {
        setComposerFiles((prev) => [...prev, { name: file.name, kind: "file", url: "", path: file.name }]);
      }
    }
  };

  const accountOptions = useMemo(() => {
    if (storeUsage.length > 0) {
      return storeUsage.map((u) => ({ id: u.id, name: u.name, used5h: u.used5h ?? null, used7d: u.used7d ?? null }));
    }
    if (storeAccounts.length > 0) {
      return storeAccounts.map((a) => ({ id: a.id, name: a.name, used5h: a.used5h ?? null, used7d: a.used7d ?? null }));
    }
    if (isPreview) {
      return PREVIEW_ROOM_ACCOUNT.accounts.map((a) => ({ id: a.id, name: a.name, used5h: a.used5h ?? null, used7d: a.used7d ?? null }));
    }
    return [];
  }, [isPreview, storeAccounts, storeUsage]);

  const tasksList = useMemo(() => (isPreview && storeIssues.length <= 2 ? PREVIEW_ISSUES : storeIssues), [isPreview, storeIssues]);

  const visibleSteps = useMemo(() => {
    if (!agentId) return liveState.steps;
    return liveState.steps.filter((s) => s.parent === agentId || s.by === agentId || s.id === agentId);
  }, [agentId, liveState.steps]);

  if (redirect) {
    return (
      <div data-testid="session-redirecting" className="flex flex-1 items-center justify-center text-caption text-[var(--eh-text-muted)]">
        Opening task…
      </div>
    );
  }

  return (
    <div data-testid={`session-detail-${sessionId}`} className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]">
      {/* Live Session Header */}
      <div className="shrink-0 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-6 py-3">
        {/* Top utility row: Breadcrumb, Title, Status, Task/Interrupt/Stop Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Button
              size="sm"
              variant="ghost"
              iconLeft={<Icon name="arrow-left" className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => store.getState().navigate(linkedTask != null ? { kind: "task", taskId: linkedTask } : { kind: "tasks" })}
            >
              {linkedTask != null ? "Task" : "Tasks"}
            </Button>

            <h1 className="truncate text-chat font-bold tracking-[-0.02em] text-[var(--eh-text)]">{head?.title ?? sessionId}</h1>

            <Badge tone={isRunning ? "info" : "neutral"} dot={isRunning}>
              {head?.status ?? "idle"}
            </Badge>

            {sseConnected && <Badge tone="success">SSE Live</Badge>}
            {liveState.tokens !== null && (
              <span className="shrink-0 whitespace-nowrap font-mono text-caption tabular-nums text-[var(--eh-text-muted)]">
                {liveState.tokens.toLocaleString()} tokens
              </span>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {head?.tasks?.length ? (
              <Button
                size="sm"
                variant="secondary"
                data-testid="session-open-task-thread"
                iconLeft={<Icon name="message" className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => store.getState().navigate({ kind: "task", taskId: head.tasks![0]! })}
              >
                {tasksList.find((t) => t.id === head.tasks![0])?.key ?? `Task #${head.tasks[0]}`} thread
              </Button>
            ) : null}
            {head?.tasks?.length ? (
              <Button
                size="sm"
                variant="secondary"
                iconLeft={<Icon name="link-simple" className="h-3.5 w-3.5" />}
                onClick={() => setMoveOpen(true)}
              >
                Move to another task
              </Button>
            ) : null}

            {isRunning && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  shortcut={isMac ? "⌘." : "Ctrl+."}
                  iconLeft={<Icon name="pause-octagon" className="h-3.5 w-3.5" />}
                  onClick={() => fireAndForget(handleInterrupt())}
                >
                  Interrupt
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  iconLeft={<Icon name="square" className="h-3 w-3" />}
                  onClick={() => fireAndForget(handleStop())}
                >
                  Stop
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Second Row: Place + Branch + CWD on left; Model + Effort + Account on right */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-[var(--eh-text-muted)]">
            {head?.place && (
              <span className="inline-flex items-center gap-1">
                <Icon name="cpu" className="h-3 w-3 text-[var(--eh-text-faint)]" />
                {head.place}
              </span>
            )}
            {head?.cwd && (
              <span className="inline-flex items-center gap-1 font-mono text-micro">
                <Icon name="folder-git" className="h-3 w-3 text-[var(--eh-text-faint)]" />
                {head.cwd}
              </span>
            )}
            {head?.branch && (
              <span className="inline-flex items-center gap-1 font-mono text-micro">
                <Icon name="git-branch" className="h-3 w-3 text-[var(--eh-text-faint)]" />
                {head.branch}
              </span>
            )}
            {head?.since && isRunning && <span className="whitespace-nowrap">running {formatElapsedSince(head.since, nowMs)}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-44">
              <Select
                aria-label="Session model"
                value={head?.model ?? ""}
                placeholder="Model"
                onChange={(m) => fireAndForget(handleSettingsChange({ model: m }))}
                options={[
                  ...models,
                  ...(head?.model && !models.some((m) => m.value === head.model) ? [{ value: head.model, label: head.model }] : []),
                ]}
              />
            </div>

            {effortSpec?.choices && (
              <div className="w-32">
                <Select
                  aria-label={effortSpec.label}
                  value={head?.effort ?? effortSpec.default ?? ""}
                  onChange={(eff) => fireAndForget(handleSettingsChange({ effort: eff }))}
                  options={effortSpec.choices}
                />
              </div>
            )}

            {/* Account Switcher Popover */}
            <Popover
              align="end"
              trigger={({ toggle, ...aria }) => (
                <Button size="sm" variant="secondary" onClick={toggle} {...aria}>
                  {head?.accountName ?? head?.account ?? "Account"}
                </Button>
              )}
            >
              {(close) => (
                <div className="flex w-64 flex-col gap-1.5 p-1">
                  <div className="px-2 py-1 text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
                    Switch Runner Account
                  </div>
                  {accountOptions.map((acc) => {
                    const selected = head?.account === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => fireAndForget(handleUseAccount(acc.id, acc.name, close))}
                        className={cn(
                          "flex flex-col gap-1 rounded-[var(--eh-radius-row)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--eh-hover)]",
                          selected && "bg-[var(--eh-accent-soft)]",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 text-caption font-semibold text-[var(--eh-text)]">
                          <span>{acc.name}</span>
                          {selected && <Icon name="check" className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
                        </div>
                        {(acc.used5h !== null || acc.used7d !== null) && (
                          <div className="flex flex-col gap-1 pt-0.5">
                            {acc.used5h !== null && <ProgressBar label="5h window" value={acc.used5h} showValue size="sm" />}
                            {acc.used7d !== null && <ProgressBar label="7d window" value={acc.used7d} showValue size="sm" />}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </Popover>
          </div>
        </div>

        {/* Subagents Filter Strip */}
        {head?.agents && head.agents.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--eh-border-subtle)] pt-2">
            <Chip label="All / Lead" selected={!agentId} onClick={() => store.getState().navigate({ kind: "session", sessionId })} />
            {head.agents.map((ag) => (
              <Chip
                key={ag.id}
                label={`${ag.description ?? ag.id} (${ag.tools ?? 0})`}
                selected={agentId === ag.id}
                leading={<Icon name="bot" className="h-3 w-3" aria-hidden="true" />}
                onClick={() => store.getState().navigate({ kind: "session", sessionId, agentId: ag.id })}
              />
            ))}
          </div>
        )}
      </div>

      {linkedTask == null && (
        <div
          data-testid="session-legacy-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-6 py-2.5"
        >
          <span className="text-caption text-[var(--eh-text-muted)]">
            This run on {head?.place ?? "a device"} isn't part of a task yet. Attach it to keep its activity in a task thread.
          </span>
          <Button
            size="sm"
            variant="primary"
            data-testid="session-attach-to-task"
            iconLeft={<Icon name="link-simple" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => setMoveOpen(true)}
          >
            Attach to Task
          </Button>
        </div>
      )}

      {/* Live Transcript Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-[920px]">
          <SessionTranscriptView
            steps={visibleSteps}
            thinkingText={liveState.thinkingText}
            thinkSince={liveState.thinkSince}
            streamingText={liveState.streamingText}
            isRunning={isRunning}
            activeLabel={activeLabel}
            headSince={head?.since}
            nowMs={nowMs}
            onOpenFile={(f) => store.getState().openFileViewer(f, "modal")}
            onOpenExternal={onOpenExternal}
          />
        </div>
      </div>

      <CompactComposerBar
        ariaLabel="Send message to session"
        attachAriaLabel="Attach file to session"
        placeholder={isRunning ? "Queue a follow-up for this run…" : "Send the next turn to this run…"}
        text={composerText}
        onTextChange={setComposerText}
        files={composerFiles}
        onRemoveFile={(idx) => setComposerFiles((prev) => prev.filter((_, i) => i !== idx))}
        onAttachFiles={handleAttach}
        sending={sending}
        onSend={handleSend}
        queuedCount={head?.queued ?? 0}
      />

      <MoveToTaskDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        sessionId={sessionId}
        sessionTitle={head?.title ?? sessionId}
        tasks={tasksList}
        onLinked={(taskId) => {
          setLiveState((prev) => ({
            ...prev,
            head: prev.head ? { ...prev.head, tasks: [...(prev.head.tasks ?? []), taskId] } : prev.head,
          }));
          store.getState().navigate({ kind: "task", taskId });
        }}
      />
    </div>
  );
}
