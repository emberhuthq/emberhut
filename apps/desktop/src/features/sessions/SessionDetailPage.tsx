import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatFile, ClaudeAccount, Effort, Issue, SessionStep, UsageRow } from "@/api/types.ts";
import {
  ActivityLoader,
  Badge,
  Button,
  Card,
  CardBody,
  Chip,
  CodeBlock,
  Markdown,
  Popover,
  ProgressBar,
  Select,
  Textarea,
  cn,
  useToast,
  Icon,
} from "@/design-system/index.ts";
import {
  PREVIEW_ISSUES,
  PREVIEW_SESSION_TRANSCRIPTS,
  fireAndForget,
  formatElapsedSince,
  formatRelativeTime,
  usePhase3Client,
} from "@/features/phase3Data.ts";
import { PREVIEW_ROOM_ACCOUNT } from "@/state/previewFixtures.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { MoveToTaskDialog } from "./MoveToTaskDialog.tsx";
import { createInitialSessionState, followSessionLive, reduceSessionStream, type LiveSessionState } from "./sessionStream.ts";

const EMPTY_ACCOUNTS: readonly ClaudeAccount[] = [];
const EMPTY_USAGE: readonly UsageRow[] = [];
const EMPTY_ISSUES: readonly Issue[] = [];

export interface SessionDetailPageProps {
  sessionId: string;
  agentId?: string;
  isMac: boolean;
  onOpenExternal: (url: string) => void;
}

