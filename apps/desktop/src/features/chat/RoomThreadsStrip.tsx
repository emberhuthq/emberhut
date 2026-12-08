import { useState } from "react";
import { Icon, cn } from "@/design-system/index.ts";
import { useRoomAgentThreads, type RoomAgentThread } from "@/features/shell/liveAgentWork.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const OPEN_KEY = "emberhut:room-threads-open";

function readOpen(): boolean {
  try {
    return typeof localStorage === "undefined" || localStorage.getItem(OPEN_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeOpen(open: boolean): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(OPEN_KEY, open ? "true" : "false");
  } catch {
    // Storage can be unavailable; the strip just forgets.
  }
}

function ThreadCard({ thread, onOpen }: { thread: RoomAgentThread; onOpen: () => void }) {
  const plan = thread.planTotal ? `${thread.planDone ?? 0}/${thread.planTotal}` : null;
  return (
    <button
      type="button"
      data-testid={`room-thread-${thread.taskId}`}
      onClick={onOpen}
      title={thread.step ? `${thread.title} — ${thread.step}` : thread.title}
      className="group flex w-[240px] shrink-0 flex-col gap-1 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-3 py-2 text-left transition-colors hover:border-[var(--eh-border-default)] hover:bg-[var(--eh-hover)] focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          aria-hidden="true"
          className={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            thread.running
              ? "eh-ember-glow-working bg-[var(--eh-focal)]"
              : thread.waiting
                ? "bg-[var(--eh-status-warning)]"
                : "bg-[var(--eh-text-faint)]",
          )}
        />
        <span className="truncate text-caption font-medium text-[var(--eh-text)]">{thread.title}</span>
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-micro text-[var(--eh-text-tertiary)]">
        {plan && <span className="shrink-0 font-semibold tabular-nums text-[var(--eh-text-secondary)]">{plan}</span>}
        <span className="truncate">{thread.running ? (thread.step ?? "Working") : thread.waiting ? "Waiting on you" : "Not started"}</span>
      </span>
    </button>
  );
}

/**
 * The room's own agent threads, folded into one quiet strip at the top of the chat: each opens its Task Thread. It is
 * absent when the room has none.
 */
export function RoomThreadsStrip({ roomId }: { roomId: number }) {
  const store = useWorkspaceStoreApi();
  const threads = useRoomAgentThreads(roomId);
  const [open, setOpen] = useState(readOpen);
  if (threads.length === 0) return null;
  const running = threads.filter((t) => t.running).length;

  return (
    <section
      data-testid="room-threads-strip"
      aria-label="Active in this room"
      className="shrink-0 border-b border-[var(--eh-border-light)] bg-[var(--eh-surface)] px-4 py-1.5"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          writeOpen(!open);
          setOpen(!open);
        }}
        className="flex h-[24px] items-center gap-1.5 rounded-[var(--eh-radius-sm)] text-caption font-medium text-[var(--eh-text-tertiary)] hover:text-[var(--eh-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
      >
        <Icon name="chevron-right" aria-hidden="true" className={cn("h-3 w-3 transition-transform duration-150", open && "rotate-90")} />
        <span>Active in this room</span>
        <span className="tabular-nums opacity-70">{threads.length}</span>
        {running > 0 && (
          <span className="ml-1 inline-flex items-center gap-1 text-[var(--eh-text-secondary)]">
            <span aria-hidden="true" className="eh-ember-glow-working h-1.5 w-1.5 rounded-full bg-[var(--eh-focal)]" />
            {running} working
          </span>
        )}
      </button>
      {open && (
        <div className="flex gap-2 overflow-x-auto pt-1 pb-1.5">
          {threads.map((thread) => (
            <ThreadCard
              key={thread.taskId}
              thread={thread}
              onOpen={() => store.getState().navigate({ kind: "task", taskId: thread.taskId })}
            />
          ))}
        </div>
      )}
    </section>
  );
}
