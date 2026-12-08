import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  FocusCandidateView,
  FocusExtractionStatusView,
  FocusFrameActionRequest,
  FocusFrameView,
  FocusRoomStateResponse,
  FocusStepView,
  FocusSweepReport,
  PluginLiveEvent,
} from "@/api/types.ts";
import { Badge, Button, Chip, Icon, IconButton, Input, ProgressBar, Tooltip, cn } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const FOCUS_RAIL_OPEN_EVENT = "emberhut:focus-rail-open";

/** Most semantic suggestions the rail shows (the server keeps five as well). */
const MAX_VISIBLE_CANDIDATES = 5;

const EXTRACTION_COPY: Record<FocusExtractionStatusView["mode"], { icon: "cpu" | "sparkles" | "list-checks"; hint: string }> = {
  perceive_local: {
    icon: "cpu",
    hint: "Perceive reads each message locally; only calibrated goals change Focus.",
  },
  llm_structured: {
    icon: "sparkles",
    hint: "A semantic model reads each message; acknowledgements and questions never change Focus.",
  },
  manual_and_tasks_only: {
    icon: "list-checks",
    hint: "Turn reading is off: Focus follows task plans, agent tools and frames you pin.",
  },
};

function isStepDone(step: FocusStepView): boolean {
  return step.status === "done" || step.status === "skipped";
}

function sweptCount(report: FocusSweepReport): number {
  return (
    report.legacyCandidates +
    report.expiredCandidates +
    report.cappedCandidates +
    report.legacyFrames +
    report.placeholderTaskFrames +
    report.legacyTaskSteps
  );
}

function stepStatusIcon(step: FocusStepView): "check-circle" | "clock" | "alert-circle" | "circle" {
  if (step.status === "done" || step.status === "skipped") return "check-circle";
  if (step.status === "blocked") return "alert-circle";
  if (step.status === "doing") return "clock";
  return "circle";
}

function latestRoomEventKey(events: readonly PluginLiveEvent[], roomId: number): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (!evt || evt.pluginId !== "focus") continue;
    const payload = evt.payload;
    if (payload && typeof payload === "object" && "roomId" in payload) {
      const evtRoom = (payload as { roomId?: unknown }).roomId;
      if (typeof evtRoom === "number" && evtRoom !== roomId) continue;
    }
    return `${evt.emittedAt}:${evt.topic}:${i}`;
  }
  return "";
}

/** Lazy `chat.rightRail` component displaying the room's active Focus Stack, weighted DAG plan,
 * ready vs. blocked steps, provisional candidates, and suspended return stack. */
