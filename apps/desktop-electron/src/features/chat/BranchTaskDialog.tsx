import { GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import type { BranchTaskReply, ChatMsg } from "@/api/types.ts";
import { Button, Dialog, Input, Switch, Textarea, useToast } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { deriveBranchTaskTitle } from "./messageExtraActions.ts";

export interface BranchTaskDialogProps {
  message: ChatMsg | null;
  onClose: () => void;
  onBranched?: (reply: BranchTaskReply) => void;
}

/** Modal dialog branching any room message into a tracked task and anchored thread. */
export function BranchTaskDialog({ message, onClose, onBranched }: BranchTaskDialogProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [startImmediately, setStartImmediately] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    setTitle(deriveBranchTaskTitle(message.text));
    setBrief("");
    setStartImmediately(true);
    setSubmitting(false);
    setError(null);
  }, [message]);

  const handleSubmit = async () => {
    if (!message || submitting) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError("Give the task a title.");
      return;
    }
    const cleanBrief = brief.trim();
    setSubmitting(true);
    setError(null);

    try {
      const client = store.getState().getClient();
      if (!client || connectionMode === "preview") {
        const previewReply: BranchTaskReply = {
          ok: true,
          task: Math.max(900, message.id + 100),
          key: `TASK-${Math.max(900, message.id + 100)}`,
          room: store.getState().activeRoom,
          parent: store.getState().activeRoom,
          anchor: message.id,
          thread: {
            room: store.getState().activeRoom,
            task: Math.max(900, message.id + 100),
            key: `TASK-${Math.max(900, message.id + 100)}`,
            title: cleanTitle,
            status: startImmediately ? "working" : "todo",
            replies: 0,
          },
        };
        pushToast({ title: `Branched task: ${cleanTitle}`, tone: "success" });
        onBranched?.(previewReply);
        onClose();
        return;
      }

      const reply = await client.branchMessage(message.id, {
        title: cleanTitle,
        ...(cleanBrief ? { brief: cleanBrief } : {}),
        start: startImmediately,
      });
      await store.getState().refreshRoomState();
      store.getState().selectRoom(reply.room);
      pushToast({ title: `Branched ${reply.key}: ${cleanTitle}`, tone: "success" });
      onBranched?.(reply);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? `Couldn't branch task: ${err.message}` : "Couldn't branch task.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(message)}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
      title={
        <span className="inline-flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-[var(--eh-accent)]" aria-hidden="true" />
          <span>Branch as task</span>
        </span>
      }
      description="Creates a tracked task anchored to this message and inherits the room's model and execution target."
      footer={
        <>
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            data-testid="branch-task-submit"
            onClick={() => {
              handleSubmit().catch(() => undefined);
            }}
          >
            {startImmediately ? "Branch & Start" : "Branch Task"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="branch-task-dialog">
        <Input
          label="Task title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSubmit().catch(() => undefined);
            }
          }}
          placeholder="Task title"
        />

        <Textarea
          label="Extra instructions (optional)"
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={3}
          maxRows={6}
          placeholder="Add context or acceptance criteria…"
        />

        <Switch
          checked={startImmediately}
          onCheckedChange={setStartImmediately}
          label="Start working right away"
          description="Launches an immediate run in the branched thread."
        />

        {error && (
          <div
            data-testid="branch-task-error"
            className="rounded-[8px] bg-[var(--eh-danger-soft)] px-3 py-2 text-[12px] text-[var(--eh-danger-text)]"
          >
            {error}
          </div>
        )}
      </div>
    </Dialog>
  );
}