function ToolStepCard({ step, onOpenFile }: { step: SessionStep; onOpenFile?: (file: ChatFile) => void }) {
  const defaultExpanded = Boolean(step.diff || step.error || step.todos?.length || step.questions?.length);
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <div
      data-testid={`session-tool-${step.seq}`}
      className={cn(
        "overflow-hidden rounded-[10px] border bg-[var(--eh-surface-raised)]/40",
        step.error ? "border-[var(--eh-danger)]/45" : "border-[var(--eh-border)]",
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((p) => !p)}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--eh-hover)]/50"
      >
        <div className="flex min-w-0 items-center gap-2">
          {expanded ? (
            <Icon name="chevron-down" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
          ) : (
            <Icon name="chevron-right" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
          )}
          <Icon
            name="terminal"
            className={cn("h-3.5 w-3.5 shrink-0", step.error ? "text-[var(--eh-danger)]" : "text-[var(--eh-accent)]")}
          />
          <span className="font-mono text-[12px] font-semibold text-[var(--eh-text)]">{step.name ?? "Tool"}</span>
          {step.summary && <span className="truncate text-[12.5px] text-[var(--eh-text-muted)]">{step.summary}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {step.ms !== undefined && <span className="font-mono text-[11px] text-[var(--eh-text-faint)]">{step.ms}ms</span>}
          {step.error ? <Badge tone="danger">error</Badge> : <Badge tone="success">ok</Badge>}
        </div>
      </button>

      {expanded && (
        <div className="flex flex-col gap-2.5 border-t border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-3.5 py-3">
          {step.input && <CodeBlock language="bash" code={step.input} />}
          {step.diff && <CodeBlock language="diff" code={step.diff} />}
          {step.outcome && (
            <pre className="m-0 max-h-60 overflow-auto rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-code-bg)] p-2.5 font-mono text-[12px] leading-relaxed text-[var(--eh-text)] select-text">
              {step.outcome}
            </pre>
          )}
          {step.todos && step.todos.length > 0 && (
            <div className="flex flex-col gap-1">
              {step.todos.map((todo, idx) => (
                <div key={todo.id ?? idx} className="flex items-center gap-2 text-[12.5px]">
                  {todo.status === "completed" ? (
                    <>
                      <Icon name="check-circle" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-success)]" />
                      <span className="text-[var(--eh-text-muted)] line-through">{todo.content}</span>
                    </>
                  ) : todo.status === "in_progress" ? (
                    <ActivityLoader size="sm" label={todo.activeForm ?? todo.content} data-testid="session-tool-todo-loader" />
                  ) : (
                    <>
                      <Icon name="circle" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
                      <span>{todo.content}</span>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          {step.files && step.files.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {step.files.map((f, idx) => (
                <Chip key={`${f.name}-${idx}`} label={f.name} onClick={f.url && onOpenFile ? () => onOpenFile(f) : undefined} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Live runner session viewer with SSE v3 deltas/thinking, expandable tool diffs, subagent filter, account/model controls, and interrupt/send. */
export function SessionDetailPage({ sessionId, agentId, isMac, onOpenExternal }: SessionDetailPageProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const connectionMode = useWorkspace((s) => s.connectionMode);
  const activeUrl = useWorkspace((s) => s.activeUrl);
  const accessToken = useWorkspace((s) => s.session?.accessToken ?? null);
  const storeAccounts = useWorkspace((s) => s.state?.accounts ?? EMPTY_ACCOUNTS);
  const storeUsage = useWorkspace((s) => s.state?.usage ?? EMPTY_USAGE);
  const storeIssues = useWorkspace((s) => s.state?.issues ?? EMPTY_ISSUES);

  const isPreview = connectionMode === "preview";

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
  const [thinkExpanded, setThinkExpanded] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
              onClick={() => store.getState().navigate({ kind: "sessions" })}
            >
              Sessions
            </Button>

            <h1 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-[var(--eh-text)]">{head?.title ?? sessionId}</h1>

            <Badge tone={isRunning ? "info" : "neutral"} dot={isRunning}>
              {head?.status ?? "idle"}
            </Badge>

            {sseConnected && <Badge tone="success">SSE Live</Badge>}
            {liveState.tokens !== null && (
              <span className="shrink-0 whitespace-nowrap font-mono text-[11.5px] tabular-nums text-[var(--eh-text-muted)]">
                {liveState.tokens.toLocaleString()} tokens
              </span>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              iconLeft={<Icon name="link-simple" className="h-3.5 w-3.5" />}
              onClick={() => setMoveOpen(true)}
            >
              {head?.tasks?.length ? "Move task" : "Track task"}
            </Button>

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
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--eh-text-muted)]">
            {head?.place && (
              <span className="inline-flex items-center gap-1">
                <Icon name="cpu" className="h-3 w-3 text-[var(--eh-text-faint)]" />
                {head.place}
              </span>
            )}
            {head?.cwd && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                <Icon name="folder-git" className="h-3 w-3 text-[var(--eh-text-faint)]" />
                {head.cwd}
              </span>
            )}
            {head?.branch && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px]">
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
                value={head?.model ?? "claude-sonnet-4-5"}
                onChange={(m) => fireAndForget(handleSettingsChange({ model: m }))}
                options={[
                  { value: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
                  { value: "claude-opus-4-5", label: "Claude Opus 4.5" },
                  { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
                ]}
              />
            </div>

            <div className="w-32">
              <Select
                aria-label="Reasoning effort"
                value={head?.effort ?? "high"}
                onChange={(eff) => fireAndForget(handleSettingsChange({ effort: eff as Effort }))}
                options={[
                  { value: "low", label: "Low" },
                  { value: "medium", label: "Medium" },
                  { value: "high", label: "High" },
                  { value: "xhigh", label: "Extra high" },
                  { value: "max", label: "Max" },
                ]}
              />
            </div>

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
                  <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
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
                          "flex flex-col gap-1 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--eh-hover)]",
                          selected && "bg-[var(--eh-accent-soft)]",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 text-[12.5px] font-semibold text-[var(--eh-text)]">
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

      {/* Live Transcript Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[920px] flex-col gap-3.5">
          {visibleSteps.map((step) => {
            if (step.kind === "user") {
              return (
                <Card key={step.seq} className="ml-auto max-w-[82%] border-[var(--eh-accent)]/30 bg-[var(--eh-accent-soft)]/35">
                  <CardBody className="flex flex-col gap-2 px-4 py-3">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--eh-text-muted)]">
                      <span className="inline-flex items-center gap-1">
                        <Icon name="user" className="h-3 w-3" aria-hidden="true" /> You
                      </span>
                      {step.at && <span>{formatRelativeTime(step.at)}</span>}
                    </div>
                    {step.text && <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-[var(--eh-text)]">{step.text}</p>}
                    {step.files && step.files.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {step.files.map((f, idx) => (
                          <Chip
                            key={`${f.name}-${idx}`}
                            label={f.name}
                            onClick={f.url ? () => store.getState().openFileViewer(f, "modal") : undefined}
                          />
                        ))}
                      </div>
                    )}
                  </CardBody>
                </Card>
              );
            }

            if (step.kind === "tool") {
              return <ToolStepCard key={step.seq} step={step} onOpenFile={(f) => store.getState().openFileViewer(f, "modal")} />;
            }

            if (step.kind === "assistant" && step.text) {
              return (
                <Card key={step.seq} elevated>
                  <CardBody className="flex flex-col gap-1.5 px-4 py-3.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--eh-text-faint)]">
                      <span className="inline-flex items-center gap-1">
                        <Icon name="sparkles" className="h-3 w-3 text-[var(--eh-accent)]" aria-hidden="true" /> Assistant
                      </span>
                      {step.at && <span>{formatRelativeTime(step.at)}</span>}
                    </div>
                    <Markdown source={step.text} onOpenLink={onOpenExternal} />
                  </CardBody>
                </Card>
              );
            }

            return (
              <div
                key={step.seq}
                className="rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/35 px-3.5 py-2 text-[12.5px] text-[var(--eh-text-muted)]"
              >
                {step.summary ?? step.doing ?? step.text ?? step.kind}
              </div>
            );
          })}

          {/* Streaming Thinking + Text Deltas */}
          {liveState.thinkingText && (
            <div className="overflow-hidden rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/45">
              <button
                type="button"
                onClick={() => setThinkExpanded((p) => !p)}
                className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[12px] font-medium text-[var(--eh-text-muted)]"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  {thinkExpanded ? (
                    <Icon name="chevron-down" className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Icon name="chevron-right" className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <ActivityLoader
                    size="sm"
                    label="Thinking…"
                    elapsed={liveState.thinkSince ? formatElapsedSince(liveState.thinkSince, nowMs) : null}
                    data-testid="session-thinking-loader"
                  />
                </span>
              </button>
              {thinkExpanded && (
                <pre className="m-0 border-t border-[var(--eh-border-subtle)] px-3.5 py-2.5 whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-[var(--eh-text-muted)]">
                  {liveState.thinkingText}
                </pre>
              )}
            </div>
          )}

          {liveState.streamingText && (
            <Card elevated data-testid="session-live-stream">
              <CardBody className="px-4 py-3.5">
                <Markdown source={liveState.streamingText} onOpenLink={onOpenExternal} />
              </CardBody>
            </Card>
          )}

          {isRunning && !liveState.thinkingText && !liveState.streamingText && (
            <div className="px-1 py-1">
              <ActivityLoader
                size="md"
                label={activeLabel}
                elapsed={head?.since ? formatElapsedSince(head.since, nowMs) : null}
                data-testid="session-active-loader"
              />
            </div>
          )}
        </div>
      </div>

      {/* Session Composer Footer */}
      <div className="shrink-0 border-t border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-6 py-3">
        <div className="mx-auto flex max-w-[920px] flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {composerFiles.map((f, idx) => (
                <Chip
                  key={`${f.name}-${idx}`}
                  label={f.name}
                  onRemove={() => setComposerFiles((prev) => prev.filter((_, i) => i !== idx))}
                />
              ))}
            </div>
            {(head?.queued ?? 0) > 0 && <Badge tone="warn">{head!.queued} queued</Badge>}
          </div>

          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                fireAndForget(handleAttach(e.target.files));
                e.target.value = "";
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              aria-label="Attach file to session"
              iconLeft={<Icon name="paperclip" className="h-4 w-4" aria-hidden="true" />}
              onClick={() => fileInputRef.current?.click()}
            />
            <div className="min-w-0 flex-1">
              <Textarea
                aria-label="Send message to session"
                placeholder={isRunning ? "Queue follow-up instruction for this session…" : "Send next turn to session…"}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onSubmitEnter={() => fireAndForget(handleSend())}
                rows={1}
                maxRows={5}
                disabled={sending}
              />
            </div>
            <Button
              size="md"
              variant="primary"
              loading={sending}
              disabled={sending || (!composerText.trim() && composerFiles.length === 0)}
              iconLeft={<Icon name="send" className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => fireAndForget(handleSend())}
            >
              Send
            </Button>
          </div>
        </div>
      </div>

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
