import type { QueuedMessage } from "@/api/types.ts";
import { IconButton, useToast, Icon } from "@/design-system/index.ts";

export interface QueuedMessagesTrayProps {
  queued: readonly QueuedMessage[];
  onRunNow: (messageId: number) => Promise<void>;
  onCancel: (messageId: number) => Promise<void>;
}

/** Compact stacked tray directly above the composer showing messages queued behind the active turn. */
export function QueuedMessagesTray({ queued, onRunNow, onCancel }: QueuedMessagesTrayProps) {
  const { pushToast } = useToast();

  if (queued.length === 0) return null;

  return (
    <div className="shrink-0 px-5 pt-1.5 pb-1">
      <div
        data-testid="queued-messages-tray"
        className="mx-auto flex w-full max-w-column flex-col gap-1.5 rounded-[var(--eh-radius-card)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/65 px-3 py-2"
      >
        <div className="flex items-center gap-1.5 px-1 text-micro font-medium text-[var(--eh-text-faint)]">
          <Icon name="clock" className="h-3 w-3 text-[var(--eh-accent)]" aria-hidden="true" />
          <span className="tabular-nums">Queued · {queued.length}</span>
        </div>

        <div className="flex flex-col gap-1">
          {queued.map((item, idx) => (
            <div
              key={item.id}
              data-testid={`queued-item-${item.id}`}
              className="group flex items-center gap-2 rounded-[var(--eh-radius-md)] px-2 py-1 transition-colors duration-150 hover:bg-[var(--eh-surface)]/80"
            >
              <span className="font-mono text-micro tabular-nums text-[var(--eh-text-faint)]">{idx + 1}.</span>
              <span className="min-w-0 flex-1 truncate text-caption text-[var(--eh-text)]">{item.text}</span>
              <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                <button
                  type="button"
                  onClick={() => {
                    onRunNow(item.id).catch((err) => {
                      pushToast({
                        title: "Failed to run queued message",
                        description: err instanceof Error ? err.message : "Request failed",
                        tone: "danger",
                      });
                    });
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded-[var(--eh-radius-sm)] px-2 text-micro font-medium text-[var(--eh-text-muted)] transition-colors hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
                >
                  <Icon name="play" className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>Run now</span>
                </button>
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label={`Cancel queued message ${idx + 1}`}
                  tooltip="Cancel"
                  icon={<Icon name="x" className="h-3 w-3" />}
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
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
