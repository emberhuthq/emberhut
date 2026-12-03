import { AlertOctagon, CheckCircle2, ChevronDown, ChevronRight, Circle, Clock, ExternalLink, Loader2, MinusCircle } from "lucide-react";
import { useMemo, useState } from "react";
import type { Plan, PlanStep, PlanSummary } from "@/api/types.ts";
import { Badge, Button, cn } from "@/design-system/index.ts";
import { formatElapsedSince, formatRelativeTime } from "@/features/phase3Data.ts";
import { computePlanBreakdown } from "./taskHierarchy.ts";

export interface TaskPlanChecklistProps {
  plan?: Plan | null;
  summary?: PlanSummary | null;
  onOpenExternal: (url: string) => void;
}

function StepIcon({ state }: { state: string }) {
  switch (state) {
    case "done":
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--eh-success)]" aria-hidden="true" />;
    case "doing":
      return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--eh-accent)]" aria-hidden="true" />;
    case "blocked":
      return <AlertOctagon className="h-4 w-4 shrink-0 text-[var(--eh-danger)]" aria-hidden="true" />;
    case "skipped":
      return <MinusCircle className="h-4 w-4 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />;
    default:
      return <Circle className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />;
  }
}

function segmentFillClass(state: string): string {
  switch (state) {
    case "done":
      return "bg-[var(--eh-success)]";
    case "doing":
      return "bg-[var(--eh-accent)]";
    case "blocked":
      return "bg-[var(--eh-danger)]";
    case "skipped":
      return "bg-[var(--eh-border)] opacity-60";
    default:
      return "bg-[var(--eh-track)]";
  }
}

