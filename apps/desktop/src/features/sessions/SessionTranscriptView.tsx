import { useMemo, useRef, useState } from "react";
import type { ChatFile, SessionStep } from "@/api/types.ts";
import { ActivityLoader, Badge, Button, Card, CardBody, Chip, CodeBlock, Icon, Markdown, Textarea, cn } from "@/design-system/index.ts";
import { fireAndForget, formatElapsedSince, formatRelativeTime } from "@/features/phase3Data.ts";

export const SESSION_MODEL_OPTIONS = [
  { value: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
  { value: "claude-opus-4-5", label: "Claude Opus 4.5" },
  { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
];

/** Map a session or thread status string to a design-system badge tone. */
export function sessionTone(status: string): "info" | "accent" | "warn" | "success" | "neutral" {
  const s = status.toLowerCase();
  if (s === "running" || s === "working") return "info";
  if (s === "waiting" || s === "asking") return "accent";
  if (s === "failed" || s === "error") return "warn";
  if (s === "done" || s === "completed") return "success";
  return "neutral";
}

/** Expandable tool invocation card inside a runner session transcript. */
export function ToolStepCard({ step, onOpenFile }: { step: SessionStep; onOpenFile?: (file: ChatFile) => void }) {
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
          <Icon name={expanded ? "chevron-down" : "chevron-right"} className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
          <Icon
            name="terminal"
            className={cn("h-3.5 w-3.5 shrink-0", step.error ? "text-[var(--eh-danger)]" : "text-[var(--eh-accent)]")}
          />
          <span className="font-mono text-caption font-semibold text-[var(--eh-text)]">{step.name ?? "Tool"}</span>
          {step.summary && <span className="truncate text-caption text-[var(--eh-text-muted)]">{step.summary}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {step.ms !== undefined && <span className="font-mono text-micro text-[var(--eh-text-faint)]">{step.ms}ms</span>}
          {step.error ? <Badge tone="danger">error</Badge> : <Badge tone="success">ok</Badge>}
        </div>
      </button>

      {expanded && (
        <div className="flex flex-col gap-2.5 border-t border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-3.5 py-3">
          {step.input && <CodeBlock language="bash" code={step.input} />}
          {step.diff && <CodeBlock language="diff" code={step.diff} />}
          {step.outcome && (
            <pre className="m-0 max-h-60 overflow-auto rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-code-bg)] p-2.5 font-mono text-caption leading-relaxed text-[var(--eh-text)] select-text">
              {step.outcome}
            </pre>
          )}
          {step.todos && step.todos.length > 0 && (
            <div className="flex flex-col gap-1">
              {step.todos.map((todo, idx) => (
                <div key={todo.id ?? idx} className="flex items-center gap-2 text-caption">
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

export interface SessionTranscriptViewProps {
  steps: SessionStep[];
  thinkingText?: string;
  thinkSince?: string | null;
  streamingText?: string;
  isRunning?: boolean;
  activeLabel?: string;
  headSince?: string | null;
  nowMs?: number;
  collapseToolGroups?: boolean;
  emptyText?: string;
  onOpenFile?: (file: ChatFile) => void;
  onOpenExternal: (url: string) => void;
}

type TranscriptChunk = { kind: "tools"; seq: number; steps: SessionStep[] } | { kind: "step"; step: SessionStep };

/** Shared runner/worker session transcript renderer with optional collapsible tool-step grouping. */
export function SessionTranscriptView({
  steps,
  thinkingText,
  thinkSince,
  streamingText,
  isRunning = false,
  activeLabel = "Working…",
  headSince,
  nowMs = Date.now(),
  collapseToolGroups = false,
  emptyText,
  onOpenFile,
  onOpenExternal,
}: SessionTranscriptViewProps) {
  const [thinkExpanded, setThinkExpanded] = useState(true);
  const [openGroups, setOpenGroups] = useState<Record<number, boolean>>({});

  const chunks = useMemo<TranscriptChunk[]>(() => {
    if (!collapseToolGroups) return steps.map((step) => ({ kind: "step", step }));
    const out: TranscriptChunk[] = [];
    for (const step of steps) {
      if (step.kind === "tool") {
        const last = out[out.length - 1];
        if (last?.kind === "tools") {
          last.steps.push(step);
        } else {
          out.push({ kind: "tools", seq: step.seq, steps: [step] });
        }
      } else {
        out.push({ kind: "step", step });
      }
    }
    return out;
  }, [collapseToolGroups, steps]);

  const empty = chunks.length === 0 && !thinkingText && !streamingText && !isRunning;

  return (
    <div className="flex flex-col gap-3">
      {empty && emptyText && <p className="text-list text-[var(--eh-text-muted)]">{emptyText}</p>}

      {chunks.map((chunk) => {
        if (chunk.kind === "tools") {
          const open = Boolean(openGroups[chunk.seq]);
          const hasError = chunk.steps.some((s) => s.error);
          const names = chunk.steps
            .map((s) => s.name ?? "Tool")
            .slice(0, 3)
            .join(", ");
          const extra = chunk.steps.length > 3 ? ` +${chunk.steps.length - 3}` : "";
          return (
            <div
              key={`tg-${chunk.seq}`}
              className="overflow-hidden rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/40"
            >
              <button
                type="button"
                aria-expanded={open}
                data-testid={`session-tool-group-${chunk.seq}`}
                onClick={() => setOpenGroups((p) => ({ ...p, [chunk.seq]: !p[chunk.seq] }))}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-caption transition-colors hover:bg-[var(--eh-hover)]/50"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--eh-text-muted)]">
                  <Icon name={open ? "chevron-down" : "chevron-right"} className="h-3.5 w-3.5 shrink-0" />
                  <Icon
                    name="terminal"
                    className={cn("h-3.5 w-3.5 shrink-0", hasError ? "text-[var(--eh-danger)]" : "text-[var(--eh-accent)]")}
                  />
                  <span className="font-medium text-[var(--eh-text)]">
                    {chunk.steps.length} tool {chunk.steps.length === 1 ? "step" : "steps"}
                  </span>
                  <span className="truncate font-mono text-micro text-[var(--eh-text-faint)]">
                    {names}
                    {extra}
                  </span>
                </span>
                <Badge tone={hasError ? "danger" : "neutral"}>{hasError ? "error" : "trace"}</Badge>
              </button>
              {open && (
                <div className="flex flex-col gap-2 border-t border-[var(--eh-border-subtle)] p-2.5">
                  {chunk.steps.map((s) => (
                    <ToolStepCard key={s.seq} step={s} onOpenFile={onOpenFile} />
                  ))}
                </div>
              )}
            </div>
          );
        }

        const step = chunk.step;
        if (step.kind === "user") {
          return (
            <Card key={step.seq} className="ml-auto max-w-[82%] border-[var(--eh-accent)]/30 bg-[var(--eh-accent-soft)]/35">
              <CardBody className="flex flex-col gap-2 px-4 py-3">
                <div className="flex items-center justify-between gap-2 text-micro font-medium text-[var(--eh-text-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Icon name="user" className="h-3 w-3" aria-hidden="true" /> You
                  </span>
                  {step.at && <span>{formatRelativeTime(step.at)}</span>}
                </div>
                {step.text && <p className="whitespace-pre-wrap text-list leading-relaxed text-[var(--eh-text)]">{step.text}</p>}
                {step.files && step.files.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {step.files.map((f, idx) => (
                      <Chip key={`${f.name}-${idx}`} label={f.name} onClick={f.url && onOpenFile ? () => onOpenFile(f) : undefined} />
                    ))}
                  </div>
                )}
              </CardBody>
            </Card>
          );
        }

        if (step.kind === "tool") {
          return <ToolStepCard key={step.seq} step={step} onOpenFile={onOpenFile} />;
        }

        if (step.kind === "assistant" && step.text) {
          return (
            <Card key={step.seq} elevated>
              <CardBody className="flex flex-col gap-1.5 px-4 py-3.5">
                <div className="flex items-center justify-between gap-2 text-micro font-medium text-[var(--eh-text-faint)]">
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
            className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/35 px-3.5 py-2 text-caption text-[var(--eh-text-muted)]"
          >
            {step.summary ?? step.doing ?? step.text ?? step.kind}
          </div>
        );
      })}

      {thinkingText && (
        <div className="overflow-hidden rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/45">
          <button
            type="button"
            onClick={() => setThinkExpanded((p) => !p)}
            className="flex w-full items-center justify-between px-3.5 py-2 text-left text-caption font-medium text-[var(--eh-text-muted)]"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Icon name={thinkExpanded ? "chevron-down" : "chevron-right"} className="h-3.5 w-3.5 shrink-0" />
              <ActivityLoader
                size="sm"
                label="Thinking…"
                elapsed={thinkSince ? formatElapsedSince(thinkSince, nowMs) : null}
                data-testid="session-thinking-loader"
              />
            </span>
          </button>
          {thinkExpanded && (
            <pre className="m-0 border-t border-[var(--eh-border-subtle)] px-3.5 py-2.5 whitespace-pre-wrap font-mono text-caption leading-relaxed text-[var(--eh-text-muted)]">
              {thinkingText}
            </pre>
          )}
        </div>
      )}

      {streamingText && (
        <Card elevated data-testid="session-live-stream">
          <CardBody className="px-4 py-3.5">
            <Markdown source={streamingText} onOpenLink={onOpenExternal} />
          </CardBody>
        </Card>
      )}

      {isRunning && !thinkingText && !streamingText && (
        <div className="px-1 py-1">
          <ActivityLoader
            size="md"
            label={activeLabel}
            elapsed={headSince ? formatElapsedSince(headSince, nowMs) : null}
            data-testid="session-active-loader"
          />
        </div>
      )}
    </div>
  );
}

export interface CompactComposerBarProps {
  ariaLabel: string;
  attachAriaLabel?: string;
  placeholder: string;
  text: string;
  onTextChange: (next: string) => void;
  files: ChatFile[];
  onRemoveFile: (index: number) => void;
  onAttachFiles: (files: FileList | null) => Promise<void> | void;
  sending: boolean;
  onSend: () => Promise<void> | void;
  queuedCount?: number;
  hint?: string | null;
}

/** Pinned bottom composer shared by SessionDetailPage and TaskDetailPage. */
export function CompactComposerBar({
  ariaLabel,
  attachAriaLabel = "Attach file",
  placeholder,
  text,
  onTextChange,
  files,
  onRemoveFile,
  onAttachFiles,
  sending,
  onSend,
  queuedCount = 0,
  hint,
}: CompactComposerBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="shrink-0 border-t border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-6 py-3">
      <div className="mx-auto flex max-w-[920px] flex-col gap-2">
        {(files.length > 0 || queuedCount > 0 || hint) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {files.map((f, idx) => (
                <Chip key={`${f.name}-${idx}`} label={f.name} onRemove={() => onRemoveFile(idx)} />
              ))}
              {hint && <span className="text-caption text-[var(--eh-text-muted)]">{hint}</span>}
            </div>
            {queuedCount > 0 && <Badge tone="warn">{queuedCount} queued</Badge>}
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              fireAndForget(Promise.resolve(onAttachFiles(e.target.files)));
              e.target.value = "";
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label={attachAriaLabel}
            iconLeft={<Icon name="paperclip" className="h-4 w-4" aria-hidden="true" />}
            onClick={() => fileInputRef.current?.click()}
          />
          <div className="min-w-0 flex-1">
            <Textarea
              aria-label={ariaLabel}
              placeholder={placeholder}
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              onSubmitEnter={() => fireAndForget(Promise.resolve(onSend()))}
              rows={1}
              maxRows={5}
              disabled={sending}
            />
          </div>
          <Button
            size="md"
            variant="primary"
            loading={sending}
            disabled={sending || (!text.trim() && files.length === 0)}
            iconLeft={<Icon name="send" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => fireAndForget(Promise.resolve(onSend()))}
          >
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}