export function FocusRightRail({ context, events }: PluginSlotComponentProps) {
  const roomId = typeof context?.roomId === "number" ? context.roomId : 1;
  const forceExpanded = context?.forceExpanded === true;
  const initialOpenCreate = context?.openCreate === true;
  const onClose = typeof context?.onClose === "function" ? (context.onClose as () => void) : null;
  const client = useWorkspace((s) => s.getClient());
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const store = useWorkspaceStoreApi();

  const [roomState, setRoomState] = useState<FocusRoomStateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [collapsedOverride, setCollapsedOverride] = useState<boolean | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(initialOpenCreate);
  const [newTitle, setNewTitle] = useState("");
  const [newSummary, setNewSummary] = useState("");
  const [newStepTitle, setNewStepTitle] = useState("");

  useEffect(() => {
    setCollapsedOverride(null);
    setShowCreateForm(initialOpenCreate);
    setError(null);
  }, [initialOpenCreate, roomId]);

  const loadState = useCallback(async () => {
    if (!client || connectionMode === "preview") {
      setRoomState(null);
      return;
    }
    setLoading(true);
    try {
      const next = await client.getFocusState(roomId);
      setRoomState(next);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load Focus state");
    } finally {
      setLoading(false);
    }
  }, [client, connectionMode, roomId]);

  const eventKey = useMemo(() => latestRoomEventKey(events, roomId), [events, roomId]);

  useEffect(() => {
    loadState().catch(() => undefined);
  }, [loadState, eventKey]);

  useEffect(() => {
    const handler = (evt: Event) => {
      const custom = evt as CustomEvent<{ roomId?: number; openCreate?: boolean }>;
      if (!custom.detail?.roomId || custom.detail.roomId === roomId) {
        setCollapsedOverride(false);
        if (custom.detail?.openCreate) {
          setShowCreateForm(true);
        }
      }
    };
    window.addEventListener(FOCUS_RAIL_OPEN_EVENT, handler);
    return () => window.removeEventListener(FOCUS_RAIL_OPEN_EVENT, handler);
  }, [roomId]);

  const runFrameAction = useCallback(
    async (req: Omit<FocusFrameActionRequest, "roomId">) => {
      if (!client) return;
      setMutating(true);
      try {
        const next = await client.mutateFocusFrame({ ...req, roomId });
        setRoomState(next);
        setError(null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Focus action failed");
      } finally {
        setMutating(false);
      }
    },
    [client, roomId],
  );

  const handleSweep = useCallback(async () => {
    if (!client) return;
    setMutating(true);
    try {
      const swept = await client.sweepFocusRoom(roomId);
      setRoomState(swept.state);
      const removed = sweptCount(swept.report);
      setNotice(removed > 0 ? `Cleared ${removed} stale item${removed === 1 ? "" : "s"}` : "Nothing stale to clear");
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Sweep failed");
    } finally {
      setMutating(false);
    }
  }, [client, roomId]);

  const handleToggleStep = useCallback(
    async (step: FocusStepView) => {
      if (!client) return;
      setMutating(true);
      try {
        const next = await client.mutateFocusStep({
          roomId,
          action: "update",
          stepId: step.id,
          status: isStepDone(step) ? "todo" : "done",
        });
        setRoomState(next);
        setError(null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Step update failed");
      } finally {
        setMutating(false);
      }
    },
    [client, roomId],
  );

  const handleCreateFrame = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const title = newTitle.trim();
      if (!title) return;
      runFrameAction({
        action: "create",
        title,
        summary: newSummary.trim() || undefined,
        push: true,
      })
        .then(() => {
          setNewTitle("");
          setNewSummary("");
          setShowCreateForm(false);
          setCollapsedOverride(false);
        })
        .catch(() => undefined);
    },
    [newSummary, newTitle, runFrameAction],
  );

  const activeFrame: FocusFrameView | undefined = useMemo(() => {
    if (!roomState?.activeFrameId) return undefined;
    return roomState.frames.find((f) => f.id === roomState.activeFrameId);
  }, [roomState]);

  const activeSteps = useMemo(() => {
    if (!roomState || !activeFrame) return [];
    return roomState.steps
      .filter((s) => s.frameId === activeFrame.id)
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }, [activeFrame, roomState]);

  const stepTitles = useMemo(() => new Map((roomState?.steps ?? []).map((s) => [`step:${s.id}`, s.title])), [roomState]);

  const handleAddStep = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const title = newStepTitle.trim();
      if (!title || !activeFrame || !client) return;
      setMutating(true);
      client
        .mutateFocusStep({
          roomId,
          action: "add",
          frameId: activeFrame.id,
          title,
        })
        .then((next) => {
          setRoomState(next);
          setNewStepTitle("");
          setError(null);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : "Failed to add step");
        })
        .finally(() => setMutating(false));
    },
    [activeFrame, client, newStepTitle, roomId],
  );

  const hasContent = Boolean(roomState && (roomState.frames.length > 0 || roomState.candidates.length > 0));
  const isExpanded = forceExpanded ? collapsedOverride !== true : collapsedOverride !== null ? !collapsedOverride : hasContent;

  if (!isExpanded) {
    const count = (roomState?.frames.filter((f) => f.status !== "archived").length ?? 0) + (roomState?.candidates.length ?? 0);
    return (
      <aside
        data-testid="focus-right-rail"
        data-collapsed="true"
        aria-label="Focus Stack Rail (Collapsed)"
        className="flex h-full min-h-0 w-10 shrink-0 flex-col items-center gap-2 border-l border-[var(--eh-border-default)] bg-[var(--eh-pane-rail,var(--eh-desktop-sidebar))] py-2.5"
      >
        <IconButton
          aria-label="Expand Focus Stack"
          tooltip="Focus Stack & Plan DAG"
          icon={<Icon name="layers" className="h-4 w-4" />}
          size="sm"
          onClick={() => setCollapsedOverride(false)}
        />
        {count > 0 && (
          <Badge tone={activeFrame ? "accent" : "neutral"} className="px-1.5 text-micro">
            {count}
          </Badge>
        )}
      </aside>
    );
  }

  const returnStack = roomState?.returnStack ?? [];
  const candidates: FocusCandidateView[] = (roomState?.candidates ?? []).slice(0, MAX_VISIBLE_CANDIDATES);
  const extraction = roomState?.extraction;
  const extractionCopy = extraction ? EXTRACTION_COPY[extraction.mode] : undefined;
  const activeTaskId = activeFrame?.taskId ?? null;
  const stepsFromTask = activeTaskId !== null;
  const doneSteps = activeSteps.filter(isStepDone).length;
  const stuckSteps = activeSteps.filter((s) => s.status === "blocked").length;
  const otherSuspended = (roomState?.frames ?? []).filter(
    (f) => f.id !== activeFrame?.id && !returnStack.some((r) => r.frameId === f.id) && f.status !== "archived",
  );

  return (
    <aside
      data-testid="focus-right-rail"
      data-collapsed="false"
      aria-label="Focus Stack Rail"
      className="flex h-full min-h-0 w-[300px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--eh-border-default)] bg-[var(--eh-pane-rail,var(--eh-desktop-sidebar))] p-3 text-[var(--eh-text)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon name="layers" className="h-4 w-4 shrink-0 text-[var(--eh-accent)]" />
          <span className="shrink-0 text-list font-semibold">Focus</span>
          {extraction && extractionCopy && (
            <Tooltip
              content={
                extraction.lastAbstainReason ? `${extractionCopy.hint} Last skipped: ${extraction.lastAbstainReason}.` : extractionCopy.hint
              }
            >
              <span data-testid="focus-extraction-mode" data-mode={extraction.mode}>
                <Badge
                  tone={extraction.mode === "manual_and_tasks_only" ? "neutral" : "accent"}
                  icon={<Icon name={extractionCopy.icon} className="h-3 w-3" />}
                  className="whitespace-nowrap text-micro"
                >
                  {extraction.label}
                </Badge>
              </span>
            </Tooltip>
          )}
          {loading && <Icon name="loader" className="h-3.5 w-3.5 animate-spin text-[var(--eh-text-faint)]" />}
        </div>
        <div className="flex items-center gap-1">
          <IconButton
            aria-label="Clear stale focus items"
            tooltip="Clear stale"
            icon={<Icon name="wand" className="h-3.5 w-3.5" />}
            size="sm"
            disabled={mutating || !roomState}
            onClick={() => {
              handleSweep().catch(() => undefined);
            }}
          />
          <IconButton
            aria-label="New focus frame"
            tooltip="New focus frame"
            icon={<Icon name="plus" className="h-3.5 w-3.5" />}
            size="sm"
            onClick={() => setShowCreateForm((prev) => !prev)}
          />
          <IconButton
            aria-label="Collapse Focus Stack"
            tooltip="Collapse Focus rail"
            icon={<Icon name="chevron-right" className="h-3.5 w-3.5" />}
            size="sm"
            onClick={() => {
              if (onClose) {
                onClose();
              } else {
                setCollapsedOverride(true);
              }
            }}
          />
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-danger)]/30 bg-[var(--eh-danger-soft)] px-2.5 py-1.5 text-caption text-[var(--eh-danger-text)]">
          <span className="truncate">{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-micro font-medium underline">
            Dismiss
          </button>
        </div>
      )}

      {notice && !error && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] px-2.5 py-1.5 text-caption text-[var(--eh-text-muted)]"
        >
          <span className="truncate">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-micro font-medium underline">
            OK
          </button>
        </div>
      )}

      {extraction?.mode === "manual_and_tasks_only" && (
        <div
          data-testid="focus-extraction-off"
          className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-md)] border border-dashed border-[var(--eh-border)] px-2.5 py-1.5 text-caption text-[var(--eh-text-muted)]"
        >
          <span className="leading-snug">Focus follows tasks and what you pin.</span>
          <Button
            size="sm"
            variant="ghost"
            iconLeft={<Icon name="settings" className="h-3 w-3" />}
            onClick={() => store.getState().navigate({ kind: "settings", pane: "connections", pluginId: "perceive" })}
          >
            Turn on
          </Button>
        </div>
      )}

      {showCreateForm && (
        <form
          onSubmit={handleCreateFrame}
          className="flex flex-col gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] p-2.5"
        >
          <Input
            inputSize="sm"
            placeholder="Focus title..."
            aria-label="New focus title"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            disabled={mutating}
          />
          <Input
            inputSize="sm"
            placeholder="Optional summary..."
            aria-label="New focus summary"
            value={newSummary}
            onChange={(e) => setNewSummary(e.target.value)}
            disabled={mutating}
          />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setShowCreateForm(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" type="submit" disabled={mutating || !newTitle.trim()}>
              Push Focus
            </Button>
          </div>
        </form>
      )}

      {!hasContent && !showCreateForm && (
        <div className="flex flex-col gap-2.5 rounded-[var(--eh-radius-lg)] border border-dashed border-[var(--eh-border)] bg-[var(--eh-surface-subtle)] p-3 text-caption text-[var(--eh-text-muted)]">
          <p className="leading-relaxed">
            No active Focus frames in this room yet. Start a frame below to pin your current goal and plan, or keep chatting.
          </p>
          <Button
            size="sm"
            variant="secondary"
            iconLeft={<Icon name="plus" className="h-3.5 w-3.5" />}
            onClick={() => setShowCreateForm(true)}
          >
            Start a focus frame
          </Button>
        </div>
      )}

      {activeFrame && (
        <section className="flex flex-col gap-2.5 rounded-[var(--eh-radius-lg)] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Badge tone="accent" dot>
                  Active
                </Badge>
                {activeFrame.pinned && <Badge tone="neutral">Pinned</Badge>}
                {activeTaskId !== null && (
                  <Chip
                    label={`T-${activeTaskId}`}
                    leading={<Icon name="list-checks" className="h-3 w-3" />}
                    onClick={() => store.getState().navigate({ kind: "task", taskId: activeTaskId })}
                  />
                )}
              </div>
              <h4 className="mt-1.5 text-list font-semibold leading-snug text-[var(--eh-text)]">{activeFrame.title}</h4>
              {activeFrame.summary && <p className="mt-0.5 text-caption leading-snug text-[var(--eh-text-muted)]">{activeFrame.summary}</p>}
            </div>
          </div>

          {activeSteps.length > 0 && (
            <ProgressBar
              value={activeFrame.progress * 100}
              showValue
              label={`${doneSteps}/${activeSteps.length} steps${stuckSteps > 0 ? ` · ${stuckSteps} blocked` : ""}`}
              size="sm"
              tone={stuckSteps > 0 ? "warn" : "accent"}
            />
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              disabled={mutating}
              iconLeft={<Icon name="pause" className="h-3 w-3" />}
              onClick={() => {
                runFrameAction({ action: "suspend", frameId: activeFrame.id }).catch(() => undefined);
              }}
            >
              Suspend
            </Button>
            <Button
              size="sm"
              variant="subtle"
              disabled={mutating}
              iconLeft={<Icon name="check-circle" className="h-3 w-3" />}
              onClick={() => {
                runFrameAction({ action: "pop", targetStatus: "completed" }).catch(() => undefined);
              }}
            >
              Complete & Pop
            </Button>
          </div>

          <div className="flex flex-col gap-1.5 border-t border-[var(--eh-border-subtle)] pt-2">
            <span className="text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
              {stepsFromTask ? `Steps from T-${activeTaskId} plan` : "Steps"}
            </span>
            {activeSteps.length === 0 ? (
              <span className="text-caption text-[var(--eh-text-faint)]">No steps yet.</span>
            ) : (
              <div className="flex flex-col gap-1">
                {activeSteps.map((step) => (
                  <button
                    key={step.id}
                    type="button"
                    role="checkbox"
                    aria-checked={isStepDone(step)}
                    aria-label={step.title}
                    disabled={mutating || stepsFromTask}
                    title={stepsFromTask ? "Ticked from the task's plan" : undefined}
                    onClick={() => {
                      handleToggleStep(step).catch(() => undefined);
                    }}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-[var(--eh-radius-sm)] px-1.5 py-1 text-left transition-colors enabled:hover:bg-[var(--eh-hover)] disabled:cursor-default",
                      step.status === "done" && "opacity-70",
                    )}
                  >
                    <Icon
                      name={stepStatusIcon(step)}
                      className={cn(
                        "mt-0.5 h-3.5 w-3.5 shrink-0",
                        step.status === "done"
                          ? "text-[var(--eh-success)]"
                          : step.status === "blocked"
                            ? "text-[var(--eh-warn)]"
                            : step.status === "doing"
                              ? "text-[var(--eh-accent)]"
                              : "text-[var(--eh-text-faint)]",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className={cn("text-caption leading-snug", step.status === "done" && "line-through")}>{step.title}</div>
                      {step.blockedBy.length > 0 && !isStepDone(step) && (
                        <div className="text-micro text-[var(--eh-text-faint)]">
                          After {step.blockedBy.map((ref) => stepTitles.get(ref) ?? ref).join(", ")}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
            {!stepsFromTask && (
              <form onSubmit={handleAddStep} className="mt-1 flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <Input
                    inputSize="sm"
                    placeholder="Add a step..."
                    aria-label="New step title"
                    value={newStepTitle}
                    onChange={(e) => setNewStepTitle(e.target.value)}
                    disabled={mutating}
                  />
                </div>
                <IconButton
                  aria-label="Add step"
                  tooltip="Add step"
                  type="submit"
                  variant="secondary"
                  size="sm"
                  icon={<Icon name="plus" className="h-3.5 w-3.5" />}
                  disabled={mutating || !newStepTitle.trim()}
                />
              </form>
            )}
          </div>
        </section>
      )}

      {candidates.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
              Candidates ({candidates.length})
            </span>
          </div>
          {candidates.map((cand) => (
            <div
              key={cand.id}
              className="flex flex-col gap-1.5 rounded-[var(--eh-radius-md)] border border-[var(--eh-border)] bg-[var(--eh-surface-subtle)] p-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-caption font-medium leading-snug text-[var(--eh-text)]">{cand.provisionalTitle}</span>
                {typeof cand.confidence === "number" ? (
                  <Badge tone="neutral" className="tabular-nums">
                    {Math.round(cand.confidence * 100)}%
                  </Badge>
                ) : (
                  <Badge tone="warn">x{cand.reinforcements}</Badge>
                )}
              </div>
              {cand.goalSummary && <p className="text-micro leading-snug text-[var(--eh-text-muted)]">{cand.goalSummary}</p>}
              {cand.steps && cand.steps.length > 0 && (
                <span className="text-micro text-[var(--eh-text-faint)]">
                  {cand.steps.length} step{cand.steps.length === 1 ? "" : "s"} proposed
                </span>
              )}
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="subtle"
                  disabled={mutating}
                  onClick={() => {
                    runFrameAction({ action: "promote_candidate", candidateId: cand.id, push: true }).catch(() => undefined);
                  }}
                >
                  Promote
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={mutating}
                  onClick={() => {
                    runFrameAction({ action: "dismiss_candidate", candidateId: cand.id }).catch(() => undefined);
                  }}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ))}
        </section>
      )}

      {returnStack.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <span className="text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
            Return Stack ({returnStack.length})
          </span>
          {returnStack.map((entry) => (
            <div
              key={entry.frameId}
              className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] px-2.5 py-2"
            >
              <div className="min-w-0">
                <div className="truncate text-caption font-medium text-[var(--eh-text)]">{entry.title}</div>
                <div className="text-micro text-[var(--eh-text-faint)] tabular-nums">
                  {Math.round(entry.progress * 100)}% · {entry.readyStepCount} ready
                </div>
              </div>
              <IconButton
                aria-label={`Resume ${entry.title}`}
                tooltip="Resume onto stack top"
                icon={<Icon name="play" className="h-3.5 w-3.5" />}
                size="sm"
                variant="secondary"
                disabled={mutating}
                onClick={() => {
                  runFrameAction({ action: "activate", frameId: entry.frameId }).catch(() => undefined);
                }}
              />
            </div>
          ))}
        </section>
      )}

      {otherSuspended.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <span className="text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
            Other Frames ({otherSuspended.length})
          </span>
          {otherSuspended.map((frame) => (
            <div
              key={frame.id}
              className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="truncate text-caption font-medium text-[var(--eh-text)]">{frame.title}</div>
                <div className="text-micro text-[var(--eh-text-faint)]">
                  {frame.status} · {Math.round(frame.progress * 100)}%
                </div>
              </div>
              {frame.status !== "completed" && (
                <IconButton
                  aria-label={`Activate ${frame.title}`}
                  tooltip="Push onto Focus Stack"
                  icon={<Icon name="arrow-up" className="h-3.5 w-3.5" />}
                  size="sm"
                  disabled={mutating}
                  onClick={() => {
                    runFrameAction({ action: "activate", frameId: frame.id }).catch(() => undefined);
                  }}
                />
              )}
            </div>
          ))}
        </section>
      )}
    </aside>
  );
}

export default FocusRightRail;
