import { useMemo, useState } from "react";
import type { Issue } from "@/api/types.ts";
import { Badge, Button, Dialog, DialogBody, Input, SegmentedControl, cn, useToast, Icon } from "@/design-system/index.ts";
import { fireAndForget, usePhase3Client } from "@/features/phase3Data.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

export interface MoveToTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  sessionTitle: string;
  tasks: readonly Issue[];
  onLinked: (taskId: number, mode: "moved" | "tracked") => void;
}

type Mode = "existing" | "new";

/** Links a direct session to an existing task or promotes it into a brand-new tracked task. */
export function MoveToTaskDialog({ open, onOpenChange, sessionId, sessionTitle, tasks, onLinked }: MoveToTaskDialogProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const [mode, setMode] = useState<Mode>("existing");
  const [search, setSearch] = useState("");
  const [newTitle, setNewTitle] = useState(sessionTitle);
  const [submitting, setSubmitting] = useState(false);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks
      .filter((t) => t.status !== "canceled")
      .filter((t) => !q || `${t.key} ${t.title} ${t.project ?? ""}`.toLowerCase().includes(q))
      .slice(0, 20);
  }, [search, tasks]);

  const handleMoveToExisting = async (task: Issue) => {
    setSubmitting(true);
    try {
      if (client) {
        await client.moveSessionToTask(sessionId, task.id);
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "success", title: `Linked session to ${task.key}`, description: task.title });
      onOpenChange(false);
      onLinked(task.id, "moved");
    } catch (err: unknown) {
      pushToast({
        tone: "danger",
        title: "Could not link session",
        description: err instanceof Error ? err.message : "Failed to move session.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackNew = async () => {
    const clean = newTitle.trim() || sessionTitle;
    setSubmitting(true);
    try {
      let createdTaskId = Math.floor(300 + Math.random() * 500);
      if (client) {
        const res = await client.trackSession(sessionId, { room: store.getState().activeRoom || 1, title: clean });
        createdTaskId = res.task;
        await store.getState().refreshRoomState();
      }
      pushToast({ tone: "success", title: "Tracked session as new task", description: clean });
      onOpenChange(false);
      onLinked(createdTaskId, "tracked");
    } catch (err: unknown) {
      pushToast({
        tone: "danger",
        title: "Could not track session",
        description: err instanceof Error ? err.message : "Failed to create tracked task.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Track or Move Session"
      description={`Link "${sessionTitle}" to an existing task or promote it to a new tracked task.`}
      size="md"
    >
      <DialogBody>
        <SegmentedControl
          size="sm"
          fullWidth
          aria-label="Link session mode"
          value={mode}
          onChange={setMode}
          options={[
            {
              value: "existing",
              label: "Move to existing task",
              icon: <Icon name="check-square" className="h-3 w-3" aria-hidden="true" />,
            },
            { value: "new", label: "Track as new task", icon: <Icon name="plus-circle" className="h-3 w-3" aria-hidden="true" /> },
          ]}
        />

        {mode === "existing" ? (
          <div className="flex flex-col gap-2">
            <Input
              inputSize="sm"
              aria-label="Filter tasks"
              placeholder="Search tasks by key or title…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch("")}
              leading={<Icon name="search" className="h-3.5 w-3.5" aria-hidden="true" />}
            />
            <div className="flex max-h-64 flex-col divide-y divide-[var(--eh-border-subtle)] overflow-y-auto rounded-[10px] border border-[var(--eh-border)]">
              {filteredTasks.length === 0 ? (
                <div className="p-4 text-center text-[12.5px] text-[var(--eh-text-faint)]">No matching tasks found.</div>
              ) : (
                filteredTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    disabled={submitting}
                    onClick={() => fireAndForget(handleMoveToExisting(task))}
                    className={cn(
                      "flex items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--eh-hover)]",
                      "disabled:opacity-50",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-mono text-[11px] text-[var(--eh-text-faint)]">{task.key}</span>
                      <span className="truncate text-[13px] font-medium text-[var(--eh-text)]">{task.title}</span>
                    </div>
                    <Badge tone={task.status === "working" ? "info" : "neutral"}>{task.status}</Badge>
                  </button>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Input
              label="New task title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Title for the promoted task…"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={submitting}
                disabled={submitting || !newTitle.trim()}
                onClick={() => fireAndForget(handleTrackNew())}
              >
                Promote to task
              </Button>
            </div>
          </div>
        )}
      </DialogBody>
    </Dialog>
  );
}