function StepRow({
  step,
  indented = false,
  onOpenExternal,
}: {
  step: PlanStep;
  indented?: boolean;
  onOpenExternal: (url: string) => void;
}) {
  const isDone = step.state === "done";
  const isDoing = step.state === "doing";
  const isBlocked = step.state === "blocked";
  const isSkipped = step.state === "skipped";

  return (
    <div
      data-testid={`plan-step-${step.id}`}
      className={cn(
        "flex items-start gap-2.5 rounded-[8px] px-2.5 py-1.5 transition-colors",
        indented && "ml-6 border-l border-[var(--eh-border-subtle)] pl-3",
        isDoing && "border border-[var(--eh-accent)]/35 bg-[var(--eh-accent-soft)]/45",
        isBlocked && "border border-[var(--eh-danger)]/40 bg-[var(--eh-danger-soft)]/45",
      )}
    >
      <span className="mt-0.5">
        <StepIcon state={step.state} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={cn(
              "text-[13px] leading-snug",
              isDoing ? "font-semibold text-[var(--eh-text)]" : isBlocked ? "font-semibold text-[var(--eh-danger-text)]" : "font-medium",
              isDone && "text-[var(--eh-text-muted)]",
              isSkipped && "text-[var(--eh-text-faint)] line-through",
              !isDone && !isDoing && !isBlocked && !isSkipped && "text-[var(--eh-text)]",
            )}
          >
            {step.title}
          </span>

          <div className="flex shrink-0 items-center gap-1.5">
            {isDoing && step.started && (
              <Badge tone="accent" icon={<Clock className="h-2.5 w-2.5" aria-hidden="true" />}>
                {formatElapsedSince(step.started)}
              </Badge>
            )}
            {step.link && (
              <button
                type="button"
                onClick={() => onOpenExternal(step.link!)}
                className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-2 py-0.5 text-[11px] font-medium text-[var(--eh-accent)] transition-colors hover:bg-[var(--eh-hover)]"
              >
                <span>Output</span>
                <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {step.note && (
          <p className={cn("text-[12px] leading-snug", isBlocked ? "text-[var(--eh-danger-text)]" : "text-[var(--eh-text-muted)]")}>
            {step.note}
          </p>
        )}
      </div>
    </div>
  );
}

/** Interactive Plan checklist showing segmented progress, nested substeps, blocked callouts, and ETA. */
export function TaskPlanChecklist({ plan, summary, onOpenExternal }: TaskPlanChecklistProps) {
  const [showEarlier, setShowEarlier] = useState(false);
  const [showLater, setShowLater] = useState(false);

  const breakdown = useMemo(() => computePlanBreakdown(plan?.steps ?? []), [plan?.steps]);
  const effectiveSummary = plan?.summary ?? summary;
  const doneCount = breakdown.total > 0 ? breakdown.done : (effectiveSummary?.done ?? 0);
  const totalCount = breakdown.total > 0 ? breakdown.total : (effectiveSummary?.total ?? 0);

  // Fold earlier/later steps automatically on very long plans (> 8 top-level steps), mirroring GPUI plan.rs
  const { earlierHidden, visibleSlice, laterHidden } = useMemo(() => {
    const items = breakdown.topLevel;
    if (items.length <= 8) {
      return { earlierHidden: [], visibleSlice: items, laterHidden: [] };
    }
    const focusIdx = Math.max(
      0,
      items.findIndex((i) => i.step.state === "doing" || i.step.state === "blocked"),
    );
    const startIdx = showEarlier ? 0 : Math.max(0, focusIdx - 1);
    const endIdx = showLater ? items.length : Math.min(items.length, focusIdx + 4);
    return {
      earlierHidden: items.slice(0, startIdx),
      visibleSlice: items.slice(startIdx, endIdx),
      laterHidden: items.slice(endIdx),
    };
  }, [breakdown.topLevel, showEarlier, showLater]);

  if (totalCount === 0 && breakdown.total === 0) {
    return (
      <div
        data-testid="task-plan-empty"
        className="rounded-[10px] border border-dashed border-[var(--eh-border)] bg-[var(--eh-surface-raised)]/30 px-4 py-3 text-[12.5px] text-[var(--eh-text-muted)]"
      >
        <span>No plan written yet.</span>
        {effectiveSummary?.unplannedTurn && (
          <span className="ml-1.5 text-[var(--eh-text-faint)]">
            Last worker turn completed {formatRelativeTime(effectiveSummary.unplannedTurn)} without a structured plan.
          </span>
        )}
      </div>
    );
  }

  const percent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <div
      data-testid="task-plan-checklist"
      className="flex flex-col gap-3 rounded-[12px] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)]/40 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--eh-text)]">Plan</h3>
          <span className="text-[12.5px] tabular-nums text-[var(--eh-text-muted)]">
            {doneCount} of {totalCount} done
            {breakdown.doing > 0 ? ` · ${breakdown.doing} active` : ""}
            {breakdown.blocked > 0 ? ` · ${breakdown.blocked} blocked` : ""}
            {breakdown.skipped > 0 ? ` · ${breakdown.skipped} skipped` : ""}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {effectiveSummary?.eta && (
            <Badge tone="neutral" icon={<Clock className="h-3 w-3" aria-hidden="true" />}>
              ETA: {effectiveSummary.eta}
            </Badge>
          )}
          <span className="text-[12px] font-semibold tabular-nums text-[var(--eh-text)]">{percent}%</span>
        </div>
      </div>

      {/* Multi-segment visual bar + progressbar ARIA semantics */}
      {breakdown.topLevel.length > 0 ? (
        <div
          role="progressbar"
          aria-label="Plan progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="flex h-2 w-full gap-1 overflow-hidden rounded-full"
        >
          {breakdown.topLevel.map(({ step }) => (
            <div
              key={`seg-${step.id}`}
              title={`${step.title} (${step.state})`}
              className={cn("h-full flex-1 rounded-full", segmentFillClass(step.state))}
            />
          ))}
        </div>
      ) : (
        <div
          role="progressbar"
          aria-label="Plan progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 w-full overflow-hidden rounded-full bg-[var(--eh-track)]"
        >
          <div style={{ width: `${percent}%` }} className="h-full rounded-full bg-[var(--eh-accent)]" />
        </div>
      )}

      {/* Checklist rows */}
      {breakdown.topLevel.length > 0 && (
        <div className="flex flex-col gap-1">
          {earlierHidden.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => setShowEarlier(true)}
              iconLeft={<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Show {earlierHidden.length} earlier {earlierHidden.length === 1 ? "step" : "steps"}
            </Button>
          )}

          {visibleSlice.map(({ step, substeps }) => (
            <div key={step.id} className="flex flex-col gap-0.5">
              <StepRow step={step} onOpenExternal={onOpenExternal} />
              {substeps.map((sub) => (
                <StepRow key={sub.id} step={sub} indented onOpenExternal={onOpenExternal} />
              ))}
            </div>
          ))}

          {laterHidden.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => setShowLater(true)}
              iconLeft={<ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Show {laterHidden.length} later {laterHidden.length === 1 ? "step" : "steps"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
