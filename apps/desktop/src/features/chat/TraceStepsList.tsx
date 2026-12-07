import { useState } from "react";
import type { LiveStep, TraceSummary } from "@/api/types.ts";
import { Badge, Button, Icon } from "@/design-system/index.ts";

/** Format trace counts into a compact summary string. */
export function formatTraceSummary(summary: TraceSummary): string {
  return `${summary.steps} steps · ${summary.files} files · +${summary.added}/-${summary.removed}`;
}

interface TraceStepsListProps {
  steps: LiveStep[];
  cut?: boolean;
  sessionId?: string | null;
  onOpenSession?: (sessionId: string) => void;
}

/** Shared glass-box tool step list used in TraceDrawer and inline task turns. */
export function TraceStepsList({ steps, cut, sessionId, onOpenSession }: TraceStepsListProps) {
  const [openDiffs, setOpenDiffs] = useState<Record<string, boolean>>({});

  return (
    <div className="flex flex-col gap-2.5">
      {sessionId && onOpenSession && (
        <div className="flex items-center justify-between gap-2 text-caption text-[var(--eh-text-muted)]">
          <span className="truncate font-mono">Session {sessionId}</span>
          <Button size="sm" variant="ghost" onClick={() => onOpenSession(sessionId)}>
            Open session
          </Button>
        </div>
      )}

      {steps.map((step) => {
        const hasDiff = Boolean(step.detail?.diff);
        const diffOpen = Boolean(openDiffs[step.id]);
        return (
          <div key={step.id} className="rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {step.status === "failed" ? (
                  <Icon name="x-circle" className="h-4 w-4 shrink-0 text-[var(--eh-danger)]" />
                ) : (
                  <Icon name="check-circle" className="h-4 w-4 shrink-0 text-[var(--eh-success)]" />
                )}
                <span className="truncate text-list font-medium text-[var(--eh-text)]">{step.label}</span>
              </div>
              <Badge tone="neutral" variant="soft">
                {step.kind}
              </Badge>
            </div>

            {step.detail?.command && (
              <div className="mt-2 flex items-center gap-1.5 rounded-[var(--eh-radius-sm)] bg-[var(--eh-bg)] px-2.5 py-1.5 font-mono text-caption text-[var(--eh-text)]">
                <Icon name="terminal" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
                <span className="truncate">{step.detail.command}</span>
                {typeof step.detail.exit === "number" && (
                  <Badge tone={step.detail.exit === 0 ? "success" : "danger"} variant="soft" className="ml-auto">
                    exit {step.detail.exit}
                  </Badge>
                )}
              </div>
            )}

            {step.detail?.files && step.detail.files.length > 0 && (
              <div className="mt-2 flex flex-col gap-1">
                {step.detail.files.map((f) => (
                  <div key={f.path} className="flex items-center gap-1.5 text-caption text-[var(--eh-text-muted)]">
                    <Icon name="file-text" className="h-3 w-3 shrink-0" />
                    <span className="truncate font-mono">{f.path}</span>
                    {(f.added || f.removed) && (
                      <span className="ml-auto font-mono text-micro tabular-nums">
                        +{f.added ?? 0} / -{f.removed ?? 0}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {hasDiff && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setOpenDiffs((prev) => ({ ...prev, [step.id]: !prev[step.id] }))}
                  className="text-micro font-medium text-[var(--eh-accent-text)] hover:underline"
                >
                  {diffOpen ? "Hide diff" : "Show diff"}
                </button>
                {diffOpen && (
                  <pre className="mt-1.5 max-h-40 overflow-auto rounded-[var(--eh-radius-sm)] bg-[var(--eh-bg)] p-2 font-mono text-micro text-[var(--eh-text-muted)]">
                    {step.detail?.diff}
                  </pre>
                )}
              </div>
            )}

            {step.detail?.output && (
              <pre className="mt-2 max-h-40 overflow-auto rounded-[var(--eh-radius-sm)] bg-[var(--eh-bg)] p-2 font-mono text-micro text-[var(--eh-text-muted)]">
                {step.detail.output}
              </pre>
            )}
          </div>
        );
      })}

      {cut && <p className="text-micro text-[var(--eh-text-faint)]">Trace output truncated for size.</p>}
    </div>
  );
}
