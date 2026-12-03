import { Clock, Play, X } from "lucide-react";
import type { QueuedMessage } from "@/api/types.ts";
import { Badge, Button, IconButton, useToast } from "@/design-system/index.ts";

export interface QueuedMessagesTrayProps {
  queued: readonly QueuedMessage[];
  onRunNow: (messageId: number) => Promise<void>;
  onCancel: (messageId: number) => Promise<void>;
}

/** Visible FIFO tray directly above the composer showing messages queued behind the active turn. */
export function QueuedMessagesTray({ queued, onRunNow, onCancel }: QueuedMessagesTrayProps) {
  const { pushToast } = useToast();

  if (queued.length === 0) return null;

  return (
    <div
      data-testid="queued-messages-tray"
      className="mx-auto mt-2 mb-1.5 flex w-full max-w-[780px] flex-col gap-1.5 rounded-[12px] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] px-3 py-2 shadow-[var(--eh-shadow-sm)]"
    >
      <div className="flex items-center justify-between text-[11px] font-medium text-[var(--eh-text-faint)]">
        <div className="flex items-center gap-1.5">
          <Clock className="h-3 w-3 text-[var(--eh-accent)]" aria-hidden="true" />
          <span>Queued behind active turn ({queued.length})</span>
        </div>
        <span>FIFO order</span>
      </div>

      <div className="flex flex-col gap-1">
        {queued.map((item, idx) => (
          <div
            key={item.id}
            data-testid={`queued-item-${item.id}`}
            className="flex items-center gap-2 rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-2.5 py-1.5"
          >
            <Badge tone="neutral" variant="soft">
              #{idx + 1}
            </Badge>
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--eh-text)]">{item.text}</span>
            <Button
              size="sm"
              variant="secondary"
              iconLeft={<Play className="h-3 w-3" />}
              onClick={() => {
                onRunNow(item.id).catch((err) => {
                  pushToast({
                    title: "Failed to run queued message",
                    description: err instanceof Error ? err.message : "Request failed",
                    tone: "danger",
                  });
                });
              }}
              className="h-6 px-2 text-[11px]"
            >
              Run now
            </Button>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={`Cancel queued message ${idx + 1}`}
              tooltip="Cancel queued message"
              icon={<X className="h-3.5 w-3.5" />}
              onClick={() => {
                onCancel(item.id).catch((err) => {
                  pushToast({
                    title: "Failed to cancel queued message",
                    description: err instanceof Error ? err.message : "Request failed",
                    tone: "danger",
                  });
                });
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
