import { useEffect, useRef, useState } from "react";
import { CircularProgressRing, Icon, IconButton, cn, type RingState } from "@/design-system/index.ts";
import { useRoomAgentThreads, type RoomAgentThread } from "@/features/shell/liveAgentWork.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

/** The room canvas keeps this much room above its first message, so the island floats over empty space. */
export const ROOM_ISLAND_CLEARANCE = 56;

type Tone = "working" | "waiting" | "idle";

function toneOf(threads: readonly RoomAgentThread[]): Tone {
  if (threads.some((t) => t.waiting)) return "waiting";
  if (threads.some((t) => t.running)) return "working";
  return "idle";
}

/** The island's status dot: breathing focal indigo while working, warm amber when a thread waits on you. */
function IslandDot({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden="true"
      data-tone={tone}
      className={cn(
        "block h-2 w-2 shrink-0 rounded-full",
        tone === "working" && "eh-ember-glow-working bg-[var(--eh-focal)]",
        tone === "waiting" && "eh-ember-glow-working bg-[var(--eh-status-warning)]",
        tone === "idle" && "bg-[var(--eh-text-faint)]",
      )}
    />
  );
}

/** A thread's ring: its share of steps, amber while it waits on you, a check once its steps are all done. */
function ThreadRing({ thread, size = 16 }: { thread: RoomAgentThread; size?: number }) {
  const total = thread.planTotal ?? 0;
  const done = thread.planDone ?? 0;
  const state: RingState = thread.waiting ? "waiting" : total > 0 && done >= total ? "done" : thread.running ? "running" : "idle";
  return <CircularProgressRing done={done} total={total} state={state} size={size} />;
}

function stepLine(thread: RoomAgentThread): string {
  const plan = thread.planTotal ? `${thread.planDone ?? 0}/${thread.planTotal}` : null;
  const complete = Boolean(thread.planTotal) && (thread.planDone ?? 0) >= (thread.planTotal ?? 0);
  const words = thread.waiting
    ? "Waiting on you"
    : thread.running
      ? (thread.step ?? "Working")
      : complete
        ? "Ready for review"
        : (thread.planDone ?? 0) > 0
          ? "Paused"
          : "Not started";
  return plan ? `${plan} · ${words}` : words;
}

/**
 * A room's own agent work as a Dynamic Island: a small centered pill floating over the top of the chat (the lead thread,
 * its progress, +N more), opening into a floating card that lists every thread. Nothing at all when the room has none.
 */
export function RoomIsland({ roomId, roomName }: { roomId: number; roomName: string }) {
  const store = useWorkspaceStoreApi();
  const threads = useRoomAgentThreads(roomId);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setOpen(false), [roomId]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  if (threads.length === 0) return null;
  const lead = threads[0]!;
  const more = threads.length - 1;
  const tone = toneOf(threads);
  const waitingElsewhere = threads.slice(1).some((t) => t.waiting);
  const openThread = (thread: RoomAgentThread) => {
    setOpen(false);
    store.getState().navigate({ kind: "task", taskId: thread.taskId });
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 top-2.5 z-30 flex justify-center px-4">
      <div ref={rootRef} data-testid="room-island" data-open={open} className="pointer-events-auto flex w-full justify-center">
        {open ? (
          <section
            aria-label={`Active in ${roomName}`}
            className="eh-palette-enter eh-overlay-surface w-full overflow-hidden border border-[var(--eh-border-default)] bg-[var(--eh-popover-bg)] shadow-[var(--eh-shadow-lg)]"
            style={{ maxWidth: 468, borderRadius: 20 }}
          >
            <header className="flex items-center gap-2 py-2 pr-2 pl-4">
              <IslandDot tone={tone} />
              <span className="truncate text-caption font-semibold text-[var(--eh-text)]">Active in {roomName}</span>
              <span className="text-caption tabular-nums text-[var(--eh-text-tertiary)]">{threads.length}</span>
              <IconButton
                size="sm"
                variant="ghost"
                className="ml-auto"
                data-testid="room-island-collapse"
                aria-label="Collapse"
                icon={<Icon name="chevron-up" className="h-3.5 w-3.5" />}
                onClick={() => setOpen(false)}
              />
            </header>
            <div className="flex max-h-[360px] flex-col gap-px overflow-y-auto border-t border-[var(--eh-border-subtle)] p-1.5">
              {threads.map((thread) => (
                <button
                  key={thread.taskId}
                  type="button"
                  data-testid={`room-thread-${thread.taskId}`}
                  onClick={() => openThread(thread)}
                  className="group flex w-full items-start gap-2.5 rounded-[var(--eh-radius-md)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--eh-nav-hover)] focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
                >
                  <span className="pt-0.5">
                    <ThreadRing thread={thread} size={18} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-list font-medium text-[var(--eh-text)]">{thread.title}</span>
                    <span className="truncate text-caption text-[var(--eh-text-muted)]">{stepLine(thread)}</span>
                  </span>
                  <Icon
                    name="arrow-right"
                    aria-hidden="true"
                    className="mt-1 h-3 w-3 shrink-0 text-[var(--eh-text-faint)] opacity-0 transition-opacity group-hover:opacity-100"
                  />
                </button>
              ))}
            </div>
          </section>
        ) : (
          <button
            type="button"
            data-testid="room-island-pill"
            aria-expanded={false}
            aria-label={`Active in ${roomName}: ${lead.title}${more > 0 ? `, and ${more} more` : ""}`}
            onClick={() => setOpen(true)}
            className="eh-overlay-surface flex w-full min-w-0 items-center gap-2 rounded-full border border-[var(--eh-border-default)] bg-[var(--eh-popover-bg)] pr-2.5 pl-3.5 text-left shadow-[var(--eh-shadow-md)] transition-colors hover:border-[var(--eh-border-heavy)] focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
            style={{ height: 34, maxWidth: 440, width: "auto" }}
          >
            <ThreadRing thread={lead} />
            <span className="min-w-0 truncate text-caption font-medium text-[var(--eh-text)]">{lead.title}</span>
            {lead.planTotal ? (
              <span className="shrink-0 text-caption font-semibold tabular-nums text-[var(--eh-text-secondary)]">
                {lead.planDone ?? 0}/{lead.planTotal}
              </span>
            ) : null}
            {more > 0 && (
              <span
                data-testid="room-island-more"
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--eh-control-fill)] px-1.5 text-micro font-semibold tabular-nums text-[var(--eh-text-secondary)]"
              >
                {/* Another thread waits on you: an amber dot by the count. */}
                {waitingElsewhere && <IslandDot tone="waiting" />}+{more}
              </span>
            )}
            <Icon name="chevron-down" aria-hidden="true" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" />
          </button>
        )}
      </div>
    </div>
  );
}
