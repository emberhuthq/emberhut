import { useMemo, useRef, useState } from "react";
import type { ChatFile, SessionStep } from "@/api/types.ts";
import { ActivityLoader, Badge, Button, Card, CardBody, Chip, Icon, Markdown, Textarea } from "@/design-system/index.ts";
import { fireAndForget, formatElapsedSince, formatRelativeTime } from "@/features/phase3Data.ts";
import { ToolCallGroup, ToolCallLine } from "./ToolCallLine.tsx";
import { transcriptItems } from "./transcriptItems.ts";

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

/** How many calls in a row a task page shows one by one before it folds them into one line. */
const GROUP_AFTER = 3;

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
  const items = useMemo(() => transcriptItems(steps), [steps]);
  const empty = items.length === 0 && !thinkingText && !streamingText && !isRunning;
  // A call is still running only in the turn that runs now; an older one whose result was lost is just done.
  const lastTurn = steps.at(-1)?.turn ?? null;

  return (
    <div className="flex flex-col gap-3">
      {empty && emptyText && <p className="text-list text-[var(--eh-text-muted)]">{emptyText}</p>}

      {items.map((item) => {
        if (item.kind === "calls") {
          const live = isRunning && item.calls.some((c) => c.call.turn === lastTurn);
          // Each call is its own line; on a task page a long run folds into one line in words.
          if (collapseToolGroups && item.calls.length > GROUP_AFTER) {
            return <ToolCallGroup key={`tg-${item.seq}`} seq={item.seq} calls={item.calls} live={live} onOpenFile={onOpenFile} />;
          }
          return (
            <div key={`tg-${item.seq}`} className="flex flex-col gap-1">
              {item.calls.map((c) => (
                <ToolCallLine key={c.call.seq} item={c} live={live} onOpenFile={onOpenFile} />
              ))}
            </div>
          );
        }

        const step = item.step;
        if (item.kind === "said") {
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

        if (item.kind === "words") {
          return (
            <div key={step.seq} data-testid={`session-words-${step.seq}`} className="px-1 text-chat text-[var(--eh-text)]">
              <Markdown source={step.text ?? ""} onOpenLink={onOpenExternal} />
            </div>
          );
        }

        return (
          <p key={step.seq} className="px-1.5 text-caption text-[var(--eh-text-faint)]">
            {item.text}
          </p>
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
